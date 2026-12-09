/**
 * PRD-20 Phase 2 — deterministic lender screening fixtures + helpers (PM/FE).
 *
 * Matches prd-20-flexible-comparison.html screening sets until BR-7
 * POST /api/cases/[id]/screen-lenders is available. Missing rule data is
 * always UNKNOWN (never silently eligible) — BR-8 / FR-5.
 */

export const CASE_PROFILE_TAGS = [
  'STANDARD',
  'ADVERSE_CREDIT',
  'HIGH_INCOME_MULTIPLE',
  'INTEREST_ONLY',
  'FOREIGN_NATIONAL',
] as const;

export type CaseProfileTag = (typeof CASE_PROFILE_TAGS)[number];

export type LenderScreeningOutcome = 'ELIGIBLE' | 'DISCARDED' | 'UNKNOWN' | 'OVERRIDDEN';

export interface LenderScreeningRow {
  lender: string;
  outcome: LenderScreeningOutcome;
  reason: string;
  asOf: string;
  added: boolean;
  overrideReason?: string;
}

export interface CaseProfileParams {
  incomeMultiple?: number;
  clientAge?: number;
}

export const PROFILE_EXPECTED_COMPARISONS: Record<CaseProfileTag, number> = {
  STANDARD: 3,
  ADVERSE_CREDIT: 1,
  HIGH_INCOME_MULTIPLE: 3,
  INTEREST_ONLY: 3,
  FOREIGN_NATIONAL: 3,
};

export function expectedComparisonsForProfiles(tags: string[]): number {
  if (!tags.length || tags.includes('STANDARD')) return PROFILE_EXPECTED_COMPARISONS.STANDARD;
  if (tags.includes('ADVERSE_CREDIT')) return PROFILE_EXPECTED_COMPARISONS.ADVERSE_CREDIT;
  return RESEARCH_MIN_FALLBACK;
}

const RESEARCH_MIN_FALLBACK = 3;

const SCREENING_SETS: Record<CaseProfileTag, LenderScreeningRow[]> = {
  ADVERSE_CREDIT: [
    {
      lender: 'Pepper Money',
      outcome: 'ELIGIBLE',
      reason: 'Accepts defaults > 12 months old up to 75% LTV',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Kensington Mortgages',
      outcome: 'ELIGIBLE',
      reason: 'Specialist adverse tier accepts up to 2 defaults in 24m',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Halifax',
      outcome: 'DISCARDED',
      reason: 'No unsatisfied or recent defaults permitted in last 36 months',
      asOf: '28 Nov 2026',
      added: false,
    },
    {
      lender: 'Nationwide',
      outcome: 'DISCARDED',
      reason: 'Clean credit required for standard residential lending',
      asOf: '29 Nov 2026',
      added: false,
    },
    {
      lender: 'Vernon Building Society',
      outcome: 'UNKNOWN',
      reason: 'Rule data not held — check with lender directly',
      asOf: 'Not verified',
      added: false,
    },
  ],
  HIGH_INCOME_MULTIPLE: [
    {
      lender: 'Nationwide (Helping Hand)',
      outcome: 'ELIGIBLE',
      reason: 'Supports up to 6.0x income multiple for eligible clean-credit applicants',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Halifax',
      outcome: 'DISCARDED',
      reason: 'Max income multiple 4.5x < required 6.0x',
      asOf: '28 Nov 2026',
      added: false,
    },
    {
      lender: 'Santander',
      outcome: 'DISCARDED',
      reason: 'Max income multiple 4.45x < required 6.0x for income under £100k',
      asOf: '30 Nov 2026',
      added: false,
    },
    {
      lender: 'Metro Bank',
      outcome: 'UNKNOWN',
      reason: 'Rule data not held — check with lender directly',
      asOf: 'Not verified',
      added: false,
    },
  ],
  INTEREST_ONLY: [
    {
      lender: 'Barclays',
      outcome: 'ELIGIBLE',
      reason: 'Interest-only accepted above £75k income with verified repayment vehicle',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'NatWest',
      outcome: 'DISCARDED',
      reason: 'Interest-only needs minimum income £75,000; client income £52,000',
      asOf: '27 Nov 2026',
      added: false,
    },
    {
      lender: 'HSBC UK',
      outcome: 'DISCARDED',
      reason: 'Minimum equity £250,000 required for sale-of-property repayment',
      asOf: '27 Nov 2026',
      added: false,
    },
  ],
  FOREIGN_NATIONAL: [
    {
      lender: 'HSBC UK',
      outcome: 'ELIGIBLE',
      reason: 'Accepts Skilled Worker visa with >= 12 months UK residency',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Nationwide',
      outcome: 'DISCARDED',
      reason: 'Requires indefinite leave to remain (ILR) at > 75% LTV',
      asOf: '29 Nov 2026',
      added: false,
    },
  ],
  STANDARD: [
    {
      lender: 'Halifax',
      outcome: 'ELIGIBLE',
      reason: 'Standard residential criteria met (75% LTV, 4.5x LTI)',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Nationwide',
      outcome: 'ELIGIBLE',
      reason: 'Standard residential criteria met',
      asOf: '01 Dec 2026',
      added: false,
    },
    {
      lender: 'Barclays',
      outcome: 'ELIGIBLE',
      reason: 'Standard residential criteria met',
      asOf: '01 Dec 2026',
      added: false,
    },
  ],
};

function cloneRows(rows: LenderScreeningRow[]): LenderScreeningRow[] {
  return rows.map((row) => ({ ...row }));
}

/**
 * Returns deterministic screening rows for the active profile tag.
 * HIGH_INCOME_MULTIPLE reasons cite the required multiple from params.
 */
export function screenLendersForProfile(
  tags: string[],
  params: CaseProfileParams = {},
): LenderScreeningRow[] {
  const primary =
    (tags.find((t) => t !== 'STANDARD') as CaseProfileTag | undefined) ??
    (tags.includes('STANDARD') ? 'STANDARD' : 'STANDARD');
  const key: CaseProfileTag = CASE_PROFILE_TAGS.includes(primary as CaseProfileTag)
    ? (primary as CaseProfileTag)
    : 'STANDARD';
  const rows = cloneRows(SCREENING_SETS[key] ?? SCREENING_SETS.STANDARD);
  if (key === 'HIGH_INCOME_MULTIPLE') {
    const required = params.incomeMultiple ?? 6;
    return rows.map((row) => {
      if (row.outcome !== 'DISCARDED') return row;
      return {
        ...row,
        reason: row.reason.replace(/required\s+[\d.]+x/i, `required ${required.toFixed(1)}x`),
      };
    });
  }
  // Eligible first, then discarded, then unknown — AC-1.
  const rank = (o: LenderScreeningOutcome) =>
    o === 'ELIGIBLE' || o === 'OVERRIDDEN' ? 0 : o === 'DISCARDED' ? 1 : 2;
  return rows.sort((a, b) => rank(a.outcome) - rank(b.outcome));
}

export function applyOverride(
  rows: LenderScreeningRow[],
  index: number,
  reason: string,
): LenderScreeningRow[] {
  const next = cloneRows(rows);
  const row = next[index];
  if (!row) return next;
  next[index] = {
    ...row,
    outcome: 'OVERRIDDEN',
    overrideReason: reason.trim(),
    reason: `Broker override: ${reason.trim()} (was: ${row.reason})`,
  };
  return next;
}

export function discardedReportLines(rows: LenderScreeningRow[]): string[] {
  return rows
    .filter((r) => r.outcome === 'DISCARDED' || r.outcome === 'OVERRIDDEN')
    .map((r) => {
      const label = r.outcome === 'OVERRIDDEN' ? 'Override recorded' : 'Excluded';
      return `${r.lender} (${label}): ${r.reason}`;
    });
}

export function profileStorageKey(caseId: string) {
  return `ko-prd20-profile:${caseId}`;
}

export function loadStoredProfile(caseId: string): {
  tags: CaseProfileTag[];
  params: CaseProfileParams;
} | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(profileStorageKey(caseId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tags?: string[]; params?: CaseProfileParams };
    const tags = (parsed.tags ?? []).filter((t): t is CaseProfileTag =>
      CASE_PROFILE_TAGS.includes(t as CaseProfileTag),
    );
    return { tags, params: parsed.params ?? {} };
  } catch {
    return null;
  }
}

export function storeProfile(caseId: string, tags: CaseProfileTag[], params: CaseProfileParams) {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(profileStorageKey(caseId), JSON.stringify({ tags, params }));
  } catch {
    // Best-effort only.
  }
}
