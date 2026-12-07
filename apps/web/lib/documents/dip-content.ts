import {
  dti,
  loanToIncome,
  ltv,
  maxBorrowing,
  monthlyPaymentRepayment,
} from '@/lib/calculators/formulas';

export const DEFAULT_DIP_VALIDITY_DAYS = 30;
export const DEFAULT_DIP_INCOME_MULTIPLE = 4.5;
export const DEFAULT_DIP_FALLBACK_RATE_PCT = 4.5;

export const KO_FIRM_DEFAULTS = {
  firmName: 'KO Financials Ltd',
  tradingAddress: '14 Gilbert Road, Belvedere, DA17 5DA',
  registeredAddress: '44 Ruskin Road, Belvedere, DA17 5BB',
  companyNumber: '12940312',
  frn: '939121',
  phone: '01322 219 190',
  mobile: '07723 034 738',
  website: 'https://www.korealms.com/',
  defaultAdviserEmail: 'olu.awonuga@korealm.com',
  statutoryWarning:
    'Your home or property may be repossessed if you do not keep up repayments on a mortgage or any other debt secured against it.',
} as const;

export const PLATFORM_DIP_DISCLAIMERS = [
  'Indicative Only — Not a Mortgage Offer or Lender Approval: This Decision in Principle is generated strictly from the income, expenditure, property value, and loan preferences recorded with KO Financials Ltd to date. It has not been submitted to, assessed by, or approved by any mortgage lender.',
  'Assumed Rate Basis: Monthly repayment figures use an illustrative rate assuming a standard capital-and-interest repayment schedule with no arrangement fees added to the loan unless stated otherwise.',
  'Subject to Full Underwriting & Verification: Any formal Agreement in Principle or Mortgage Offer from a lender remains subject to full lender criteria, credit checks, property valuation, verification of income and bank statements, and independent lender underwriting.',
  'Validity: Figures are indicative as at the issue date and valid for reference until the expiry date shown, unless your financial circumstances or market rates change earlier.',
] as const;

export interface PlatformDipCaseSource {
  id: string;
  referenceNumber: string;
  propertyValue: number | null;
  loanAmount: number | null;
  termYears: number | null;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    annualIncome: number | null;
  };
  adviser?: {
    firstName: string | null;
    lastName: string | null;
    email?: string | null;
  } | null;
  organisation?: {
    name: string;
  } | null;
  factFind?: {
    personalDetails: unknown;
    incomeDetails: unknown;
    expenditureDetails: unknown;
    propertyDetails: unknown;
  } | null;
}

export interface PlatformDipInputs {
  caseId: string;
  referenceNumber: string;
  firmName: string;
  adviserName: string;
  adviserEmail: string;
  adviserPhone: string;
  applicantNames: string[];
  isJoint: boolean;
  propertyValue: number | null;
  loanAmount: number | null;
  termYears: number | null;
  primaryIncome: number | null;
  secondaryIncome: number | null;
  monthlyCommitments: number;
  assumedRatePct: number;
  rateSourceLabel: string;
  rateAsOfDate: string;
  incomeMultiple: number;
  validityDays: number;
  issuedAtIso: string;
}

export interface PlatformDipSnapshot {
  kind: 'PLATFORM_DIP';
  version: 1;
  referenceNumber: string;
  firmName: string;
  applicantNames: string[];
  isJoint: boolean;
  issuedDate: string;
  expiresDate: string;
  validityDays: number;
  inputs: {
    propertyValue: number;
    loanAmount: number;
    termYears: number;
    primaryIncome: number;
    secondaryIncome: number;
    combinedIncome: number;
    monthlyCommitments: number;
    incomeMultiple: number;
    assumedRatePct: number;
    rateSourceLabel: string;
    rateAsOfDate: string;
  };
  outputs: {
    ltvPct: number;
    loanToIncomeRatio: number;
    dtiPct: number;
    dtiBand: 'healthy' | 'moderate' | 'watch';
    indicativeMaxBorrowing: number;
    indicativeMonthlyPayment: number;
  };
  adviser: {
    name: string;
    email: string;
    phone: string;
  };
  disclaimers: readonly string[];
}

export type ComputePlatformDipResult =
  | {
      ok: true;
      documentName: string;
      title: string;
      subtitle: string;
      snapshot: PlatformDipSnapshot;
    }
  | {
      ok: false;
      code: 'INCOMPLETE';
      missingFields: string[];
      message: string;
    };

export function buildPlatformDipDocumentName(referenceNumber: string): string {
  return `Decision in Principle (platform assessment) - ${referenceNumber}.pdf`;
}

/**
 * Matches platform-generated DIP PDFs so compliance checklists keep them strictly separate
 * from lender-issued Agreements in Principle (PRD-23 §2 / B23-4).
 */
export function isPlatformDipDocumentName(name: string, storageUrl?: string | null): boolean {
  const normalized = name.trim().toLowerCase();
  const normalizedUrl = (storageUrl ?? '').trim().toLowerCase();
  if (normalized.includes('platform assessment')) return true;
  if (normalized.includes('platform dip')) return true;
  if (normalizedUrl.includes('/platform-dip/')) return true;
  return false;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[£,\s%]/g, '');
    if (cleaned && Number.isFinite(Number(cleaned))) return Number(cleaned);
  }
  return null;
}

function sumArrayMonthly(list: unknown): number {
  if (!Array.isArray(list)) return 0;
  let total = 0;
  for (const item of list) {
    const rec = asRecord(item);
    if (!rec) continue;
    const val = num(
      rec.monthlyPayment ?? rec.monthlyAmount ?? rec.minimumPayment ?? rec.amount ?? rec.cost,
    );
    if (val !== null && val > 0) total += val;
  }
  return total;
}

function extractCommitments(expenditureDetails: unknown): number {
  const exp = asRecord(expenditureDetails);
  if (!exp) return 0;
  const direct = num(
    exp.totalMonthlyCommitments ?? exp.monthlyCommitments ?? exp.totalCommitments,
  );
  if (direct !== null && direct >= 0) return direct;

  return (
    sumArrayMonthly(exp.creditCards) +
    sumArrayMonthly(exp.loans) +
    sumArrayMonthly(exp.insurancePolicies)
  );
}

/**
 * Maps a Case + FactFind + optional BoE rate context into deterministic DIP inputs.
 */
export function extractDipInputsFromCase(
  caseRecord: PlatformDipCaseSource,
  options?: {
    assumedRatePct?: number | null;
    boeBenchmark?: { value: number; label: string; asAt: string } | null;
    incomeMultiple?: number;
    validityDays?: number;
    now?: Date;
  },
): PlatformDipInputs {
  const personal = asRecord(caseRecord.factFind?.personalDetails);
  const income = asRecord(caseRecord.factFind?.incomeDetails);
  const property = asRecord(caseRecord.factFind?.propertyDetails);

  const client1Personal = asRecord(personal?.client1);
  const client2Personal = asRecord(personal?.client2);
  const client1Income = asRecord(income?.client1);
  const client2Income = asRecord(income?.client2);

  const primaryFirst =
    (typeof client1Personal?.firstName === 'string' && client1Personal.firstName.trim()) ||
    (typeof personal?.firstName === 'string' && personal.firstName.trim()) ||
    caseRecord.client.firstName;
  const primaryLast =
    (typeof client1Personal?.lastName === 'string' && client1Personal.lastName.trim()) ||
    (typeof personal?.lastName === 'string' && personal.lastName.trim()) ||
    caseRecord.client.lastName;
  const applicant1 = `${primaryFirst} ${primaryLast}`.trim() || 'Primary Applicant';

  const secondFirst =
    typeof client2Personal?.firstName === 'string' ? client2Personal.firstName.trim() : '';
  const secondLast =
    typeof client2Personal?.lastName === 'string' ? client2Personal.lastName.trim() : '';
  const applicant2 = `${secondFirst} ${secondLast}`.trim();
  const hasJoint = Boolean(personal?.hasJointApplicant) || applicant2.length > 0;

  const primaryIncome =
    num(client1Income?.grossSalary) ??
    num(client1Income?.annualIncome) ??
    num(income?.grossSalary) ??
    num(income?.annualIncome) ??
    caseRecord.client.annualIncome ??
    null;

  const secondaryIncome = hasJoint
    ? num(client2Income?.grossSalary) ??
      num(client2Income?.annualIncome) ??
      num(income?.client2AnnualIncome) ??
      null
    : null;

  const propertyValue =
    caseRecord.propertyValue ?? num(property?.propertyValue) ?? num(property?.value) ?? null;
  const loanAmount =
    caseRecord.loanAmount ??
    num(property?.mortgageRequired) ??
    num(property?.loanAmount) ??
    null;
  const termYears = caseRecord.termYears ?? num(property?.termRequired) ?? null;

  const now = options?.now ?? new Date();
  const issuedAtIso = now.toISOString();

  let assumedRatePct = DEFAULT_DIP_FALLBACK_RATE_PCT;
  let rateSourceLabel = 'Platform illustrative default rate';
  let rateAsOfDate = issuedAtIso.slice(0, 10);

  if (
    options?.assumedRatePct !== undefined &&
    options.assumedRatePct !== null &&
    Number.isFinite(options.assumedRatePct) &&
    options.assumedRatePct >= 0
  ) {
    assumedRatePct = Number(options.assumedRatePct.toFixed(2));
    rateSourceLabel = 'Adviser assumed rate';
  } else if (options?.boeBenchmark && Number.isFinite(options.boeBenchmark.value)) {
    assumedRatePct = Number(options.boeBenchmark.value.toFixed(2));
    rateSourceLabel = options.boeBenchmark.label;
    rateAsOfDate = options.boeBenchmark.asAt.slice(0, 10);
  }

  const adviserName =
    [caseRecord.adviser?.firstName, caseRecord.adviser?.lastName]
      .filter((v): v is string => Boolean(v && v.trim()))
      .join(' ') || 'Assigned Adviser';

  const firmName = caseRecord.organisation?.name?.trim() || KO_FIRM_DEFAULTS.firmName;
  const validityDays =
    options?.validityDays && Number.isInteger(options.validityDays) && options.validityDays > 0
      ? options.validityDays
      : DEFAULT_DIP_VALIDITY_DAYS;
  const incomeMultiple =
    options?.incomeMultiple && Number.isFinite(options.incomeMultiple) && options.incomeMultiple > 0
      ? options.incomeMultiple
      : DEFAULT_DIP_INCOME_MULTIPLE;

  return {
    caseId: caseRecord.id,
    referenceNumber: caseRecord.referenceNumber,
    firmName,
    adviserName,
    adviserEmail: caseRecord.adviser?.email?.trim() || KO_FIRM_DEFAULTS.defaultAdviserEmail,
    adviserPhone: KO_FIRM_DEFAULTS.phone,
    applicantNames: applicant2 ? [applicant1, applicant2] : [applicant1],
    isJoint: hasJoint,
    propertyValue,
    loanAmount,
    termYears,
    primaryIncome,
    secondaryIncome,
    monthlyCommitments: extractCommitments(caseRecord.factFind?.expenditureDetails),
    assumedRatePct,
    rateSourceLabel,
    rateAsOfDate,
    incomeMultiple,
    validityDays,
    issuedAtIso,
  };
}

/**
 * Pure deterministic assessment calculator + precondition gate (PRD-23 BR-2, BR-3).
 */
export function computePlatformDipAssessment(
  inputs: PlatformDipInputs,
): ComputePlatformDipResult {
  const primaryIncome = inputs.primaryIncome ?? 0;
  const secondaryIncome = inputs.secondaryIncome ?? 0;
  const combinedIncome = primaryIncome + secondaryIncome;

  const missingFields: string[] = [];
  if (!(combinedIncome > 0)) missingFields.push('income');
  if (!(inputs.loanAmount && inputs.loanAmount > 0)) missingFields.push('loanAmount');
  if (!(inputs.propertyValue && inputs.propertyValue > 0)) missingFields.push('propertyValue');
  if (!(inputs.termYears && inputs.termYears > 0)) missingFields.push('termYears');

  if (missingFields.length > 0) {
    return {
      ok: false,
      code: 'INCOMPLETE',
      missingFields,
      message: `Complete the required case/fact-find fields before generating a Platform DIP: ${missingFields.join(', ')}.`,
    };
  }

  const loanAmount = inputs.loanAmount!;
  const propertyValue = inputs.propertyValue!;
  const termYears = inputs.termYears!;

  const ltvPct = Number(ltv(loanAmount, propertyValue).toFixed(2));
  const loanToIncomeRatio = Number(loanToIncome(loanAmount, combinedIncome).toFixed(2));
  const dtiResult = dti(inputs.monthlyCommitments, combinedIncome);
  const indicativeMaxBorrowing = Number(
    maxBorrowing(primaryIncome, secondaryIncome, inputs.incomeMultiple).toFixed(2),
  );
  const indicativeMonthlyPayment = Number(
    monthlyPaymentRepayment(loanAmount, inputs.assumedRatePct, termYears).toFixed(2),
  );

  const issuedMs = new Date(inputs.issuedAtIso).getTime();
  const validMs = issuedMs + inputs.validityDays * 24 * 60 * 60 * 1000;
  const issuedDate = inputs.issuedAtIso.slice(0, 10);
  const expiresDate = new Date(validMs).toISOString().slice(0, 10);

  return {
    ok: true,
    documentName: buildPlatformDipDocumentName(inputs.referenceNumber),
    title: 'Decision in Principle — Indicative Platform Assessment',
    subtitle: `${inputs.firmName} · ${inputs.referenceNumber} · Platform DIP (Not a Lender AIP)`,
    snapshot: {
      kind: 'PLATFORM_DIP',
      version: 1,
      referenceNumber: inputs.referenceNumber,
      firmName: inputs.firmName,
      applicantNames: inputs.applicantNames,
      isJoint: inputs.isJoint,
      issuedDate,
      expiresDate,
      validityDays: inputs.validityDays,
      inputs: {
        propertyValue,
        loanAmount,
        termYears,
        primaryIncome,
        secondaryIncome,
        combinedIncome,
        monthlyCommitments: Number(inputs.monthlyCommitments.toFixed(2)),
        incomeMultiple: inputs.incomeMultiple,
        assumedRatePct: inputs.assumedRatePct,
        rateSourceLabel: inputs.rateSourceLabel,
        rateAsOfDate: inputs.rateAsOfDate,
      },
      outputs: {
        ltvPct,
        loanToIncomeRatio,
        dtiPct: Number(dtiResult.dtiPct.toFixed(2)),
        dtiBand: dtiResult.band,
        indicativeMaxBorrowing,
        indicativeMonthlyPayment,
      },
      adviser: {
        name: inputs.adviserName,
        email: inputs.adviserEmail,
        phone: inputs.adviserPhone,
      },
      disclaimers: PLATFORM_DIP_DISCLAIMERS,
    },
  };
}
