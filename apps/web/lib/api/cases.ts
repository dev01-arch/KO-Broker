import type { CaseStage, CaseType, ClientType } from '@ko/types';
import { calculateProductTransferDeltas } from '@/lib/cases/product-transfer';

type CaseClient = {
  id: string;
  clientType?: ClientType;
  companyName?: string | null;
  firstName: string;
  lastName: string;
  email: string;
};

type CaseAdviser = {
  id: string;
  firstName: string | null;
  lastName: string | null;
};

function toIso(value?: Date | string | null) {
  if (!value) return undefined;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  return String(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** One case can hold two applicants. This reads that choice off the fact-find. */
export function readCaseApplicants(personalDetails: unknown): {
  applicantMode: 'single' | 'joint';
  jointApplicantName?: string;
} {
  const personal = asRecord(personalDetails);
  const form = asRecord(personal.portalFactFindForm);
  const client2 = asRecord(form.client2Personal ?? personal.client2);
  const joint = personal.hasJointApplicant === true || form.hasJointApplicant === true;
  const jointApplicantName = [client2.firstName, client2.lastName]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ');
  return {
    applicantMode: joint ? 'joint' : 'single',
    ...(joint && jointApplicantName ? { jointApplicantName } : {}),
  };
}

export function serializeCaseSummary(caseRecord: {
  id: string;
  referenceNumber: string;
  clientId: string;
  type: CaseType;
  stage: CaseStage;
  propertyValue?: number | null;
  loanAmount?: number | null;
  ltv?: number | null;
  termYears?: number | null;
  selectedLender?: string | null;
  selectedProduct?: string | null;
  comparisonNote?: string | null;
  aipAt?: Date | string | null;
  submittedAt?: Date | string | null;
  offerIssuedAt?: Date | string | null;
  offerExpiresAt?: Date | string | null;
  initialRateEndsAt?: Date | string | null;
  updatedAt: Date;
  client: CaseClient;
  adviser?: CaseAdviser | null;
  factFind?: { personalDetails?: unknown } | null;
  _count: { messages: number; documents: number };
}) {
  const applicants = readCaseApplicants(caseRecord.factFind?.personalDetails);
  return {
    id: caseRecord.id,
    referenceNumber: caseRecord.referenceNumber,
    clientId: caseRecord.clientId,
    client: caseRecord.client,
    type: caseRecord.type,
    stage: caseRecord.stage,
    propertyValue: caseRecord.propertyValue ?? undefined,
    loanAmount: caseRecord.loanAmount ?? undefined,
    ltv: caseRecord.ltv ?? undefined,
    termYears: caseRecord.termYears ?? undefined,
    selectedLender: caseRecord.selectedLender ?? undefined,
    selectedProduct: caseRecord.selectedProduct ?? undefined,
    comparisonNote: caseRecord.comparisonNote ?? undefined,
    aipAt: toIso(caseRecord.aipAt),
    submittedAt: toIso(caseRecord.submittedAt),
    offerIssuedAt: toIso(caseRecord.offerIssuedAt),
    offerExpiresAt: toIso(caseRecord.offerExpiresAt),
    initialRateEndsAt: toIso(caseRecord.initialRateEndsAt),
    adviser: caseRecord.adviser
      ? {
          id: caseRecord.adviser.id,
          firstName: caseRecord.adviser.firstName,
          lastName: caseRecord.adviser.lastName,
        }
      : null,
    updatedAt: caseRecord.updatedAt.toISOString(),
    applicantMode: applicants.applicantMode,
    jointApplicantName: applicants.jointApplicantName,
    _count: caseRecord._count,
  };
}

export function serializeCaseDetail(caseRecord: {
  id: string;
  referenceNumber: string;
  clientId: string;
  type: CaseType;
  stage: CaseStage;
  propertyValue?: number | null;
  loanAmount?: number | null;
  ltv?: number | null;
  termYears?: number | null;
  selectedLender?: string | null;
  selectedProduct?: string | null;
  selectedRate?: number | null;
  selectedFee?: number | null;
  adviserNotes?: string | null;
  comparisonNote?: string | null;
  existingProduct?: unknown;
  assignedAdviserId?: string | null;
  createdAt: Date;
  updatedAt: Date;
  propertyId?: string | null;
  lenderId?: string | null;
  lenderOtherName?: string | null;
  aipAt?: Date | string | null;
  submittedAt?: Date | string | null;
  offerIssuedAt?: Date | string | null;
  offerExpiresAt?: Date | string | null;
  exchangeAt?: Date | string | null;
  completionAt?: Date | string | null;
  rateType?: string | null;
  monthlyPayment?: number | null;
  initialRateEndsAt?: Date | string | null;
  chargeType?: string | null;
  isOffset?: boolean | null;
  recommendationStaleAt?: Date | string | null;
  recommendationStaleReason?: string | null;
  property?: {
    id: string;
    postcode: string;
    address?: unknown;
    type?: string;
    currentValue?: number | null;
  } | null;
  client: CaseClient & {
    referenceNumber: string;
    phone?: string | null;
    employmentStatus: string;
    clientType?: ClientType;
    companyName?: string | null;
    annualIncome?: number | null;
    title?: string | null;
    dateOfBirth?: Date | string | null;
    niNumber?: string | null;
    address?: unknown;
    properties?: Array<{
      id: string;
      postcode: string;
      address?: unknown;
      currentValue?: number | null;
    }>;
  };
  adviser?: CaseAdviser | null;
  factFind?: {
    id: string;
    personalDetails?: unknown;
    employmentDetails?: unknown;
    incomeDetails?: unknown;
    expenditureDetails?: unknown;
    propertyDetails?: unknown;
    existingMortgages?: unknown;
    clientPreferences?: unknown;
    completedAt?: Date | null;
    updatedAt: Date;
  } | null;
  productsConsidered?: Array<{
    id: string;
    caseId: string;
    lenderName: string;
    productName: string;
    rate?: number | null;
    fee?: number | null;
    isSelected: boolean;
    reasonNotSelected?: string | null;
    createdAt: Date;
    lenderId?: string | null;
    lenderOtherName?: string | null;
    productType?: string | null;
    initialTermMonths?: number | null;
    ercSummary?: string | null;
  }>;
  // PRD-16 W2: append-only notes thread
  notes?: Array<{
    id: string;
    caseId: string;
    orgId: string;
    body: string;
    tag: string | null;
    source: string;
    authorUserId: string | null;
    createdAt: Date;
    author?: { id: string; firstName: string | null; lastName: string | null } | null;
  }>;
  // PRD-16 W5: outstanding info requests
  infoRequests?: Array<{
    id: string;
    clientId: string;
    checklistItemId: string | null;
    documentType: string | null;
    messageId: string | null;
    status: string;
    fulfilledDocumentId: string | null;
    createdAt: Date;
    fulfilledAt: Date | null;
  }>;
  _count: { messages: number; documents: number };
}) {
  return {
    ...serializeCaseSummary({
      ...caseRecord,
      client: {
        id: caseRecord.client.id,
        clientType: caseRecord.client.clientType,
        companyName: caseRecord.client.companyName ?? undefined,
        firstName: caseRecord.client.firstName,
        lastName: caseRecord.client.lastName,
        email: caseRecord.client.email,
      },
      _count: {
        messages: caseRecord._count.messages,
        documents: caseRecord._count.documents,
      },
    }),
    selectedRate: caseRecord.selectedRate ?? undefined,
    selectedFee: caseRecord.selectedFee ?? undefined,
    adviserNotes: caseRecord.adviserNotes ?? undefined,
    comparisonNote: caseRecord.comparisonNote ?? undefined,
    existingProduct: caseRecord.existingProduct ?? undefined,
    ...(caseRecord.type === 'PRODUCT_TRANSFER' && caseRecord.existingProduct
      ? {
          productTransferDeltas: calculateProductTransferDeltas(
            caseRecord.existingProduct,
            {
              rate:
                caseRecord.productsConsidered?.find((p) => p.isSelected)?.rate ??
                caseRecord.selectedRate ??
                null,
              monthlyPayment: caseRecord.monthlyPayment ?? null,
            },
            {
              loanAmount: caseRecord.loanAmount ?? null,
              termYears: caseRecord.termYears ?? null,
            },
          ),
        }
      : {}),
    assignedAdviserId: caseRecord.assignedAdviserId ?? undefined,
    createdAt: caseRecord.createdAt.toISOString(),
    propertyId: caseRecord.propertyId ?? undefined,
    lenderId: caseRecord.lenderId ?? undefined,
    lenderOtherName: caseRecord.lenderOtherName ?? undefined,
    aipAt: toIso(caseRecord.aipAt),
    submittedAt: toIso(caseRecord.submittedAt),
    offerIssuedAt: toIso(caseRecord.offerIssuedAt),
    offerExpiresAt: toIso(caseRecord.offerExpiresAt),
    exchangeAt: toIso(caseRecord.exchangeAt),
    completionAt: toIso(caseRecord.completionAt),
    rateType: caseRecord.rateType ?? undefined,
    monthlyPayment: caseRecord.monthlyPayment ?? undefined,
    initialRateEndsAt: toIso(caseRecord.initialRateEndsAt),
    chargeType: caseRecord.chargeType ?? undefined,
    isOffset: caseRecord.isOffset ?? undefined,
    recommendationStaleAt: toIso(caseRecord.recommendationStaleAt),
    recommendationStaleReason: caseRecord.recommendationStaleReason ?? undefined,
    property: caseRecord.property
      ? {
          id: caseRecord.property.id,
          postcode: caseRecord.property.postcode,
          address: caseRecord.property.address ?? undefined,
          type: caseRecord.property.type ?? undefined,
          currentValue: caseRecord.property.currentValue ?? undefined,
        }
      : undefined,
    client: {
      id: caseRecord.client.id,
      referenceNumber: caseRecord.client.referenceNumber,
      clientType: caseRecord.client.clientType,
      companyName: caseRecord.client.companyName ?? undefined,
      firstName: caseRecord.client.firstName,
      lastName: caseRecord.client.lastName,
      email: caseRecord.client.email,
      phone: caseRecord.client.phone ?? undefined,
      employmentStatus: caseRecord.client.employmentStatus,
      annualIncome: caseRecord.client.annualIncome ?? undefined,
      title: caseRecord.client.title ?? undefined,
      dateOfBirth: toIso(caseRecord.client.dateOfBirth),
      niNumber: caseRecord.client.niNumber ?? undefined,
      address: caseRecord.client.address ?? undefined,
      properties: (caseRecord.client.properties ?? []).map((home) => ({
        id: home.id,
        postcode: home.postcode,
        address: home.address ?? undefined,
        currentValue: home.currentValue ?? undefined,
      })),
    },
    factFind: caseRecord.factFind
      ? {
          id: caseRecord.factFind.id,
          personalDetails: caseRecord.factFind.personalDetails ?? undefined,
          employmentDetails: caseRecord.factFind.employmentDetails ?? undefined,
          incomeDetails: caseRecord.factFind.incomeDetails ?? undefined,
          expenditureDetails: caseRecord.factFind.expenditureDetails ?? undefined,
          propertyDetails: caseRecord.factFind.propertyDetails ?? undefined,
          existingMortgages: caseRecord.factFind.existingMortgages ?? undefined,
          clientPreferences: caseRecord.factFind.clientPreferences ?? undefined,
          completedAt: caseRecord.factFind.completedAt?.toISOString() ?? undefined,
          updatedAt: caseRecord.factFind.updatedAt.toISOString(),
        }
      : null,
    productsConsidered: (caseRecord.productsConsidered ?? []).map((p) => ({
      id: p.id,
      caseId: p.caseId,
      lenderName: p.lenderName,
      productName: p.productName,
      rate: p.rate ?? undefined,
      fee: p.fee ?? undefined,
      isSelected: p.isSelected,
      reasonNotSelected: p.reasonNotSelected ?? undefined,
      createdAt: p.createdAt.toISOString(),
      // PRD-16 W1
      lenderId: p.lenderId ?? undefined,
      lenderOtherName: p.lenderOtherName ?? undefined,
      productType: p.productType ?? undefined,
      initialTermMonths: p.initialTermMonths ?? undefined,
      ercSummary: p.ercSummary ?? undefined,
    })),
    // PRD-16 W2: notes thread
    notes: (caseRecord.notes ?? []).map((n) => ({
      id: n.id,
      caseId: n.caseId,
      body: n.body,
      tag: n.tag ?? undefined,
      source: n.source,
      authorUserId: n.authorUserId ?? undefined,
      author: n.author
        ? { id: n.author.id, firstName: n.author.firstName, lastName: n.author.lastName }
        : undefined,
      createdAt: n.createdAt.toISOString(),
    })),
    // PRD-16 W5: outstanding info requests
    infoRequests: (caseRecord.infoRequests ?? []).map((r) => ({
      id: r.id,
      clientId: r.clientId,
      checklistItemId: r.checklistItemId ?? undefined,
      documentType: r.documentType ?? undefined,
      messageId: r.messageId ?? undefined,
      status: r.status,
      fulfilledDocumentId: r.fulfilledDocumentId ?? undefined,
      createdAt: r.createdAt.toISOString(),
      fulfilledAt: r.fulfilledAt?.toISOString() ?? undefined,
    })),
    _count: caseRecord._count,
  };
}

export function serializeFactFind(factFind: {
  id: string;
  caseId: string;
  personalDetails?: unknown;
  employmentDetails?: unknown;
  incomeDetails?: unknown;
  expenditureDetails?: unknown;
  propertyDetails?: unknown;
  existingMortgages?: unknown;
  clientPreferences?: unknown;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: factFind.id,
    caseId: factFind.caseId,
    personalDetails: factFind.personalDetails ?? undefined,
    employmentDetails: factFind.employmentDetails ?? undefined,
    incomeDetails: factFind.incomeDetails ?? undefined,
    expenditureDetails: factFind.expenditureDetails ?? undefined,
    propertyDetails: factFind.propertyDetails ?? undefined,
    existingMortgages: factFind.existingMortgages ?? undefined,
    clientPreferences: factFind.clientPreferences ?? undefined,
    completedAt: factFind.completedAt?.toISOString() ?? undefined,
    createdAt: factFind.createdAt.toISOString(),
    updatedAt: factFind.updatedAt.toISOString(),
  };
}
