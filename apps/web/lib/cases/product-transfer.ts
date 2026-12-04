import type { CaseType, ExistingProductInput, ReportTemplate } from '@ko/types';
import { ExistingProductSchema } from '@ko/types';

export const CASE_TYPE_TO_REPORT_TEMPLATE: Record<CaseType, ReportTemplate> = {
  PURCHASE: 'FTB',
  REMORTGAGE: 'REMORTGAGE',
  BTL: 'BTL',
  FURTHER_ADVANCE: 'REMORTGAGE',
  PRODUCT_TRANSFER: 'PRODUCT_TRANSFER',
};

/**
 * Resolves the ReportTemplate for a case (`PRD-25 BR-4`).
 * PRODUCT_TRANSFER cases automatically select `ReportTemplate.PRODUCT_TRANSFER`
 * unless explicitly generating the `VULNERABLE_OVERLAY` template.
 */
export function resolveReportTemplateForCase(
  caseType: CaseType,
  requested?: ReportTemplate | null,
): ReportTemplate {
  if (caseType === 'PRODUCT_TRANSFER') {
    return requested === 'VULNERABLE_OVERLAY' ? 'VULNERABLE_OVERLAY' : 'PRODUCT_TRANSFER';
  }
  return requested ?? CASE_TYPE_TO_REPORT_TEMPLATE[caseType] ?? 'FTB';
}

export function parseExistingProduct(raw: unknown): ExistingProductInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = ExistingProductSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Mask an account reference for safe UI/prompt display (keeps last 4 characters). */
export function maskAccountReference(ref?: string | null): string | undefined {
  const trimmed = ref?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
  return `${'*'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

function normalizeLenderName(value?: string | null): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Validates that an offered product on a `PRODUCT_TRANSFER` case is with the
 * client's existing lender (`PRD-25 BR-2`).
 */
export function assertProductTransferLenderMatch(
  existingProductRaw: unknown,
  offered: {
    lenderId?: string | null;
    lenderName?: string | null;
  },
): { ok: true } | { ok: false; message: string } {
  const existing = parseExistingProduct(existingProductRaw);
  if (!existing) return { ok: true };

  if (existing.lenderId && offered.lenderId && existing.lenderId === offered.lenderId) {
    // Same FK lender row; when using "Other", ensure display names still align if both set.
    const existingNorm = normalizeLenderName(existing.lenderName);
    const offeredNorm = normalizeLenderName(offered.lenderName);
    if (!existingNorm || !offeredNorm || existingNorm === offeredNorm) {
      return { ok: true };
    }
    return {
      ok: false,
      message: `Product transfers must stay with the existing lender (${existing.lenderName}).`,
    };
  }

  const existingNorm = normalizeLenderName(existing.lenderName);
  const offeredNorm = normalizeLenderName(offered.lenderName);
  if (!existingNorm || !offeredNorm) return { ok: true };

  if (existingNorm !== offeredNorm) {
    return {
      ok: false,
      message: `Product transfers must stay with the existing lender (${existing.lenderName}), not '${offered.lenderName}'.`,
    };
  }

  return { ok: true };
}

/** Standard capital & interest monthly mortgage payment formula. */
export function estimateMonthlyPayment(
  principal: number,
  annualRatePct: number,
  termMonths: number,
): number | null {
  if (!Number.isFinite(principal) || !Number.isFinite(annualRatePct) || !Number.isFinite(termMonths)) {
    return null;
  }
  if (principal <= 0 || termMonths <= 0 || annualRatePct < 0) return null;

  const monthlyRate = annualRatePct / 100 / 12;
  if (monthlyRate === 0) {
    return Number((principal / termMonths).toFixed(2));
  }
  const factor = Math.pow(1 + monthlyRate, -termMonths);
  const payment = (principal * monthlyRate) / (1 - factor);
  return Number.isFinite(payment) ? Number(payment.toFixed(2)) : null;
}

export interface ProductTransferDeltas {
  currentRate: number | null;
  offeredRate: number | null;
  /** `offeredRate - currentRate` in percentage points (negative = rate drop). */
  rateDeltaPct: number | null;
  currentMonthlyPayment: number | null;
  offeredMonthlyPayment: number | null;
  /** `currentMonthlyPayment - offeredMonthlyPayment` in GBP/month (positive = saving). */
  monthlySaving: number | null;
  annualSaving: number | null;
  calculationMethod: 'explicit_monthly' | 'amortised_estimate' | 'rate_only' | 'insufficient_data';
}

/**
 * Computes rate delta & estimated monthly saving between the existing deal and an
 * offered Product Transfer product (`PRD-25 B25-5`).
 */
export function calculateProductTransferDeltas(
  existingProductRaw: unknown,
  offered: {
    rate?: number | null;
    monthlyPayment?: number | null;
  } | null | undefined,
  fallback?: {
    loanAmount?: number | null;
    termYears?: number | null;
  },
): ProductTransferDeltas {
  const existing = parseExistingProduct(existingProductRaw);
  const currentRate =
    typeof existing?.currentRate === 'number' && Number.isFinite(existing.currentRate)
      ? existing.currentRate
      : null;
  const offeredRate =
    typeof offered?.rate === 'number' && Number.isFinite(offered.rate)
      ? offered.rate
      : null;

  const rateDeltaPct =
    currentRate !== null && offeredRate !== null
      ? Number((offeredRate - currentRate).toFixed(4))
      : null;

  const balance =
    existing?.outstandingBalance ??
    (typeof fallback?.loanAmount === 'number' && fallback.loanAmount > 0
      ? fallback.loanAmount
      : undefined);

  const termMonths =
    existing?.remainingTermMonths ??
    (typeof fallback?.termYears === 'number' && fallback.termYears > 0
      ? fallback.termYears * 12
      : undefined);

  const explicitCurrent =
    typeof existing?.monthlyPayment === 'number' && Number.isFinite(existing.monthlyPayment)
      ? Number(existing.monthlyPayment.toFixed(2))
      : null;

  const explicitOffered =
    typeof offered?.monthlyPayment === 'number' && Number.isFinite(offered.monthlyPayment)
      ? Number(offered.monthlyPayment.toFixed(2))
      : null;

  const estimatedCurrent =
    explicitCurrent === null && balance !== undefined && termMonths !== undefined && currentRate !== null
      ? estimateMonthlyPayment(balance, currentRate, termMonths)
      : null;

  const estimatedOffered =
    explicitOffered === null && balance !== undefined && termMonths !== undefined && offeredRate !== null
      ? estimateMonthlyPayment(balance, offeredRate, termMonths)
      : null;

  const currentMonthlyPayment = explicitCurrent ?? estimatedCurrent;
  const offeredMonthlyPayment = explicitOffered ?? estimatedOffered;

  const monthlySaving =
    currentMonthlyPayment !== null && offeredMonthlyPayment !== null
      ? Number((currentMonthlyPayment - offeredMonthlyPayment).toFixed(2))
      : null;

  const annualSaving =
    monthlySaving !== null ? Number((monthlySaving * 12).toFixed(2)) : null;

  const calculationMethod: ProductTransferDeltas['calculationMethod'] =
    explicitCurrent !== null && explicitOffered !== null
      ? 'explicit_monthly'
      : monthlySaving !== null
        ? 'amortised_estimate'
        : rateDeltaPct !== null
          ? 'rate_only'
          : 'insufficient_data';

  return {
    currentRate,
    offeredRate,
    rateDeltaPct,
    currentMonthlyPayment,
    offeredMonthlyPayment,
    monthlySaving,
    annualSaving,
    calculationMethod,
  };
}
