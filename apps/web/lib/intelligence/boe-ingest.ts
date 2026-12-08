/**
 * BoE rate ingest service — PRD-15 B3 & PRD-27 (BR-2 .. BR-5)
 *
 * Fetches monthly/daily Bank of England rate series from the documented
 * IADB CSV endpoint (`_iadb-fromshowcolumns.asp?csv.x=yes&CSVF=TT`), validates
 * response titles against configured keywords, parses CSV (with HTML fallback),
 * upserts missing historical & latest RateSeriesPoint rows idempotently, cleans
 * up any corrupted future-dated rows, isolates per-series failures with 3x retries,
 * updates DataFeedStatus, and triggers >40-day staleness alerts.
 */

import { prisma } from '@/lib/db';
import {
  BOE_SERIES,
  BOE_SERIES_LABELS,
  BOE_SERIES_META,
  BOE_USER_AGENT,
  buildBoEUrl,
  type BoESeriesKey,
} from './boe-series';

export const BOE_STALE_ALERT_DAYS = 40;
const MAX_RETRY_ATTEMPTS = 3;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface IngestResult {
  series: string;
  status: 'upserted' | 'already_current' | 'skipped' | 'error';
  value?: number;
  validFrom?: string;
  error?: string;
}

export interface BoEIngestReport {
  ranAt: string;
  results: IngestResult[];
  feedStatus: 'success' | 'partial' | 'failure';
  staleDays?: number | null;
  staleAlertSent?: boolean;
}

export interface ParsedBoEPoint {
  value: number;
  validFrom: Date;
  rawRef: string;
  title?: string;
}

export interface BoEIngestDeps {
  fetchFn: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  deleteFuturePoints: (cutoff: Date) => Promise<number>;
  countCurrentMonthRows: (seriesIds: string[], monthStart: Date) => Promise<number>;
  findExistingSeriesDates: (seriesId: string, dates: Date[]) => Promise<Set<string>>;
  closeOpenSeriesPoint: (seriesId: string, validTo: Date) => Promise<void>;
  createSeriesPoint: (data: {
    seriesId: string;
    label: string;
    value: number;
    validFrom: Date;
    validTo: Date | null;
    retrievedAt: Date;
    source: string;
    rawRef: string;
  }) => Promise<void>;
  getFeedStatus: (feedId: string) => Promise<{ lastSuccessAt: Date | null } | null>;
  upsertFeedStatus: (
    feedId: string,
    attemptAt: Date,
    lastError: string | null,
    preserveSuccess?: boolean,
  ) => Promise<void>;
  sendStaleAlert: (payload: {
    staleDays: number | null;
    lastSuccessAt: string | null;
    lastError: string | null;
  }) => Promise<boolean>;
}

// ── Date & value parsing ──────────────────────────────────────────────────────

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function parseMonthToken(token: string): number {
  const short = token.slice(0, 3).toLowerCase();
  return MONTH_NAMES.findIndex((m) => m.toLowerCase() === short);
}

function parseYearToken(token: string): number {
  if (!/^\d{2,4}$/.test(token)) return NaN;
  const num = Number.parseInt(token, 10);
  if (token.length === 4 && num >= 1990 && num <= 2100) return num;
  if (token.length === 2) return num >= 70 ? 1900 + num : 2000 + num;
  return NaN;
}

/**
 * Parse BoE date strings cleanly without mistaking day-of-month (e.g. "31" in
 * "31 Oct 26") for a 2-digit year (`2031`).
 */
export function parseBoEDate(
  dateStr: string,
  options: { preserveDay?: boolean } = {},
): Date | null {
  const cleaned = dateStr.replace(/,/g, ' ').replace(/-/g, ' ').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return null;

  let monthIndex = -1;
  let year = NaN;
  let day = 1;

  if (parts.length === 3) {
    // Explicit "DD Mon YY" or "DD Mon YYYY" (e.g. "31 Oct 26" or "31 Oct 2026")
    const dayNum = Number.parseInt(parts[0]!, 10);
    monthIndex = parseMonthToken(parts[1]!);
    year = parseYearToken(parts[2]!);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return null;
    day = dayNum;
  } else {
    // "YYYY Mon" (e.g. "2024 Sep") or "Mon YYYY" (e.g. "Sep 2024")
    const firstMonth = parseMonthToken(parts[0]!);
    const secondMonth = parseMonthToken(parts[1]!);
    if (firstMonth !== -1) {
      monthIndex = firstMonth;
      year = parseYearToken(parts[1]!);
    } else if (secondMonth !== -1) {
      monthIndex = secondMonth;
      year = parseYearToken(parts[0]!);
    }
  }

  if (monthIndex === -1 || Number.isNaN(year)) return null;
  const resolvedDay = options.preserveDay ? day : 1;
  const date = new Date(Date.UTC(year, monthIndex, resolvedDay));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== resolvedDay
  ) {
    return null;
  }
  return date;
}

function parseRateValue(valStr: string): number {
  const trimmed = valStr.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.toLowerCase() === 'n/a' ||
    trimmed === '-'
  ) {
    return NaN;
  }
  return Number.parseFloat(trimmed);
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if ((ch === ',' || ch === '\t') && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

/**
 * Extract all valid observations plus optional BoE response title from either
 * IADB CSV (`CSVF=TT` / simple CSV / TSV) or HTML table fallback.
 */
export function parseBoESeries(
  body: string,
  seriesId: string,
  options: { preserveDay?: boolean; now?: Date } = {},
): { points: ParsedBoEPoint[]; title?: string } {
  const trimmed = body.trim();
  const maxAllowedMs = (options.now ?? new Date()).getTime() + 7 * 86_400_000;
  const points: ParsedBoEPoint[] = [];
  let title: string | undefined;

  // ── HTML table parsing fallback ──────────────────────────────────────────
  if (
    trimmed.includes('<table') ||
    trimmed.includes('<tr') ||
    trimmed.toLowerCase().startsWith('<!doctype') ||
    trimmed.toLowerCase().startsWith('<html')
  ) {
    const rowMatches = trimmed.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi);
    if (rowMatches && rowMatches.length > 1) {
      const headerCells = rowMatches[0]!.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) ?? [];
      if (headerCells.length >= 2) {
        const hdr = headerCells[1]!.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
        if (hdr && hdr.toLowerCase() !== 'rate (%)') {
          title = hdr;
        }
      }

      for (const rowHtml of rowMatches.slice(1)) {
        const cellMatches = rowHtml.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi);
        if (!cellMatches || cellMatches.length < 2) continue;
        const cellTexts = cellMatches.map((c) =>
          c.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim(),
        );
        const dateStr = cellTexts[0]!;
        const value = parseRateValue(cellTexts[1]!);
        if (Number.isNaN(value)) continue;
        const validFrom = parseBoEDate(dateStr, options);
        if (!validFrom || validFrom.getTime() > maxAllowedMs) continue;
        points.push({ value, validFrom, rawRef: `${seriesId}@${dateStr}`, title });
      }
    }
    points.sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
    return { points, title };
  }

  // ── CSV / TSV parsing (supports both CSVF=TT metadata block and plain CSV) ─
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let dataStartIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!);
    if (cols[0]?.toUpperCase() === 'SERIES' && cols[1]?.toUpperCase() === 'DESCRIPTION') {
      continue;
    }
    if (cols[0] === seriesId && cols[1]) {
      title = cols[1];
      continue;
    }
    if (cols[0]?.toUpperCase() === 'DATE') {
      dataStartIdx = i + 1;
      break;
    }
  }

  // Legacy plain CSV/TSV format: row 0 = "Title,<label>" or "Title\t<label>"
  if (dataStartIdx === -1 && lines.length > 1) {
    const firstCols = splitCsvLine(lines[0]!);
    if (firstCols.length >= 2 && firstCols[0]?.toLowerCase() === 'title') {
      title = firstCols[1];
    }
    dataStartIdx = 1;
  }

  if (dataStartIdx === -1) return { points: [], title };

  for (let i = dataStartIdx; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!);
    if (cols.length < 2) continue;
    const dateStr = cols[0]!;
    const value = parseRateValue(cols[1]!);
    if (Number.isNaN(value)) continue;
    const validFrom = parseBoEDate(dateStr, options);
    if (!validFrom || validFrom.getTime() > maxAllowedMs) continue;
    points.push({ value, validFrom, rawRef: `${seriesId}@${dateStr}`, title });
  }

  points.sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime());
  return { points, title };
}

/**
 * Backward-compatible latest observation helper used by existing callers and tests.
 */
export function parseBoEResponse(
  body: string,
  seriesId: string,
  options: { preserveDay?: boolean; now?: Date } = {},
): ParsedBoEPoint | null {
  const { points } = parseBoESeries(body, seriesId, options);
  return points.length > 0 ? points[points.length - 1]! : null;
}

/**
 * Verify that the BoE title/description returned for a series matches all expected
 * keywords for that domain series (catching silent BoE series reassignment or typos).
 */
export function assertExpectedBoETitle(
  title: string | undefined,
  seriesKey: BoESeriesKey,
): string | null {
  if (!title) return null;
  const meta = BOE_SERIES_META[seriesKey];
  const lower = title.toLowerCase();
  const missing = meta.expectedTitleKeywords.filter((kw) => !lower.includes(kw.toLowerCase()));
  if (missing.length > 0) {
    return `Unexpected BoE title for ${meta.code} ("${title}") — missing expected keyword(s): ${missing.join(', ')}`;
  }
  return null;
}

// ── Default dependencies & retry helpers ──────────────────────────────────────

async function defaultSendStaleAlert(payload: {
  staleDays: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}): Promise<boolean> {
  console.error('[BOE_STALE_ALERT]', JSON.stringify(payload));
  const recipient = process.env.OPS_ALERT_EMAIL?.trim();
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!recipient || !apiKey) {
    return true;
  }
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL?.trim() || 'alerts@koplatform.co.uk',
        to: recipient,
        subject: `[KO Broker Alert] Bank of England rate feed stale (${payload.staleDays ?? 'never'} days)`,
        text: `BoE rate feed has exceeded the ${BOE_STALE_ALERT_DAYS}-day threshold.\nLast success: ${payload.lastSuccessAt ?? 'never'}\nLast error: ${payload.lastError ?? 'none'}`,
      }),
    });
  } catch (err) {
    console.warn('[BOE_STALE_ALERT] Ops email dispatch failed:', err);
  }
  return true;
}

const defaultDeps: BoEIngestDeps = {
  fetchFn: fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => new Date(),
  deleteFuturePoints: async (cutoff) => {
    const affected = await prisma.rateSeriesPoint.findMany({
      where: {
        OR: [{ validFrom: { gt: cutoff } }, { validTo: { gt: cutoff } }],
      },
      distinct: ['seriesId'],
      select: { seriesId: true },
    });
    const res = await prisma.rateSeriesPoint.deleteMany({
      where: { validFrom: { gt: cutoff } },
    });
    // Reopen any latest valid row whose validTo was prematurely closed by a deleted future row.
    for (const { seriesId } of affected) {
      const hasOpenRow = await prisma.rateSeriesPoint.findFirst({
        where: { seriesId, validTo: null },
        select: { id: true },
      });
      if (!hasOpenRow) {
        const latestValid = await prisma.rateSeriesPoint.findFirst({
          where: { seriesId, validFrom: { lte: cutoff } },
          orderBy: { validFrom: 'desc' },
          select: { id: true },
        });
        if (latestValid) {
          await prisma.rateSeriesPoint.update({
            where: { id: latestValid.id },
            data: { validTo: null },
          });
        }
      }
    }
    return res.count;
  },
  countCurrentMonthRows: async (seriesIds, monthStart) => {
    const rows = await prisma.rateSeriesPoint.findMany({
      where: {
        seriesId: { in: seriesIds },
        validFrom: { gte: monthStart },
      },
      distinct: ['seriesId'],
      select: { seriesId: true },
    });
    return rows.length;
  },
  findExistingSeriesDates: async (seriesId, dates) => {
    if (dates.length === 0) return new Set();
    const rows = await prisma.rateSeriesPoint.findMany({
      where: { seriesId, validFrom: { in: dates } },
      select: { validFrom: true },
    });
    return new Set(rows.map((r) => r.validFrom.toISOString()));
  },
  closeOpenSeriesPoint: async (seriesId, validTo) => {
    await prisma.rateSeriesPoint.updateMany({
      where: { seriesId, validTo: null },
      data: { validTo },
    });
  },
  createSeriesPoint: async (data) => {
    await prisma.rateSeriesPoint.create({ data });
  },
  getFeedStatus: (feedId) =>
    prisma.dataFeedStatus.findUnique({
      where: { feedId },
      select: { lastSuccessAt: true },
    }),
  upsertFeedStatus: async (feedId, attemptAt, lastError, preserveSuccess = false) => {
    await prisma.dataFeedStatus.upsert({
      where: { feedId },
      create: {
        feedId,
        lastAttemptAt: attemptAt,
        lastSuccessAt: lastError === null ? attemptAt : null,
        lastError,
      },
      update: {
        lastAttemptAt: attemptAt,
        ...(lastError === null
          ? { lastSuccessAt: attemptAt, lastError: null }
          : preserveSuccess
            ? { lastError }
            : { lastError }),
      },
    });
  },
  sendStaleAlert: defaultSendStaleAlert,
};

async function fetchWithRetry(
  url: string,
  deps: BoEIngestDeps,
): Promise<{ ok: true; body: string } | { ok: false; error: string }> {
  let lastError = 'Unknown fetch failure';
  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      const res = await deps.fetchFn(url, {
        signal: AbortSignal.timeout(15_000),
        headers: {
          'User-Agent': BOE_USER_AGENT,
          Accept: 'text/csv,text/plain,text/html;q=0.8,*/*;q=0.5',
        },
      });
      if (res.ok) {
        return { ok: true, body: await res.text() };
      }
      lastError = `HTTP ${res.status} from BoE API`;
      // Never retry deterministic 4xx client errors other than 429 rate-limit.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { ok: false, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < MAX_RETRY_ATTEMPTS) {
      await deps.sleep(250 * 2 ** (attempt - 1));
    }
  }
  return { ok: false, error: lastError };
}

// ── Fetch & store one series ──────────────────────────────────────────────────

async function fetchOneSeries(
  seriesKey: BoESeriesKey,
  deps: BoEIngestDeps,
): Promise<IngestResult> {
  const seriesId = BOE_SERIES[seriesKey];
  const meta = BOE_SERIES_META[seriesKey];
  const label = BOE_SERIES_LABELS[seriesKey];

  try {
    const now = deps.now();
    const url = buildBoEUrl(seriesId);
    const fetched = await fetchWithRetry(url, deps);

    if (!fetched.ok) {
      return { series: seriesId, status: 'error', error: fetched.error };
    }

    const { points, title } = parseBoESeries(fetched.body, seriesId, {
      preserveDay: meta.granularity === 'daily',
      now,
    });

    const titleError = assertExpectedBoETitle(title, seriesKey);
    if (titleError) {
      return { series: seriesId, status: 'error', error: titleError };
    }

    if (points.length === 0) {
      return {
        series: seriesId,
        status: 'skipped',
        error: 'No parseable data row in BoE response',
      };
    }

    // Deduplicate by validFrom keeping the latest value for that timestamp, then retain
    // up to 15 recent observations so 12m trend comparison works on first ingest.
    const byDate = new Map<string, ParsedBoEPoint>();
    for (const pt of points) {
      byDate.set(pt.validFrom.toISOString(), pt);
    }
    const recentPoints = Array.from(byDate.values())
      .sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime())
      .slice(-15);

    const existingIsoSet = await deps.findExistingSeriesDates(
      seriesId,
      recentPoints.map((p) => p.validFrom),
    );
    const missingPoints = recentPoints.filter(
      (p) => !existingIsoSet.has(p.validFrom.toISOString()),
    );

    const latest = recentPoints[recentPoints.length - 1]!;
    if (missingPoints.length === 0) {
      return {
        series: seriesId,
        status: 'already_current',
        value: latest.value,
        validFrom: latest.validFrom.toISOString(),
      };
    }

    // Insert missing points chronologically and leave only the latest row with validTo = null.
    for (let idx = 0; idx < missingPoints.length; idx++) {
      const pt = missingPoints[idx]!;
      const isLastOverall = pt.validFrom.getTime() === latest.validFrom.getTime();
      if (isLastOverall) {
        await deps.closeOpenSeriesPoint(seriesId, pt.validFrom);
      }
      await deps.createSeriesPoint({
        seriesId,
        label,
        value: pt.value,
        validFrom: pt.validFrom,
        validTo: isLastOverall ? null : latest.validFrom,
        retrievedAt: now,
        source: 'BOE_API',
        rawRef: pt.rawRef,
      });
    }

    return {
      series: seriesId,
      status: 'upserted',
      value: latest.value,
      validFrom: latest.validFrom.toISOString(),
    };
  } catch (err) {
    return {
      series: seriesId,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Run the full BoE ingest for all configured series.
 * Always updates DataFeedStatus for feedId 'BOE_RATES' — even on partial failure,
 * and triggers staleness alerting if lastSuccessAt is older than 40 days.
 */
export async function runBoEIngest(
  deps: BoEIngestDeps = defaultDeps,
): Promise<BoEIngestReport> {
  const ranAt = deps.now();

  // Purge any corrupted future-dated rows left by prior short-year parsing ("31 Oct 26" -> 2031).
  const maxValidCutoff = new Date(
    Date.UTC(ranAt.getUTCFullYear(), ranAt.getUTCMonth() + 1, 0, 23, 59, 59, 999),
  );
  await deps.deleteFuturePoints(maxValidCutoff);

  const thisMonthStart = new Date(Date.UTC(ranAt.getUTCFullYear(), ranAt.getUTCMonth(), 1));
  const allSeriesIds = Object.values(BOE_SERIES);
  const existingThisMonth = await deps.countCurrentMonthRows(allSeriesIds, thisMonthStart);

  if (existingThisMonth >= allSeriesIds.length) {
    await deps.upsertFeedStatus('BOE_RATES', ranAt, null);
    return {
      ranAt: ranAt.toISOString(),
      results: allSeriesIds.map((s) => ({ series: s, status: 'already_current' as const })),
      feedStatus: 'success',
      staleDays: 0,
      staleAlertSent: false,
    };
  }

  const seriesKeys = Object.keys(BOE_SERIES) as BoESeriesKey[];
  const settled = await Promise.allSettled(seriesKeys.map((key) => fetchOneSeries(key, deps)));
  const results: IngestResult[] = settled.map((item, idx) =>
    item.status === 'fulfilled'
      ? item.value
      : {
          series: BOE_SERIES[seriesKeys[idx]!],
          status: 'error',
          error: item.reason instanceof Error ? item.reason.message : String(item.reason),
        },
  );

  const nonSuccessResults = results.filter(
    (r) => r.status === 'error' || r.status === 'skipped',
  );
  const successCount = results.filter(
    (r) => r.status === 'upserted' || r.status === 'already_current',
  ).length;

  const feedStatus: 'success' | 'partial' | 'failure' =
    nonSuccessResults.length === 0
      ? 'success'
      : successCount > 0
        ? 'partial'
        : 'failure';

  const lastError =
    nonSuccessResults.length > 0
      ? nonSuccessResults.map((r) => `${r.series}: ${r.error ?? r.status}`).join('; ')
      : null;

  await deps.upsertFeedStatus('BOE_RATES', ranAt, lastError, true);

  let staleDays: number | null = 0;
  let staleAlertSent = false;

  if (feedStatus !== 'success') {
    const feedRow = await deps.getFeedStatus('BOE_RATES');
    const lastSuccess = feedRow?.lastSuccessAt ?? null;
    staleDays = lastSuccess
      ? Math.floor((ranAt.getTime() - lastSuccess.getTime()) / 86_400_000)
      : null;

    if (lastSuccess === null || (staleDays !== null && staleDays > BOE_STALE_ALERT_DAYS)) {
      staleAlertSent = await deps.sendStaleAlert({
        staleDays,
        lastSuccessAt: lastSuccess?.toISOString() ?? null,
        lastError,
      });
    }
  }

  return {
    ranAt: ranAt.toISOString(),
    results,
    feedStatus,
    staleDays,
    staleAlertSent,
  };
}
