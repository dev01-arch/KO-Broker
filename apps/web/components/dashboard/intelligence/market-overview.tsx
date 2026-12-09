'use client';

import { BarChart3, Loader2, PoundSterling, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { useIsAdmin } from '@/hooks/use-org';
import { useRefreshBoeRates } from '@/hooks/use-intelligence';
import { formatApiError } from '@/lib/api/client';
import type { IntelligenceOverview, MarketSignal } from '@/lib/intelligence/types';
import { ComplianceBar } from './compliance-bar';

type Props = {
  data: IntelligenceOverview | undefined;
  isLoading?: boolean;
};

function formatPct(value: number | null) {
  if (value == null) return '—';
  return `${value.toFixed(2)}%`;
}

function signalLabel(signal: MarketSignal | null) {
  if (!signal) return null;
  if (signal === 'IMPROVING') return 'IMPROVING';
  if (signal === 'WORSENING') return 'WORSENING';
  return 'STABLE';
}

function cardIcon(id: string) {
  if (id === 'effective_new') return <PoundSterling className="h-4 w-4 stroke-[#5b665f]" />;
  if (id.includes('ltv')) return <BarChart3 className="h-4 w-4 stroke-[#5b665f]" />;
  return <TrendingUp className="h-4 w-4 stroke-[#5b665f]" />;
}

function provenanceLine(asAt: string | null | undefined, retrievedAt: string | null | undefined) {
  const month = asAt?.trim() || '—';
  const retrieved = retrievedAt?.trim() || '—';
  return `Source: Bank of England, data for ${month}, retrieved ${retrieved}`;
}

/** Same gradient set as dashboard Overview KPI cards (`ov-kpi-card`). */
const RATE_CARD_STYLES = [
  {
    background: 'linear-gradient(207deg, #DBFAFF -9.75%, #FFF 38.67%)',
    border: '#AEC9CE',
    shadow: '0 3.758px 6.764px 0 rgba(190,200,202,0.19)',
  },
  {
    background: 'linear-gradient(207deg, #E9ECFF -9.75%, #FFF 38.67%)',
    border: '#A19BBF',
    shadow: '0 6.421px 11.558px 0 #F0F2FF',
  },
  {
    background: 'linear-gradient(207deg, #D5FBEE -9.75%, #FFF 38.67%)',
    border: '#AECEC0',
    shadow: '0 3.758px 6.764px 0 rgba(190,200,202,0.19)',
  },
  {
    background: 'linear-gradient(207deg, #F9C5DC -9.75%, #FFF 38.67%)',
    border: '#CEAEC8',
    shadow: '0 3.758px 6.764px 0 rgba(190,200,202,0.19)',
  },
] as const;

const STALE_CARD_STYLE = {
  background: 'linear-gradient(155deg, #FFFDF8 0%, #FFFFFF 100%)',
  border: '#FDE68A',
  shadow: '0 3.758px 6.764px 0 rgba(190,200,202,0.12)',
} as const;

export function MarketOverview({ data, isLoading }: Props) {
  const isAdmin = useIsAdmin();
  const refresh = useRefreshBoeRates();

  if (isLoading && !data) {
    return (
      <div className="rounded-2xl border border-[#E4E4E4] bg-white p-8 text-sm text-[#8b948d]">
        Loading market overview…
      </div>
    );
  }

  const waiting = data?.waitingForImport ?? true;
  const rates = data?.rates ?? [];
  const ratesStale = Boolean(data?.ratesStale);
  const dataMonth = data?.boeDataMonth ?? '—';
  const retrieved = data?.boeRetrievedLabel ?? '—';
  const staleDays = data?.boeStaleDays;

  return (
    <div>
      {ratesStale ? (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border-[1.5px] border-[#F59E0B] bg-[#FFFBEB] px-[18px] py-[15px]"
        >
          <div className="flex min-w-[220px] flex-1 items-start gap-3">
            <span className="text-xl leading-none" aria-hidden>
              ⚠
            </span>
            <div>
              <p className="text-sm font-bold text-[#92400E]">
                Bank of England figures may be out of date
              </p>
              <p className="mt-0.5 text-[12.5px] text-[#78350F]">
                {data?.boeRetrievedLabel
                  ? `Last successful update was ${data.boeRetrievedLabel}${
                      staleDays != null ? ` (${staleDays} day${staleDays === 1 ? '' : 's'} ago)` : ''
                    }. Figures shown below are for ${dataMonth} and may not reflect the latest monthly publication.`
                  : `Figures below may not reflect the latest monthly publication.`}
                {isAdmin
                  ? ' Click Refresh to trigger the BoE CSV ingest.'
                  : ' Your firm administrator has been alerted automatically.'}
              </p>
              {refresh.isError ? (
                <p className="mt-1.5 text-[12px] font-semibold text-[#B91C1C]">
                  {formatApiError(refresh.error, { fallback: 'Refresh failed. Try again shortly.' })}
                </p>
              ) : null}
            </div>
          </div>
          {isAdmin ? (
            <button
              type="button"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
              className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-[10px] border-[1.5px] border-[#D97706] bg-white px-4 text-[13px] font-bold text-[#92400E] disabled:cursor-wait disabled:opacity-65"
            >
              {refresh.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              )}
              {refresh.isPending ? 'Fetching BoE CSV…' : 'Refresh BoE feed'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[rgba(13,31,26,0.09)] bg-white px-4 py-3 text-[12.5px] text-[#52525B]">
        <span>
          <strong className="text-ink">Source: Bank of England</strong>
          {' · '}
          Data for {dataMonth}
          {' · '}
          Retrieved {retrieved}
        </span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${
            ratesStale
              ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
              : waiting
                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#ABEFC6] bg-[#ECFDF3] text-[#027A48]'
          }`}
        >
          ●{' '}
          {ratesStale
            ? staleDays != null
              ? `Stale (${staleDays}d old)`
              : 'Stale'
            : waiting
              ? 'Waiting for import'
              : 'Feed healthy'}
        </span>
      </div>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {rates.map((card, index) => {
          const good =
            card.change12mPts != null ? card.change12mPts < 0 : card.tone === 'good';
          const bad = card.tone === 'bad' || (card.change12mPts != null && card.change12mPts > 0);
          const style = ratesStale ? STALE_CARD_STYLE : RATE_CARD_STYLES[index % RATE_CARD_STYLES.length];
          return (
            <div
              key={card.id}
              className="rounded-[15px] border p-5"
              style={{
                background: style.background,
                borderColor: style.border,
                boxShadow: style.shadow,
              }}
            >
              <div className="mb-4 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-ink">{card.label}</p>
                  <p className="mt-0.5 text-xs text-[#8b948d]">{card.subtitle}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {card.seriesCode ? (
                    <span className="rounded bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[10.5px] text-[#71717A]">
                      {card.seriesCode}
                    </span>
                  ) : null}
                  <div className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-[#f4f5f2]">
                    {cardIcon(card.id)}
                  </div>
                </div>
              </div>
              <p className="font-numeric mb-1.5 text-[27px] font-extrabold tracking-tight text-ink">
                {formatPct(card.valuePct)}
              </p>
              {waiting && card.valuePct == null ? (
                <p className="text-[12.5px] font-semibold text-[#8b948d]">
                  Waiting for first rate import
                </p>
              ) : card.changeLabel ? (
                <p
                  className={`flex items-center gap-1 text-[12.5px] font-semibold ${
                    good ? 'text-brand-teal-700' : bad ? 'text-[#c23b3b]' : 'text-[#5b665f]'
                  }`}
                >
                  {good ? (
                    <TrendingDown className="h-3 w-3" aria-hidden />
                  ) : bad ? (
                    <TrendingUp className="h-3 w-3" aria-hidden />
                  ) : null}
                  {card.changeLabel}
                </p>
              ) : (
                <p className="text-[12.5px] text-[#8b948d]">—</p>
              )}
              <p className="mt-3 border-t border-[#F0F0F2] pt-2.5 text-[11.5px] leading-relaxed text-[#71717A]">
                {provenanceLine(card.asAt, card.retrievedAt ?? data?.boeRetrievedLabel)}
              </p>
            </div>
          );
        })}
      </div>

      <div className="mb-5 rounded-[18px] bg-brand-teal-700 px-6 py-6 text-white">
        {data?.signal ? (
          <>
            <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/14 px-3 py-1.5 text-xs font-bold tracking-wide">
              <TrendingUp className="h-3.5 w-3.5 stroke-[#bfe9d8]" aria-hidden />
              MARKET SIGNAL — {signalLabel(data.signal)}
            </div>
            <p className="max-w-xl text-[15px] font-medium leading-relaxed text-[#eaf7f1]">
              {data.signalSummary}
            </p>
            {data.signalMeta ? (
              <p className="mt-2.5 text-xs text-[#9fd6c1]">{data.signalMeta}</p>
            ) : null}
          </>
        ) : (
          <>
            <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full bg-white/14 px-3 py-1.5 text-xs font-bold tracking-wide">
              MARKET SIGNAL — WAITING
            </div>
            <p className="max-w-xl text-[15px] font-medium leading-relaxed text-[#eaf7f1]">
              Market signal will appear after the first Bank of England rate import.
            </p>
          </>
        )}
      </div>

      <section>
        <h3 className="mb-3 text-[15px] font-bold text-ink">Data sources</h3>
        <div className="grid gap-4 md:grid-cols-3">
          {(data?.feeds ?? []).map((feed) => (
            <div key={feed.feedId} className="rounded-[18px] border border-[#E4E4E4] bg-white p-5">
              <div className="flex justify-between gap-3 border-b border-dashed border-[#E4E4E4] py-2 text-[13px]">
                <span className="text-[#5b665f]">{feed.label}</span>
                <span className="font-semibold text-ink">{feed.cadence}</span>
              </div>
              <div className="flex justify-between gap-3 py-2 text-[13px]">
                <span className="text-[#5b665f]">Last retrieved</span>
                <span className="font-bold text-ink">{feed.lastRetrievedLabel ?? '—'}</span>
              </div>
              {feed.feedId === 'BOE_RATES' ? (
                <div className="flex justify-between gap-3 py-2 text-[13px]">
                  <span className="text-[#5b665f]">Health</span>
                  <span
                    className={`font-bold ${
                      feed.isStale ? 'text-[#92400E]' : 'text-brand-teal-700'
                    }`}
                  >
                    {feed.isStale ? 'Stale' : waiting ? 'Waiting' : 'Healthy'}
                  </span>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <ComplianceBar />
    </div>
  );
}
