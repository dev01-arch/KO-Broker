import type { CaseStage, FeeBasis, FeeKind, FeePayer, FeeStatus } from '@ko/types';

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const HUNDRED = BigInt(100);
const MILLION = BigInt(1_000_000);

/** Parse a non-negative base-10 decimal value into integer pence/cents using zero float arithmetic. */
export function toCents(raw: string | number | { toString(): string }): bigint {
  const str = typeof raw === 'string' ? raw.trim() : raw.toString().trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    throw new Error(`Invalid monetary value: '${str}'`);
  }
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const padded = `${fracPart}00`.slice(0, 3);
  const twoDigits = BigInt(`${wholePart}${padded.slice(0, 2)}`);
  const roundUp = Number(padded[2] ?? '0') >= 5 ? ONE : ZERO;
  const cents = twoDigits + roundUp;
  return negative ? -cents : cents;
}

export function centsToString(cents: bigint): string {
  const sign = cents < ZERO ? '-' : '';
  const abs = cents < ZERO ? -cents : cents;
  const whole = abs / HUNDRED;
  const frac = (abs % HUNDRED).toString().padStart(2, '0');
  return `${sign}${whole.toString()}.${frac}`;
}

/** Parse a percentage with up to 4 decimal places (`0.3500` -> `3500n`, scaled by 10,000). */
export function parsePercentScaled(raw: string | number | { toString(): string }): bigint {
  const str = typeof raw === 'string' ? raw.trim() : raw.toString().trim();
  if (!/^\d+(?:\.\d{1,4})?$/.test(str)) {
    throw new Error(`Invalid percentage value: '${str}'`);
  }
  const [wholePart = '0', fracPart = ''] = str.split('.');
  const fracPadded = `${fracPart}0000`.slice(0, 4);
  return BigInt(`${wholePart}${fracPadded}`);
}

/**
 * Exact base-10 server calculation for `PERCENT_OF_LOAN` (`PRD-22 B22-3`, `AC-4`):
 * e.g. `0.35%` of `£270,000` -> `"945.00"` with zero IEEE float rounding error.
 */
export function computePercentOfLoanAmount(
  loanAmount: string | number | { toString(): string },
  percent: string | number | { toString(): string },
): string {
  const loanCents = toCents(loanAmount);
  if (loanCents < ZERO) {
    throw new Error('Loan amount cannot be negative.');
  }
  const pctScaled = parsePercentScaled(percent); // percent * 10_000
  // Divide (loanCents * pctScaled) by 1_000_000 (100 for %, 10_000 for 4dp scale) with half-up rounding
  const numerator = loanCents * pctScaled;
  const quotient = (numerator + MILLION / TWO) / MILLION;
  return centsToString(quotient);
}

export function sumMoneyStrings(values: Array<string | number | { toString(): string }>): string {
  let total = ZERO;
  for (const val of values) {
    total += toCents(val);
  }
  return centsToString(total);
}

export function subtractMoneyStrings(
  left: string | number | { toString(): string },
  right: string | number | { toString(): string },
): string {
  return centsToString(toCents(left) - toCents(right));
}

export function defaultPayerForFeeKind(feeKind: FeeKind): FeePayer {
  return feeKind === 'BROKER_FEE' ? 'CLIENT' : 'LENDER';
}

export function resolveFeeMoneyAndStatus(params: {
  isUpdate: boolean;
  basis: FeeBasis;
  amountExpected?: string;
  percent?: string | null;
  loanAmount?: number | null;
  requestedStatus?: FeeStatus;
  existingStatus?: FeeStatus;
  amountReceived?: string;
  existingAmountReceived?: string;
  requestedReceivedAt?: string | null;
  existingReceivedAt?: string | null;
  nowIso?: string;
}):
  | {
      ok: true;
      amountExpected: string;
      percent: string | null;
      status: FeeStatus;
      amountReceived: string;
      receivedAt: string | null;
    }
  | { ok: false; message: string } {
  let resolvedExpected: string;
  let resolvedPercent: string | null = params.percent ?? null;

  if (params.basis === 'PERCENT_OF_LOAN') {
    if (!params.percent) {
      return { ok: false, message: 'Percentage is required for percent-of-loan fees.' };
    }
    if (typeof params.loanAmount !== 'number' || !Number.isFinite(params.loanAmount) || params.loanAmount <= 0) {
      return {
        ok: false,
        message: 'Case loanAmount must be set and positive before calculating a percentage-of-loan fee.',
      };
    }
    resolvedExpected = computePercentOfLoanAmount(params.loanAmount, params.percent);
    resolvedPercent = (Number(parsePercentScaled(params.percent)) / 10000).toFixed(4);
  } else {
    if (params.amountExpected === undefined) {
      return { ok: false, message: 'Expected amount is required for fixed fees.' };
    }
    resolvedExpected = centsToString(toCents(params.amountExpected));
    resolvedPercent = null;
  }

  const expectedCents = toCents(resolvedExpected);
  if (expectedCents < ZERO) {
    return { ok: false, message: 'Expected amount cannot be negative.' };
  }

  let nextStatus: FeeStatus = params.requestedStatus ?? params.existingStatus ?? 'NOT_RECEIVED';
  let nextReceivedStr =
    params.amountReceived !== undefined
      ? centsToString(toCents(params.amountReceived))
      : params.existingAmountReceived ?? '0.00';

  let receivedCents = toCents(nextReceivedStr);
  if (receivedCents < ZERO) {
    return { ok: false, message: 'Received amount cannot be negative.' };
  }

  const nowIso = params.nowIso ?? new Date().toISOString();

  // Auto-align status when amountReceived is updated without an explicit status override
  if (
    params.isUpdate &&
    params.amountReceived !== undefined &&
    params.requestedStatus === undefined &&
    nextStatus !== 'WRITTEN_OFF'
  ) {
    if (receivedCents === ZERO) nextStatus = 'NOT_RECEIVED';
    else if (receivedCents < expectedCents) nextStatus = 'PARTIALLY_RECEIVED';
    else nextStatus = 'RECEIVED';
  }

  // Enforce consistent status <-> amountReceived transitions
  if (nextStatus === 'RECEIVED') {
    if (params.amountReceived === undefined && (!params.isUpdate || params.requestedStatus === 'RECEIVED') && receivedCents === ZERO) {
      receivedCents = expectedCents;
      nextReceivedStr = resolvedExpected;
    }
    if (expectedCents > ZERO && receivedCents === ZERO) {
      return {
        ok: false,
        message: 'Marking a fee as RECEIVED requires a positive amountReceived.',
      };
    }
  } else if (nextStatus === 'PARTIALLY_RECEIVED') {
    if (receivedCents <= ZERO || (expectedCents > ZERO && receivedCents >= expectedCents)) {
      return {
        ok: false,
        message:
          'PARTIALLY_RECEIVED fees must have amountReceived greater than £0.00 and less than amountExpected.',
      };
    }
  } else if (nextStatus === 'NOT_RECEIVED' && receivedCents > ZERO) {
    return {
      ok: false,
      message: 'NOT_RECEIVED fees cannot have a non-zero amountReceived.',
    };
  }

  let nextReceivedAt =
    params.requestedReceivedAt !== undefined
      ? params.requestedReceivedAt
      : params.existingReceivedAt ?? null;

  if ((nextStatus === 'RECEIVED' || nextStatus === 'PARTIALLY_RECEIVED') && !nextReceivedAt) {
    nextReceivedAt = nowIso;
  } else if (nextStatus === 'NOT_RECEIVED' && params.requestedReceivedAt === undefined) {
    nextReceivedAt = null;
  }

  return {
    ok: true,
    amountExpected: resolvedExpected,
    percent: resolvedPercent,
    status: nextStatus,
    amountReceived: nextReceivedStr,
    receivedAt: nextReceivedAt,
  };
}

export interface FeeTotalsSummary {
  expectedTotal: string;
  receivedTotal: string;
  outstandingTotal: string;
  writtenOffTotal: string;
  feeCount: number;
}

export interface FeeSummaryCaseRow {
  caseId: string;
  clientName: string;
  stage: CaseStage;
  brokerFee: string;
  procFee: string;
  feesExpected: string;
  receivedAmount: string;
  status: 'RECEIVED' | 'PART_PAID' | 'NOT_RECEIVED' | 'OVERDUE';
}

export interface FeeSummaryBreakdown {
  expectedTotal: string;
  receivedTotal: string;
  outstandingTotal: string;
  writtenOffTotal: string;
  byKind: Record<FeeKind, { count: number; expected: string; received: string; outstanding: string }>;
  byStatus: Record<FeeStatus, { count: number; expected: string; received: string }>;
  byStage: Partial<Record<CaseStage, { count: number; expected: string; received: string; outstanding: string }>>;
  overdueCount: number;
  cases?: FeeSummaryCaseRow[];
}

export interface FeeSummaryRowInput {
  feeKind: FeeKind;
  status: FeeStatus;
  amountExpected: string | number | { toString(): string };
  amountReceived: string | number | { toString(): string };
  dueAt?: Date | string | null;
  caseStage?: CaseStage | null;
}

/**
 * Pure Decimal accumulator for per-case chips (`FR-3`) and pipeline summary (`FR-4`).
 * Invariant across active (non-written-off) fees:
 *   expectedTotal = receivedTotal + outstandingTotal (with overpayment clamped at 0 outstanding).
 */
export function computeCaseFeeTotals(
  rows: Array<{
    status: FeeStatus;
    amountExpected: string | number | { toString(): string };
    amountReceived: string | number | { toString(): string };
  }>,
): FeeTotalsSummary {
  let expected = ZERO;
  let received = ZERO;
  let outstanding = ZERO;
  let writtenOff = ZERO;

  for (const row of rows) {
    const exp = toCents(row.amountExpected);
    const rec = toCents(row.amountReceived);
    if (row.status === 'WRITTEN_OFF') {
      writtenOff += exp - rec > ZERO ? exp - rec : ZERO;
      continue;
    }
    expected += exp;
    received += rec;
    const rem = exp - rec;
    if (rem > ZERO) outstanding += rem;
  }

  return {
    expectedTotal: centsToString(expected),
    receivedTotal: centsToString(received),
    outstandingTotal: centsToString(outstanding),
    writtenOffTotal: centsToString(writtenOff),
    feeCount: rows.length,
  };
}

export function aggregatePipelineFeeSummary(
  rows: FeeSummaryRowInput[],
  nowMs: number = Date.now(),
): FeeSummaryBreakdown {
  const byKindAcc: Record<FeeKind, { count: number; exp: bigint; rec: bigint; out: bigint }> = {
    BROKER_FEE: { count: 0, exp: ZERO, rec: ZERO, out: ZERO },
    PROC_FEE: { count: 0, exp: ZERO, rec: ZERO, out: ZERO },
  };
  const byStatusAcc: Record<FeeStatus, { count: number; exp: bigint; rec: bigint }> = {
    NOT_RECEIVED: { count: 0, exp: ZERO, rec: ZERO },
    PARTIALLY_RECEIVED: { count: 0, exp: ZERO, rec: ZERO },
    RECEIVED: { count: 0, exp: ZERO, rec: ZERO },
    WRITTEN_OFF: { count: 0, exp: ZERO, rec: ZERO },
  };
  const byStageAcc: Partial<Record<CaseStage, { count: number; exp: bigint; rec: bigint; out: bigint }>> = {};

  let expectedTotal = ZERO;
  let receivedTotal = ZERO;
  let outstandingTotal = ZERO;
  let writtenOffTotal = ZERO;
  let overdueCount = 0;

  for (const row of rows) {
    const exp = toCents(row.amountExpected);
    const rec = toCents(row.amountReceived);
    const rem = exp - rec > ZERO ? exp - rec : ZERO;

    byStatusAcc[row.status].count += 1;
    byStatusAcc[row.status].exp += exp;
    byStatusAcc[row.status].rec += rec;

    if (row.status === 'WRITTEN_OFF') {
      writtenOffTotal += rem;
      continue;
    }

    expectedTotal += exp;
    receivedTotal += rec;
    outstandingTotal += rem;

    byKindAcc[row.feeKind].count += 1;
    byKindAcc[row.feeKind].exp += exp;
    byKindAcc[row.feeKind].rec += rec;
    byKindAcc[row.feeKind].out += rem;

    if (row.caseStage) {
      const stageBucket = byStageAcc[row.caseStage] ?? { count: 0, exp: ZERO, rec: ZERO, out: ZERO };
      stageBucket.count += 1;
      stageBucket.exp += exp;
      stageBucket.rec += rec;
      stageBucket.out += rem;
      byStageAcc[row.caseStage] = stageBucket;
    }

    if (
      (row.status === 'NOT_RECEIVED' || row.status === 'PARTIALLY_RECEIVED') &&
      row.dueAt
    ) {
      const dueMs =
        row.dueAt instanceof Date ? row.dueAt.getTime() : new Date(row.dueAt).getTime();
      if (Number.isFinite(dueMs) && dueMs < nowMs) {
        overdueCount += 1;
      }
    }
  }

  const byStage: FeeSummaryBreakdown['byStage'] = {};
  for (const [stage, vals] of Object.entries(byStageAcc) as Array<
    [CaseStage, { count: number; exp: bigint; rec: bigint; out: bigint }]
  >) {
    byStage[stage] = {
      count: vals.count,
      expected: centsToString(vals.exp),
      received: centsToString(vals.rec),
      outstanding: centsToString(vals.out),
    };
  }

  return {
    expectedTotal: centsToString(expectedTotal),
    receivedTotal: centsToString(receivedTotal),
    outstandingTotal: centsToString(outstandingTotal),
    writtenOffTotal: centsToString(writtenOffTotal),
    byKind: {
      BROKER_FEE: {
        count: byKindAcc.BROKER_FEE.count,
        expected: centsToString(byKindAcc.BROKER_FEE.exp),
        received: centsToString(byKindAcc.BROKER_FEE.rec),
        outstanding: centsToString(byKindAcc.BROKER_FEE.out),
      },
      PROC_FEE: {
        count: byKindAcc.PROC_FEE.count,
        expected: centsToString(byKindAcc.PROC_FEE.exp),
        received: centsToString(byKindAcc.PROC_FEE.rec),
        outstanding: centsToString(byKindAcc.PROC_FEE.out),
      },
    },
    byStatus: {
      NOT_RECEIVED: {
        count: byStatusAcc.NOT_RECEIVED.count,
        expected: centsToString(byStatusAcc.NOT_RECEIVED.exp),
        received: centsToString(byStatusAcc.NOT_RECEIVED.rec),
      },
      PARTIALLY_RECEIVED: {
        count: byStatusAcc.PARTIALLY_RECEIVED.count,
        expected: centsToString(byStatusAcc.PARTIALLY_RECEIVED.exp),
        received: centsToString(byStatusAcc.PARTIALLY_RECEIVED.rec),
      },
      RECEIVED: {
        count: byStatusAcc.RECEIVED.count,
        expected: centsToString(byStatusAcc.RECEIVED.exp),
        received: centsToString(byStatusAcc.RECEIVED.rec),
      },
      WRITTEN_OFF: {
        count: byStatusAcc.WRITTEN_OFF.count,
        expected: centsToString(byStatusAcc.WRITTEN_OFF.exp),
        received: centsToString(byStatusAcc.WRITTEN_OFF.rec),
      },
    },
    byStage,
    overdueCount,
  };
}
