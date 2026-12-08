/**
 * Rate cache query helpers — PRD-15 B4 & PRD-27 (BR-5, B27-2, B27-7)
 *
 * Read-only. All queries hit RateSeriesPoint / DataFeedStatus only.
 * Never calls BoE live on a request path — that is the cron's or admin refresh's job.
 */

import { prisma } from '@/lib/db';
import { type MarketSignal } from '@ko/types';
import {
  BOE_SERIES,
  OVERVIEW_SERIES,
  SIGNAL_SERIES,
  BOE_SERIES_LABELS,
} from './boe-series';
import { BOE_STALE_ALERT_DAYS } from './boe-ingest';

// ── Internal helpers ──────────────────────────────────────────────────────────

/** Temporal validity filter so future-dated closures do not hide active rows. */
export function buildCurrentPointWhere(seriesId: string, now: Date = new Date()) {
  return {
    seriesId,
    validFrom: { lte: now },
    OR: [{ validTo: null }, { validTo: { gt: now } }],
  };
}

/** Fetch the single most recent currently valid row for a series. */
async function currentPoint(
  seriesId: string,
): Promise<{ value: number; validFrom: Date; retrievedAt: Date } | null> {
  const row = await prisma.rateSeriesPoint.findFirst({
    where: buildCurrentPointWhere(seriesId),
    orderBy: { validFrom: 'desc' },
    select: { value: true, validFrom: true, retrievedAt: true },
  });
  return row ?? null;
}

/**
 * Fetch the point whose validFrom was closest to ~12 months ago.
 */
async function pointTwelveMonthsAgo(
  seriesId: string,
): Promise<{ value: number } | null> {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 12);
  const lowerBound = new Date(cutoff);
  lowerBound.setMonth(lowerBound.getMonth() - 2);

  const row = await prisma.rateSeriesPoint.findFirst({
    where: {
      seriesId,
      validFrom: { gte: lowerBound, lte: cutoff },
    },
    orderBy: { validFrom: 'desc' },
    select: { value: true },
  });
  return row ?? null;
}

// ── Public API ────────────────────────────────────────────────────────────────

export interface RateCardData {
  seriesId: string;
  label: string;
  value: number;
  change12mBps: number | null;
  asAt: string; // ISO date string of data observation
  retrievedAt: string; // ISO date string of when KO ingested the observation
}

/**
 * Load the overview rate cards for the benchmark series (including Bank Rate).
 */
export async function getOverviewRateCards(): Promise<RateCardData[]> {
  const cards: RateCardData[] = [];

  for (const key of OVERVIEW_SERIES) {
    const seriesId = BOE_SERIES[key];
    const label = BOE_SERIES_LABELS[key];

    const current = await currentPoint(seriesId);
    if (!current) continue;

    const ago = await pointTwelveMonthsAgo(seriesId);
    const change12mBps =
      ago !== null ? Math.round((current.value - ago.value) * 100) : null;

    cards.push({
      seriesId,
      label,
      value: current.value,
      change12mBps,
      asAt: current.validFrom.toISOString(),
      retrievedAt: current.retrievedAt.toISOString(),
    });
  }

  return cards;
}

/**
 * Compute the market signal from the two signal series (2yr + 5yr fixed).
 */
export async function computeMarketSignal(): Promise<MarketSignal | null> {
  const [key2yr, key5yr] = SIGNAL_SERIES;

  const [current2yr, current5yr] = await Promise.all([
    currentPoint(BOE_SERIES[key2yr]),
    currentPoint(BOE_SERIES[key5yr]),
  ]);

  if (!current2yr || !current5yr) return null;

  const [ago2yr, ago5yr] = await Promise.all([
    pointTwelveMonthsAgo(BOE_SERIES[key2yr]),
    pointTwelveMonthsAgo(BOE_SERIES[key5yr]),
  ]);

  if (!ago2yr || !ago5yr) return null;

  const change2yr = (current2yr.value - ago2yr.value) * 100;
  const change5yr = (current5yr.value - ago5yr.value) * 100;

  if (change2yr <= -25 && change5yr <= -25) return 'IMPROVING';
  if (change2yr >= 25 && change5yr >= 25) return 'WORSENING';
  return 'STABLE';
}

export interface FeedStatusData {
  feedId: string;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  isStale: boolean;
}

/** Stale windows: 40-day monthly BoE/HMLR threshold (PRD-27 B27-6), 32-day FCA grace. */
const FEED_STALE_DAYS: Record<string, number> = {
  BOE_RATES: BOE_STALE_ALERT_DAYS,
  HMLR_PRICES: 45,
  FCA_LENDERS: 32,
};

const INTEL_FEED_IDS = ['BOE_RATES', 'HMLR_PRICES', 'FCA_LENDERS'] as const;

export interface FeedStatusQueryDeps {
  findFeedRows: (feedIds: string[]) => Promise<
    Array<{
      feedId: string;
      lastSuccessAt: Date | null;
      lastAttemptAt: Date | null;
      lastError: string | null;
    }>
  >;
  nowMs: () => number;
}

const defaultFeedStatusDeps: FeedStatusQueryDeps = {
  findFeedRows: (feedIds) =>
    prisma.dataFeedStatus.findMany({
      where: { feedId: { in: feedIds } },
      select: {
        feedId: true,
        lastSuccessAt: true,
        lastAttemptAt: true,
        lastError: true,
      },
    }),
  nowMs: () => Date.now(),
};

export function toFeedStatusData(
  feedId: string,
  row: {
    feedId: string;
    lastSuccessAt: Date | null;
    lastAttemptAt: Date | null;
    lastError: string | null;
  } | null,
  nowMs: number,
): FeedStatusData {
  const staleAfterDays = FEED_STALE_DAYS[feedId] ?? 45;
  if (!row) {
    return {
      feedId,
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastError: null,
      isStale: true,
    };
  }
  const daysSinceSuccess = row.lastSuccessAt
    ? (nowMs - row.lastSuccessAt.getTime()) / 86_400_000
    : Infinity;
  return {
    feedId: row.feedId,
    lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    lastError: row.lastError ?? null,
    isStale: daysSinceSuccess > staleAfterDays,
  };
}

/** Load DataFeedStatus rows for Intel overview (BoE, HMLR, FCA lender sync). */
export async function getIntelFeedStatuses(
  deps: FeedStatusQueryDeps = defaultFeedStatusDeps,
): Promise<FeedStatusData[]> {
  const rows = await deps.findFeedRows([...INTEL_FEED_IDS]);
  const now = deps.nowMs();
  const rowMap = new Map(rows.map((r) => [r.feedId, r]));

  return INTEL_FEED_IDS.map((feedId) =>
    toFeedStatusData(feedId, rowMap.get(feedId) ?? null, now),
  );
}

/** Single-feed BoE health summary used by GET /api/health (PRD-27 B27-2). */
export async function getBoEFeedHealth(
  deps: FeedStatusQueryDeps = defaultFeedStatusDeps,
): Promise<FeedStatusData> {
  const rows = await deps.findFeedRows(['BOE_RATES']);
  return toFeedStatusData('BOE_RATES', rows[0] ?? null, deps.nowMs());
}

export interface CurrentRatesData {
  fixed2yr: { value: number; asAt: string; retrievedAt: string } | null;
  fixed5yr: { value: number; asAt: string; retrievedAt: string } | null;
  variable75: { value: number; asAt: string; retrievedAt: string } | null;
  bankRate: { value: number; asAt: string; retrievedAt: string } | null;
}

/**
 * Slim payload for the Calculator market context panel.
 */
export async function getCurrentRates(): Promise<CurrentRatesData> {
  const toSlot = (point: { value: number; validFrom: Date; retrievedAt: Date } | null) =>
    point
      ? {
          value: point.value,
          asAt: point.validFrom.toISOString(),
          retrievedAt: point.retrievedAt.toISOString(),
        }
      : null;

  const [fixed2yr, fixed5yr, variable75, bankRate] = await Promise.all([
    currentPoint(BOE_SERIES.FIXED_2YR_75LTV),
    currentPoint(BOE_SERIES.FIXED_5YR_75LTV),
    currentPoint(BOE_SERIES.VARIABLE_75LTV),
    currentPoint(BOE_SERIES.BANK_RATE),
  ]);

  return {
    fixed2yr: toSlot(fixed2yr),
    fixed5yr: toSlot(fixed5yr),
    variable75: toSlot(variable75),
    bankRate: toSlot(bankRate),
  };
}
