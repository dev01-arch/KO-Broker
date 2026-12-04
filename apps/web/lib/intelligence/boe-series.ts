/**
 * Bank of England statistical series codes — PRD-15 B1 & PRD-27 B27-3/B27-4
 *
 * Series IDs verified against live BoE Statistical Interactive Database (_iadb-fromshowcolumns.asp):
 *   https://www.bankofengland.co.uk/boeapps/database/
 */

export const BOE_USER_AGENT = 'KO-Broker-Platform/1.0 (+https://koplatform.co.uk)';

// ── Series code map ───────────────────────────────────────────────────────────

/**
 * Each entry maps a domain key to its verified active Bank of England series code.
 */
export const BOE_SERIES = {
  /**
   * 2-year fixed quoted mortgage rate (75% LTV)
   * BoE series IUMBV34 — 2 year (75% LTV) fixed rate mortgage to households
   */
  FIXED_2YR_75LTV: 'IUMBV34',

  /**
   * 5-year fixed quoted mortgage rate (75% LTV)
   * BoE series IUMBV42 — 5 year (75% LTV) fixed rate mortgage to households
   */
  FIXED_5YR_75LTV: 'IUMBV42',

  /**
   * Variable quoted mortgage rate (75% LTV)
   * BoE series IUMBV48 — 2 year (75% LTV) variable rate mortgage to households
   */
  VARIABLE_75LTV: 'IUMBV48',

  /**
   * Effective weighted fixed rate on loans secured on dwellings to households
   * BoE series CFMBJ78
   */
  EFFECTIVE_NEW: 'CFMBJ78',

  /**
   * Effective weighted average rate on loans secured on dwellings to households (stock)
   * BoE series CFMHSDE
   */
  EFFECTIVE_OUTSTANDING: 'CFMHSDE',

  /**
   * Official Bank Rate (Monetary Policy Committee base rate)
   * BoE series IUDBEDR (daily series)
   */
  BANK_RATE: 'IUDBEDR',
} as const;

export type BoESeriesKey = keyof typeof BOE_SERIES;
export type BoESeriesCode = (typeof BOE_SERIES)[BoESeriesKey];

export interface BoESeriesMetaEntry {
  code: BoESeriesCode;
  label: string;
  granularity: 'monthly' | 'daily';
  /** Keywords expected in the BoE SERIES,DESCRIPTION header to catch silent code/title shifts. */
  expectedTitleKeywords: string[];
}

export const BOE_SERIES_META: Record<BoESeriesKey, BoESeriesMetaEntry> = {
  FIXED_2YR_75LTV: {
    code: BOE_SERIES.FIXED_2YR_75LTV,
    label: '2yr Fixed (75% LTV)',
    granularity: 'monthly',
    expectedTitleKeywords: ['2 year', '75%', 'fixed'],
  },
  FIXED_5YR_75LTV: {
    code: BOE_SERIES.FIXED_5YR_75LTV,
    label: '5yr Fixed (75% LTV)',
    granularity: 'monthly',
    expectedTitleKeywords: ['5 year', '75%', 'fixed'],
  },
  VARIABLE_75LTV: {
    code: BOE_SERIES.VARIABLE_75LTV,
    label: 'Variable Rate (75% LTV)',
    granularity: 'monthly',
    expectedTitleKeywords: ['variable', '75%'],
  },
  EFFECTIVE_NEW: {
    code: BOE_SERIES.EFFECTIVE_NEW,
    label: 'Effective Fixed (Dwellings)',
    granularity: 'monthly',
    expectedTitleKeywords: ['secured on dwellings', 'fixed'],
  },
  EFFECTIVE_OUTSTANDING: {
    code: BOE_SERIES.EFFECTIVE_OUTSTANDING,
    label: 'Effective Avg (Dwellings)',
    granularity: 'monthly',
    expectedTitleKeywords: ['secured on dwellings'],
  },
  BANK_RATE: {
    code: BOE_SERIES.BANK_RATE,
    label: 'Official Bank Rate',
    granularity: 'daily',
    expectedTitleKeywords: ['bank rate'],
  },
};

/**
 * Human-readable labels for each series — used in Overview cards and sourcesJson.
 */
export const BOE_SERIES_LABELS: Record<BoESeriesKey, string> = {
  FIXED_2YR_75LTV: BOE_SERIES_META.FIXED_2YR_75LTV.label,
  FIXED_5YR_75LTV: BOE_SERIES_META.FIXED_5YR_75LTV.label,
  VARIABLE_75LTV: BOE_SERIES_META.VARIABLE_75LTV.label,
  EFFECTIVE_NEW: BOE_SERIES_META.EFFECTIVE_NEW.label,
  EFFECTIVE_OUTSTANDING: BOE_SERIES_META.EFFECTIVE_OUTSTANDING.label,
  BANK_RATE: BOE_SERIES_META.BANK_RATE.label,
};

/**
 * Benchmark series surfaced on the Overview cards (including Official Bank Rate).
 */
export const OVERVIEW_SERIES: BoESeriesKey[] = [
  'FIXED_2YR_75LTV',
  'FIXED_5YR_75LTV',
  'VARIABLE_75LTV',
  'EFFECTIVE_NEW',
  'BANK_RATE',
];

/**
 * The two series used to compute marketSignal (12-month trend).
 * Signal = IMPROVING if both change <= -25bps; WORSENING if both >= +25bps; else STABLE.
 */
export const SIGNAL_SERIES: [BoESeriesKey, BoESeriesKey] = [
  'FIXED_2YR_75LTV',
  'FIXED_5YR_75LTV',
];

/**
 * BoE documented IADB CSV download endpoint (`_iadb-fromshowcolumns.asp?csv.x=yes`).
 * `CSVF=TT` emits a `SERIES,DESCRIPTION` header block followed by `DATE,<CODE>` rows
 * with 4-digit years (`DD Mon YYYY`), enabling explicit title verification.
 */
export const BOE_API_BASE =
  'https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp';

export function buildBoEUrl(seriesCode: string, dateFrom = '01/Jan/2020'): string {
  const params = new URLSearchParams({
    'csv.x': 'yes',
    Datefrom: dateFrom,
    Dateto: 'now',
    SeriesCodes: seriesCode,
    UsingCodes: 'Y',
    CSVF: 'TT',
    VPD: 'Y',
    VFD: 'N',
  });
  return `${BOE_API_BASE}?${params.toString()}`;
}
