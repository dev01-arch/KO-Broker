/**
 * Shared research-stage comparison rules — PRD-20 Phase 1 (BR-1, BR-5).
 *
 * Single source of truth for research completion & report preconditions.
 * Only one recommended product is mandatory; comparing 3+ products is advisory,
 * requiring a short `comparisonNote` justification when fewer than 3 are recorded.
 */

import { parseExistingProduct } from '@/lib/cases/product-transfer';

export const RESEARCH_RULES = {
  minComparisonProducts: 3,
  comparisonIsMandatory: false,
} as const;

/** PRD-20 Phase 2 FR-7: advisory comparison count by niche profile. */
export function advisoryComparisonTarget(profileTags?: string[] | null): number {
  if (profileTags?.includes('ADVERSE_CREDIT')) return 1;
  return RESEARCH_RULES.minComparisonProducts;
}

export interface ResearchEvaluationInput {
  caseType?: string | null;
  existingProduct?: unknown;
  productsConsidered?: Array<{ isSelected?: boolean | null }> | null;
  selectedProduct?: string | null;
  selectedLender?: string | null;
  comparisonNote?: string | null;
}

export interface ResearchEvaluationResult {
  blocking: string[];
  advisory: string[];
  hasSelectedProduct: boolean;
  productsCount: number;
  comparisonCount: number;
  comparisonShortfallReason: string | null;
}

/**
 * Returns the advisory warning message when fewer than the recommended comparison
 * products are recorded, or null when the recommended threshold is met.
 */
export function evaluateComparisonAdvisory(productsCount: number): string | null {
  if (productsCount >= RESEARCH_RULES.minComparisonProducts) {
    return null;
  }
  return (
    `Fewer than ${RESEARCH_RULES.minComparisonProducts} products recorded ` +
    `(${productsCount}/${RESEARCH_RULES.minComparisonProducts} compared — recording ${RESEARCH_RULES.minComparisonProducts}+ is recommended).`
  );
}

/**
 * Evaluates whether a case satisfies Research-stage and suitability-report
 * product comparison rules (`PRD-20` + `PRD-25 BR-3` for PRODUCT_TRANSFER).
 */
export function evaluateResearch(input: ResearchEvaluationInput): ResearchEvaluationResult {
  const products = input.productsConsidered ?? [];
  const productsCount = products.length;
  const hasSelectedProduct = Boolean(
    products.some((p) => Boolean(p.isSelected)) ||
      (input.selectedProduct?.trim() && input.selectedLender?.trim()),
  );
  const isProductTransfer = input.caseType === 'PRODUCT_TRANSFER';
  const rawNote = input.comparisonNote?.trim() || null;
  const comparisonShortfallReason =
    rawNote ??
    (isProductTransfer
      ? 'Same-lender product transfer (single-lender recommendation; 3-product comparison advisory).'
      : null);

  const blocking: string[] = [];
  if (isProductTransfer) {
    const existing = parseExistingProduct(input.existingProduct);
    if (!existing || !existing.rateEndsAt) {
      blocking.push('Existing product details (including rate end date) must be recorded for a product transfer.');
    }
  }

  if (!hasSelectedProduct) {
    blocking.push(
      isProductTransfer
        ? 'An offered product from the existing lender must be confirmed.'
        : 'A selected product must be confirmed.',
    );
  }

  // Comparison shortfall note is only required once a recommended product exists.
  // Without a recommendation, the blocking modal asks only for that (PRD-20 FR-2).
  const belowComparisonMin = productsCount < RESEARCH_RULES.minComparisonProducts;
  if (belowComparisonMin && !isProductTransfer && hasSelectedProduct) {
    if (RESEARCH_RULES.comparisonIsMandatory) {
      blocking.push(
        `At least ${RESEARCH_RULES.minComparisonProducts} products must be considered and recorded.`,
      );
    } else if (!comparisonShortfallReason) {
      blocking.push(
        `Fewer than ${RESEARCH_RULES.minComparisonProducts} products recorded. Add a short justification note explaining why before continuing.`,
      );
    }
  }

  const advisoryMsg = evaluateComparisonAdvisory(productsCount);
  const advisory = advisoryMsg ? [advisoryMsg] : [];

  return {
    blocking,
    advisory,
    hasSelectedProduct,
    productsCount,
    comparisonCount: productsCount,
    comparisonShortfallReason,
  };
}
