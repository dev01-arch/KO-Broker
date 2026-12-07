/**
 * Shared utility functions — PRD-02
 *
 * Pure utility functions used across the app.
 * No side effects, no API calls, no framework dependencies.
 */

/**
 * Generate a reference number in the format KOC-YYYY-NNNN or KOF-YYYY-NNNN.
 */
export function generateReference(prefix: 'KOC' | 'KOF', sequenceNumber: number): string {
  const year = new Date().getFullYear();
  const padded = String(sequenceNumber).padStart(4, '0');
  return `${prefix}-${year}-${padded}`;
}

/**
 * Calculate LTV (Loan to Value) percentage.
 */
export function calculateLTV(loanAmount: number, propertyValue: number): number {
  if (propertyValue <= 0) return 0;
  return Math.round((loanAmount / propertyValue) * 100);
}

/**
 * Format currency (GBP).
 */
export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Format a date for display as dd-mm-yyyy (e.g. 12-11-2026).
 * Date-only strings (YYYY-MM-DD) are formatted in UTC to avoid timezone day-shift.
 */
export function formatDate(date: Date | string): string {
  if (typeof date === 'string') {
    const ymd = date.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      const [y, m, d] = ymd.split('-');
      return `${d}-${m}-${y}`;
    }
  }
  const value = typeof date === 'string' ? new Date(date) : date;
  const day = String(value.getDate()).padStart(2, '0');
  const month = String(value.getMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${value.getFullYear()}`;
}

/**
 * Slugify a string for URL-safe usage.
 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Compliance advance API targets (backend POST /api/compliance/advance). */
export type ComplianceAdvanceTarget =
  | 'FACT_FIND'
  | 'RESEARCH'
  | 'ESIS'
  | 'SUITABILITY_REPORT'
  | 'COMPLETION';

const CASE_STAGE_TO_COMPLIANCE_TARGET: Record<string, ComplianceAdvanceTarget | undefined> = {
  FACT_FIND: 'FACT_FIND',
  RESEARCH: 'RESEARCH',
  DIP: 'ESIS',
  OFFER: 'SUITABILITY_REPORT',
  COMPLETION: 'COMPLETION',
};

/** Map dashboard CaseStage advance button → backend compliance targetStage. */
export function caseStageToComplianceAdvanceTarget(caseStage: string): ComplianceAdvanceTarget {
  const mapped = CASE_STAGE_TO_COMPLIANCE_TARGET[caseStage];
  if (!mapped) {
    throw new Error(`Case stage '${caseStage}' cannot be used as a compliance advance target`);
  }
  return mapped;
}
