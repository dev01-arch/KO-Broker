import type { FeeSummaryBreakdown } from '@/lib/cases/fee-math';

interface CacheEntry {
  value: FeeSummaryBreakdown;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 60_000;
const feesSummaryStore = new Map<string, CacheEntry>();

export function buildFeesSummaryCacheKey(
  orgId: string,
  params: {
    scopeUserId?: string;
    from?: string;
    to?: string;
    adviser?: string;
    stage?: string;
  },
): string {
  return JSON.stringify([
    orgId,
    params.scopeUserId ?? 'org',
    params.from ?? '',
    params.to ?? '',
    params.adviser ?? '',
    params.stage ?? '',
  ]);
}

export function getCachedFeesSummary(
  key: string,
  nowMs: number = Date.now(),
): FeeSummaryBreakdown | null {
  const entry = feesSummaryStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    feesSummaryStore.delete(key);
    return null;
  }
  return entry.value;
}

export function setCachedFeesSummary(
  key: string,
  value: FeeSummaryBreakdown,
  ttlMs: number = DEFAULT_TTL_MS,
  nowMs: number = Date.now(),
): void {
  feesSummaryStore.set(key, { value, expiresAt: nowMs + ttlMs });
}

export function invalidateFeesSummaryCache(orgId?: string): void {
  if (!orgId) {
    feesSummaryStore.clear();
    return;
  }
  const prefix = JSON.stringify([orgId]).slice(0, -1); // '["orgId"'
  for (const key of feesSummaryStore.keys()) {
    if (key.startsWith(prefix)) {
      feesSummaryStore.delete(key);
    }
  }
}
