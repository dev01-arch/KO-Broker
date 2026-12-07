/**
 * PRD-24 FE helpers — Client mortgage rate-end alerts (local until BE alerts engine).
 * Distinct from PRD-18 pipeline radar (Case.initialRateEndsAt) and PRD-25 case existingProduct.
 */

export const RATE_END_STORAGE_KEY = 'ko-prd24-rate-end-mortgages';
export const RATE_END_PREFS_KEY = 'ko-prd24-rate-end-prefs';

export type RateEndSource = 'Case completion' | 'Fact-Find' | 'Manual';

export type RateEndStatus = 'Not contacted' | 'Contacted' | 'Dismissed';

export type ExistingMortgageAlertRow = {
  id: string;
  clientId: string;
  clientName: string;
  lender: string;
  rateType: string;
  currentRatePct: number;
  /** YYYY-MM-DD */
  rateEndsAt: string;
  balance: number;
  adviser: string;
  source: RateEndSource;
  status: RateEndStatus;
  /** Skip rules (Inactive / Referred / open Remortgage|PT) — seed sets false. */
  skipped?: boolean;
};

export type RateEndAlertPrefs = {
  alert180: boolean;
  alert90: boolean;
  alert30: boolean;
  emailDigest: boolean;
};

export const DEFAULT_RATE_END_PREFS: RateEndAlertPrefs = {
  alert180: true,
  alert90: true,
  alert30: true,
  emailDigest: true,
};

/** Demo seed aligned with prd-24-rate-end-alerts.html names. */
export const DEMO_RATE_END_ROWS: ExistingMortgageAlertRow[] = [
  {
    id: 're-mensah',
    clientId: 'mensah',
    clientName: 'David Mensah',
    lender: 'Halifax',
    rateType: 'Fixed',
    currentRatePct: 4.64,
    rateEndsAt: '2026-12-23',
    balance: 198000,
    adviser: 'Alex Morgan',
    source: 'Case completion',
    status: 'Not contacted',
  },
  {
    id: 're-brooks',
    clientId: 'brooks',
    clientName: 'Hannah Brooks',
    lender: 'Santander',
    rateType: 'Fixed',
    currentRatePct: 4.19,
    rateEndsAt: '2026-12-30',
    balance: 162000,
    adviser: 'Alex Morgan',
    source: 'Fact-Find',
    status: 'Contacted',
  },
  {
    id: 're-patel',
    clientId: 'patel',
    clientName: 'Meera Patel',
    lender: 'Nationwide',
    rateType: 'Fixed',
    currentRatePct: 4.89,
    rateEndsAt: '2027-01-31',
    balance: 245000,
    adviser: 'Alex Morgan',
    source: 'Fact-Find',
    status: 'Not contacted',
  },
  {
    id: 're-bello',
    clientId: 'bello',
    clientName: 'Oluwaseun Bello',
    lender: 'NatWest',
    rateType: 'Tracker',
    currentRatePct: 5.1,
    rateEndsAt: '2027-02-18',
    balance: 210000,
    adviser: 'Joash K.',
    source: 'Manual',
    status: 'Not contacted',
  },
  {
    id: 're-chen',
    clientId: 'chen',
    clientName: 'Li Chen',
    lender: 'HSBC UK',
    rateType: 'Fixed',
    currentRatePct: 4.45,
    rateEndsAt: '2027-02-28',
    balance: 320000,
    adviser: 'Alex Morgan',
    source: 'Case completion',
    status: 'Not contacted',
  },
  {
    id: 're-okafor',
    clientId: 'okafor',
    clientName: 'Margaret Okafor',
    lender: 'Santander',
    rateType: 'Fixed',
    currentRatePct: 4.55,
    rateEndsAt: '2027-03-15',
    balance: 175000,
    adviser: 'J. Osei',
    source: 'Fact-Find',
    status: 'Not contacted',
  },
  {
    id: 're-wright',
    clientId: 'wright',
    clientName: 'James Wright',
    lender: 'Barclays',
    rateType: 'Fixed',
    currentRatePct: 4.35,
    rateEndsAt: '2027-04-10',
    balance: 155000,
    adviser: 'Alex Morgan',
    source: 'Manual',
    status: 'Not contacted',
  },
  {
    id: 're-lindqvist',
    clientId: 'lindqvist',
    clientName: 'Sasha Lindqvist',
    lender: 'Barclays',
    rateType: 'Fixed',
    currentRatePct: 4.29,
    rateEndsAt: '2027-05-01',
    balance: 380000,
    adviser: 'Alex Morgan',
    source: 'Manual',
    status: 'Not contacted',
  },
  {
    id: 're-khan',
    clientId: 'khan',
    clientName: 'Aisha Khan',
    lender: 'Halifax',
    rateType: 'Fixed',
    currentRatePct: 4.72,
    rateEndsAt: '2027-05-20',
    balance: 290000,
    adviser: 'Alex Morgan',
    source: 'Fact-Find',
    status: 'Not contacted',
  },
  {
    id: 're-nguyen',
    clientId: 'nguyen',
    clientName: 'Minh Nguyen',
    lender: 'Nationwide',
    rateType: 'Fixed',
    currentRatePct: 4.4,
    rateEndsAt: '2027-05-28',
    balance: 188000,
    adviser: 'Joash K.',
    source: 'Case completion',
    status: 'Not contacted',
  },
  {
    id: 're-garcia',
    clientId: 'garcia',
    clientName: 'Elena Garcia',
    lender: 'Virgin Money',
    rateType: 'Fixed',
    currentRatePct: 4.5,
    rateEndsAt: '2027-06-01',
    balance: 225000,
    adviser: 'Alex Morgan',
    source: 'Manual',
    status: 'Not contacted',
  },
];

function canUseStorage() {
  return typeof window !== 'undefined' && !!window.localStorage;
}

export function daysUntilRateEnd(rateEndsAt: string, now = new Date()): number {
  const ymd = String(rateEndsAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return Number.POSITIVE_INFINITY;
  const [y, m, d] = ymd.split('-').map(Number);
  const end = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((end - today) / 86400000);
}

export type RateEndUrgency = 'red' | 'amber' | 'calm';

export function rateEndUrgency(daysLeft: number): RateEndUrgency {
  if (daysLeft <= 30) return 'red';
  if (daysLeft <= 90) return 'amber';
  return 'calm';
}

export function readRateEndRows(): ExistingMortgageAlertRow[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(RATE_END_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ExistingMortgageAlertRow[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeRateEndRows(rows: ExistingMortgageAlertRow[]) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(RATE_END_STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // Private mode / quota.
  }
}

export function seedRateEndRowsIfEmpty(): ExistingMortgageAlertRow[] {
  const existing = readRateEndRows();
  if (existing.length > 0) return existing;
  writeRateEndRows(DEMO_RATE_END_ROWS);
  return DEMO_RATE_END_ROWS.slice();
}

export function dismissRateEndAlert(id: string): ExistingMortgageAlertRow[] {
  const rows = seedRateEndRowsIfEmpty().map((row) =>
    row.id === id ? { ...row, status: 'Dismissed' as const } : row,
  );
  writeRateEndRows(rows);
  return rows;
}

export function readRateEndPrefs(): RateEndAlertPrefs {
  if (!canUseStorage()) return { ...DEFAULT_RATE_END_PREFS };
  try {
    const raw = window.localStorage.getItem(RATE_END_PREFS_KEY);
    if (!raw) return { ...DEFAULT_RATE_END_PREFS };
    const parsed = JSON.parse(raw) as Partial<RateEndAlertPrefs>;
    return { ...DEFAULT_RATE_END_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_RATE_END_PREFS };
  }
}

export function writeRateEndPrefs(prefs: RateEndAlertPrefs) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(RATE_END_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode / quota.
  }
}

export function activeRateEndRows(
  rows: ExistingMortgageAlertRow[],
  now = new Date(),
): Array<ExistingMortgageAlertRow & { daysLeft: number; urgency: RateEndUrgency }> {
  return rows
    .filter((row) => !row.skipped && row.status !== 'Dismissed')
    .map((row) => {
      const daysLeft = daysUntilRateEnd(row.rateEndsAt, now);
      return { ...row, daysLeft, urgency: rateEndUrgency(daysLeft) };
    })
    .filter((row) => Number.isFinite(row.daysLeft) && row.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export function filterRateEndWindow(
  rows: ReturnType<typeof activeRateEndRows>,
  windowDays: 30 | 90 | 180,
) {
  return rows.filter((row) => row.daysLeft <= windowDays);
}

export function rateEndBucketCounts(rows: ReturnType<typeof activeRateEndRows>) {
  return {
    d30: rows.filter((r) => r.daysLeft <= 30).length,
    d90: rows.filter((r) => r.daysLeft <= 90).length,
    d180: rows.filter((r) => r.daysLeft <= 180).length,
  };
}
