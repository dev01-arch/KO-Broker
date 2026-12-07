/** PRD-25 FE helpers — Product Transfer intake (demo/local storage; no BE schema dependency). */

const EXISTING_PRODUCT_PREFIX = 'ko-prd25-existing-product:';

export type ExistingProductDraft = {
  lender: string;
  productName?: string;
  rateType?: string;
  currentRate?: number | null;
  rateEndsAt?: string; // YYYY-MM-DD
  monthlyPayment?: number | null;
  outstandingBalance?: number | null;
  remainingTermYears?: number | null;
  erc?: string;
  ercEndsAt?: string;
  accountRef?: string;
  propertyLabel?: string;
};

export function readExistingProduct(caseId: string): ExistingProductDraft | null {
  if (typeof window === 'undefined' || !caseId) return null;
  try {
    const raw = window.sessionStorage.getItem(EXISTING_PRODUCT_PREFIX + caseId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExistingProductDraft;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeExistingProduct(caseId: string, draft: ExistingProductDraft) {
  if (typeof window === 'undefined' || !caseId) return;
  try {
    window.sessionStorage.setItem(EXISTING_PRODUCT_PREFIX + caseId, JSON.stringify(draft));
  } catch {
    // Private mode / quota — UI still holds the in-memory case object.
  }
}

export function maskAccountRef(ref?: string | null): string {
  const value = String(ref || '').trim();
  if (!value) return '—';
  if (value.length <= 4) return '•••• ' + value;
  return '•••• •••• ' + value.slice(-4);
}

/** Standard repayment monthly payment (annuity). */
export function monthlyRepayment(principal: number, annualRatePct: number, years: number): number {
  if (!principal || !years) return 0;
  const r = annualRatePct / 100 / 12;
  const n = years * 12;
  if (!r) return principal / n;
  return (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
}

export type RateDeltaSummary = {
  rateDeltaPct: number;
  oldMonthly: number;
  newMonthly: number;
  monthlyDelta: number;
  annualDelta: number;
  netOverDeal: number;
  isSaving: boolean;
};

export function computeRateDelta(args: {
  balance: number;
  currentRatePct: number;
  offeredRatePct: number;
  termYears: number;
  dealYears?: number;
  productFee?: number;
}): RateDeltaSummary {
  const dealYears = args.dealYears && args.dealYears > 0 ? args.dealYears : 2;
  const fee = args.productFee || 0;
  const oldMonthly = monthlyRepayment(args.balance, args.currentRatePct, args.termYears);
  const newMonthly = monthlyRepayment(args.balance, args.offeredRatePct, args.termYears);
  const monthlyDelta = newMonthly - oldMonthly;
  const annualDelta = monthlyDelta * 12;
  const netOverDeal = monthlyDelta * 12 * dealYears + fee;
  return {
    rateDeltaPct: args.offeredRatePct - args.currentRatePct,
    oldMonthly,
    newMonthly,
    monthlyDelta,
    annualDelta,
    netOverDeal,
    isSaving: monthlyDelta < 0,
  };
}

export function formatGbp(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 0,
  });
  if (amount < 0) return `Save ${formatted}`;
  if (amount > 0) return `+${formatted}`;
  return formatted;
}

export function formatRatePct(rate: number): string {
  return `${rate.toFixed(2)}%`;
}
