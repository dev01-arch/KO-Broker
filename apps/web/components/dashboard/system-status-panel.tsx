'use client';

import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { useIntelligenceOverview, useRefreshBoeRates } from '@/hooks/use-intelligence';
import { useIsAdmin } from '@/hooks/use-org';
import { useHealth } from '@/hooks/use-system';
import { formatApiError } from '@/lib/api/client';
import { BOE_SERIES_META, type BoESeriesKey } from '@/lib/intelligence/boe-series';

function formatStamp(iso: string | null | undefined) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatPct(value: number | null | undefined) {
  if (value == null) return '—';
  return `${value.toFixed(2)}%`;
}

const SERIES_ORDER: BoESeriesKey[] = [
  'BANK_RATE',
  'FIXED_2YR_75LTV',
  'FIXED_5YR_75LTV',
  'VARIABLE_75LTV',
  'EFFECTIVE_NEW',
  'EFFECTIVE_OUTSTANDING',
];

export function SystemStatusPanel() {
  const { data: health, isLoading: healthLoading, isError, error } = useHealth();
  const { data: overview, isLoading: overviewLoading } = useIntelligenceOverview(true);
  const isAdmin = useIsAdmin();
  const refreshBoe = useRefreshBoeRates();

  const boe = health?.feeds?.boe;
  const ratesStale = Boolean(overview?.ratesStale || boe?.isStale);
  const waiting = Boolean(overview?.waitingForImport);
  const boeHealthy = !ratesStale && !waiting && Boolean(boe?.lastSuccessAt);
  const isLoading = healthLoading || overviewLoading;

  const ratesByCode = new Map(
    (overview?.rates ?? [])
      .filter((rate) => rate.seriesCode)
      .map((rate) => [rate.seriesCode as string, rate]),
  );

  const rows = SERIES_ORDER.map((key) => {
    const meta = BOE_SERIES_META[key];
    const rate = ratesByCode.get(meta.code);
    const hasValue = rate?.valuePct != null;
    let status: 'ok' | 'stale' | 'missing' = 'missing';
    if (hasValue && ratesStale) status = 'stale';
    else if (hasValue) status = 'ok';

    return {
      key,
      name: meta.label,
      code: meta.code,
      value: formatPct(rate?.valuePct),
      dataMonth: rate?.asAt ?? overview?.boeDataMonth ?? '—',
      retrieved: rate?.retrievedAt ?? overview?.boeRetrievedLabel ?? formatStamp(boe?.lastSuccessAt),
      status,
    };
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-[22px] font-extrabold tracking-tight text-ink sm:text-[26px]">
            System Status — Data Feeds
          </h2>
          <p className="mt-1 text-sm text-[#5b665f]">
            Monitor Bank of England rate feed health and run manual updates.
          </p>
        </div>
        {isAdmin ? (
          <button
            type="button"
            disabled={refreshBoe.isPending}
            onClick={() => refreshBoe.mutate()}
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[10px] border-[1.5px] border-brand-teal-700 bg-white px-4 text-[13px] font-bold text-brand-teal-700 disabled:cursor-wait disabled:opacity-65"
          >
            {refreshBoe.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            {refreshBoe.isPending ? 'Fetching BoE CSV…' : 'Run BoE ingest now'}
          </button>
        ) : null}
      </div>

      {isError ? (
        <p className="text-xs text-red">
          {formatApiError(error, { fallback: 'Could not reach the health endpoint.' })}
        </p>
      ) : null}

      {/* PRD-27 FR-4 — BoE CSV feed card + series table (matches visual guide) */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[rgba(13,31,26,0.09)] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <p className="font-heading text-base font-bold text-ink">
              BOE_RATES — Bank of England CSV Feed
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#71717A]">
              Cron: daily 07:00 UTC · Stale alert threshold: 40 days
            </p>
          </div>
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-ink-60" aria-label="Checking" />
          ) : (
            <span
              className={[
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold',
                boeHealthy
                  ? 'border-[#ABEFC6] bg-[#ECFDF3] text-[#027A48]'
                  : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
              ].join(' ')}
            >
              ● {boeHealthy ? 'Healthy' : ratesStale ? 'Stale' : waiting ? 'Waiting' : 'Degraded'}
            </span>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#F0F0F2]">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#FAFAFA]">
                {['Series', 'Code', 'Latest Value', 'Data Month', 'Last Retrieved', 'Status'].map(
                  (heading) => (
                    <th
                      key={heading}
                      className="border-b border-[#F0F0F2] px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-[#A1A1AA]"
                    >
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-[#F4F4F5] last:border-b-0">
                  <td className="px-3 py-2.5 font-bold text-ink">{row.name}</td>
                  <td className="px-3 py-2.5">
                    <code className="rounded bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
                      {row.code}
                    </code>
                  </td>
                  <td className="font-numeric px-3 py-2.5 font-bold text-ink">{row.value}</td>
                  <td className="px-3 py-2.5 text-[#3F3F46]">{row.dataMonth}</td>
                  <td className="px-3 py-2.5 text-[#3F3F46]">{row.retrieved}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={[
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold',
                        row.status === 'ok'
                          ? 'border-[#ABEFC6] bg-[#ECFDF3] text-[#027A48]'
                          : row.status === 'stale'
                            ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                            : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]',
                      ].join(' ')}
                    >
                      {row.status === 'ok' ? 'OK' : row.status === 'stale' ? 'Stale' : 'Missing'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-2 rounded-xl border border-[#F0F0F2] bg-[#FAFAFA] px-4 py-3 text-[12.5px] sm:grid-cols-3">
          <div>
            <p className="text-[#71717A]">Last success</p>
            <p className="mt-0.5 font-medium text-ink">{formatStamp(boe?.lastSuccessAt)}</p>
          </div>
          <div>
            <p className="text-[#71717A]">Last attempt</p>
            <p className="mt-0.5 font-medium text-ink">{formatStamp(boe?.lastAttemptAt)}</p>
          </div>
          <div>
            <p className="text-[#71717A]">Last error</p>
            <p className="mt-0.5 font-medium text-ink">{boe?.lastError?.trim() || '—'}</p>
          </div>
        </div>

        {refreshBoe.isError ? (
          <p className="text-xs text-red">
            {formatApiError(refreshBoe.error, {
              fallback: 'BoE refresh failed. Try again shortly.',
            })}
          </p>
        ) : null}
        {refreshBoe.isSuccess ? (
          <p className="text-xs font-medium text-brand-teal-700">
            Ingest finished ({refreshBoe.data.feedStatus}). Overview rates will refresh shortly.
          </p>
        ) : null}
      </div>

      {/* Compact platform services — secondary to BoE feed visual */}
      <div className="rounded-2xl border border-[rgba(13,31,26,0.09)] bg-white p-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-[#A1A1AA]">
          Platform services
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#F0F0F2] px-4 py-3">
            <span className="text-sm font-medium text-ink">Database</span>
            {healthLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-60" aria-label="Checking" />
            ) : health?.services.db ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-teal-700">
                <CheckCircle2 className="h-4 w-4" />
                Operational
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red">
                <XCircle className="h-4 w-4" />
                Unavailable
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[#F0F0F2] px-4 py-3">
            <span className="text-sm font-medium text-ink">AI (OpenRouter)</span>
            {healthLoading ? (
              <Loader2 className="h-4 w-4 animate-spin text-ink-60" aria-label="Checking" />
            ) : health?.services.ai ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-teal-700">
                <CheckCircle2 className="h-4 w-4" />
                Operational
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red">
                <XCircle className="h-4 w-4" />
                Unavailable
              </span>
            )}
          </div>
        </div>
        {!healthLoading && health && !health.services.ai ? (
          <p className="mt-3 rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-xs text-ink-60">
            OpenRouter is not configured. Add{' '}
            <code className="font-mono text-[11px] text-ink">OPENROUTER_API_KEY</code>
            {', optionally '}
            <code className="font-mono text-[11px] text-ink">OPENROUTER_MODEL</code>
            {', then restart the dev server.'}
          </p>
        ) : null}
      </div>
    </div>
  );
}
