import { prisma } from '@/lib/db';
import { devStore } from '@/lib/api/dev-store';
import {
  isPrismaConnectionError,
  isPrismaMissingColumnError,
  isPrismaUniqueConflict,
} from '@/lib/api/prisma-errors';
import { validateStageTransition } from '@/lib/api/stage-transition';
import { calculateLTV, generateReference } from '@ko/utils';
import type {
  CaseStage,
  CaseType,
  ExistingProductInput,
  UpdateCaseInput,
  UpsertFactFindInput,
} from '@ko/types';
import { caseAssignedToAdviserWhere } from '@/lib/auth/adviser-scope';
import { checkAndSetRecommendationStale } from '@/lib/compliance/stale';
import { assertProductTransferLenderMatch } from '@/lib/cases/product-transfer';
import { logAuditEvent } from '@/lib/compliance/audit';
import type { serializeCaseSummary } from '@/lib/api/cases';

function shouldUseDevStore(error: unknown) {
  return process.env.NODE_ENV === 'development' && isPrismaConnectionError(error);
}

async function nextCaseReferenceSequence(orgId: string): Promise<number> {
  const year = new Date().getFullYear();
  const prefix = `KOF-${year}-`;
  const latest = await prisma.case.findFirst({
    where: { orgId, referenceNumber: { startsWith: prefix } },
    orderBy: { referenceNumber: 'desc' },
    select: { referenceNumber: true },
  });
  if (!latest?.referenceNumber) return 1;
  const parsed = Number.parseInt(latest.referenceNumber.slice(prefix.length), 10);
  return Number.isFinite(parsed) ? parsed + 1 : 1;
}

const caseListSelect = {
  id: true,
  referenceNumber: true,
  clientId: true,
  type: true,
  stage: true,
  propertyValue: true,
  loanAmount: true,
  ltv: true,
  termYears: true,
  selectedLender: true,
  selectedProduct: true,
  updatedAt: true,
  // PRD-16 W6 / PRD-18: date fields for radar filtering & milestone display
  aipAt: true,
  submittedAt: true,
  offerIssuedAt: true,
  offerExpiresAt: true,
  initialRateEndsAt: true,
  client: {
    select: {
      id: true,
      clientType: true,
      companyName: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      employmentStatus: true,
      annualIncome: true,
    },
  },
  adviser: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
    },
  },
  factFind: { select: { personalDetails: true } },
  _count: { select: { messages: true, documents: true } },
} as const;

export async function listCasesForOrg(
  orgId: string,
  params: {
    page: number;
    perPage: number;
    search?: string;
    stage?: CaseStage;
    type?: CaseType;
    clientId?: string;
    adviserId?: string;
    /** When set, only cases linked to this adviser (case or client assignment). */
    restrictToAdviserUserId?: string;
  },
) {
  try {
    const andFilters = [
      ...(params.restrictToAdviserUserId
        ? [caseAssignedToAdviserWhere(params.restrictToAdviserUserId)]
        : params.adviserId
          ? [{ assignedAdviserId: params.adviserId }]
          : []),
      ...(params.search
        ? [
            {
              OR: [
                { referenceNumber: { contains: params.search, mode: 'insensitive' as const } },
                { client: { companyName: { contains: params.search, mode: 'insensitive' as const } } },
                { client: { firstName: { contains: params.search, mode: 'insensitive' as const } } },
                { client: { lastName: { contains: params.search, mode: 'insensitive' as const } } },
                { client: { email: { contains: params.search, mode: 'insensitive' as const } } },
              ],
            },
          ]
        : []),
    ];

    const where = {
      orgId,
      ...(params.stage ? { stage: params.stage } : {}),
      ...(params.type ? { type: params.type } : {}),
      ...(params.clientId ? { clientId: params.clientId } : {}),
      ...(andFilters.length > 0 ? { AND: andFilters } : {}),
    };

    const [total, cases] = await Promise.all([
      prisma.case.count({ where }),
      prisma.case.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (params.page - 1) * params.perPage,
        take: params.perPage,
        select: caseListSelect,
      }),
    ]);

    return { total, cases };
  } catch (error) {
    if (!shouldUseDevStore(error)) throw error;
    return devStore.listCases(orgId, params);
  }
}

export async function createCaseForOrg(
  orgId: string,
  input: {
    clientId: string;
    type: CaseType;
    propertyValue?: number;
    loanAmount?: number;
    termYears?: number;
    existingProduct?: ExistingProductInput;
  },
) {
  if (input.type === 'PRODUCT_TRANSFER' && input.existingProduct && !input.existingProduct.rateEndsAt) {
    return {
      error: 'BUSINESS_RULE_VIOLATION' as const,
      message: 'Rate end date (rateEndsAt) is required for a product transfer.',
    };
  }

  const client = await (async () => {
    try {
      return await prisma.client.findFirst({
        where: { id: input.clientId, orgId },
        select: { id: true },
      });
    } catch (error) {
      if (!shouldUseDevStore(error)) throw error;
      return devStore.getClient(orgId, input.clientId) ?? null;
    }
  })();
  if (!client) return { error: 'NOT_FOUND' as const };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const referenceNumber = generateReference('KOF', await nextCaseReferenceSequence(orgId));
      const resolvedLoanAmount = input.loanAmount ?? input.existingProduct?.outstandingBalance;
      const ltv =
        input.propertyValue && resolvedLoanAmount
          ? calculateLTV(resolvedLoanAmount, input.propertyValue)
          : undefined;
      const resolvedTermYears =
        input.termYears ??
        (input.existingProduct?.remainingTermMonths
          ? Math.max(1, Math.round(input.existingProduct.remainingTermMonths / 12))
          : undefined);

      // PRD-25 (B25-1): Persist Case.existingProduct JSON snapshot; PRD-24 migrates to ExistingMortgage.
      const created = await prisma.case.create({
        data: {
          orgId,
          clientId: input.clientId,
          referenceNumber,
          type: input.type,
          stage: 'ENQUIRY',
          propertyValue: input.propertyValue,
          loanAmount: resolvedLoanAmount,
          ltv,
          termYears: resolvedTermYears,
          ...(input.existingProduct !== undefined
            ? {
                existingProduct: input.existingProduct as never,
                rateType: input.existingProduct.rateType ?? undefined,
                monthlyPayment: input.existingProduct.monthlyPayment ?? undefined,
                initialRateEndsAt: input.existingProduct.rateEndsAt
                  ? new Date(input.existingProduct.rateEndsAt)
                  : undefined,
                lenderId: input.existingProduct.lenderId ?? undefined,
              }
            : {}),
        },
        select: caseListSelect,
      });

      if (input.existingProduct !== undefined) {
        void import('@/lib/api/rate-ends-data')
          .then(({ syncExistingMortgageFromCaseProduct }) =>
            syncExistingMortgageFromCaseProduct({
              id: created.id,
              orgId,
              clientId: created.clientId,
              propertyId: null,
              type: created.type,
              existingProduct: input.existingProduct,
              createdAt: new Date(),
            }),
          )
          .catch((err) => {
            console.error('[createCaseForOrg][rate-end-sync]', err);
          });
      }

      return { case: created };
    } catch (error) {
      if (isPrismaUniqueConflict(error, 'referenceNumber') && attempt < 2) continue;
      if (!shouldUseDevStore(error)) throw error;
      const result = devStore.createCase(orgId, input);
      if ('error' in result) return result;
      return { case: result.case };
    }
  }

  throw new Error('Failed to generate a unique case reference number');
}

const caseDetailInclude = {
  client: {
    select: {
      id: true,
      referenceNumber: true,
      clientType: true,
      companyName: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      employmentStatus: true,
      annualIncome: true,
      title: true,
      dateOfBirth: true,
      niNumber: true,
      address: true,
      properties: {
        orderBy: { createdAt: 'desc' as const },
        take: 5,
        select: { id: true, postcode: true, address: true, currentValue: true },
      },
    },
  },
  adviser: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
    },
  },
  factFind: true,
  productsConsidered: { orderBy: { createdAt: 'asc' as const } },
  notes: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      author: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  // PRD-16 W5: outstanding document requests — badge count for compliance panel
  infoRequests: {
    where: { status: 'OUTSTANDING' as const },
    orderBy: { createdAt: 'desc' as const },
    select: {
      id: true,
      clientId: true,
      checklistItemId: true,
      documentType: true,
      messageId: true,
      status: true,
      fulfilledDocumentId: true,
      createdAt: true,
      fulfilledAt: true,
    },
  },
  property: {
    select: {
      id: true,
      postcode: true,
      address: true,
      type: true,
      currentValue: true,
    },
  },
  _count: { select: { messages: true, documents: true } },
} as const;

export async function getCaseForOrg(orgId: string, id: string) {
  try {
    try {
      return await prisma.case.findFirst({
        where: { id, orgId },
        include: caseDetailInclude,
      });
    } catch (error) {
      // Live DB may lag schema (PRD-20 profileTags / profileParams).
      if (!isPrismaMissingColumnError(error)) throw error;
      return await prisma.case.findFirst({
        where: { id, orgId },
        omit: { profileTags: true, profileParams: true },
        include: caseDetailInclude,
      });
    }
  } catch (error) {
    if (!shouldUseDevStore(error)) throw error;
    return devStore.getCase(orgId, id);
  }
}

export interface UpdateCaseSnapshot {
  id: string;
  type?: CaseType;
  stage: CaseStage;
  propertyValue: number | null;
  loanAmount: number | null;
  termYears: number | null;
  propertyId: string | null;
  comparisonNote?: string | null;
  existingProduct?: unknown;
  aipAt: Date | null;
  submittedAt: Date | null;
  offerIssuedAt: Date | null;
  offerExpiresAt: Date | null;
  exchangeAt: Date | null;
  completionAt: Date | null;
  initialRateEndsAt: Date | null;
}

export type UpdatedCaseRow = Parameters<typeof serializeCaseSummary>[0] & {
  aipAt: Date | null;
  submittedAt: Date | null;
  offerIssuedAt: Date | null;
  offerExpiresAt: Date | null;
  exchangeAt: Date | null;
  completionAt: Date | null;
  initialRateEndsAt: Date | null;
};

export interface UpdateCaseDeps {
  findCase: (orgId: string, id: string) => Promise<UpdateCaseSnapshot | null>;
  findAdviser: (orgId: string, adviserId: string) => Promise<{ id: string } | null>;
  updateCase: (
    id: string,
    data: Record<string, unknown>,
  ) => Promise<UpdatedCaseRow>;
  writeAuditLog: typeof logAuditEvent;
  checkStale: typeof checkAndSetRecommendationStale;
  recordCompletionMortgage?: (orgId: string, caseId: string) => Promise<unknown>;
  syncCaseExistingProduct?: (orgId: string, caseId: string) => Promise<unknown>;
}

const defaultUpdateCaseDeps: UpdateCaseDeps = {
  findCase: (orgId, id) =>
    prisma.case.findFirst({
      where: { id, orgId },
      select: {
        id: true,
        type: true,
        stage: true,
        propertyValue: true,
        loanAmount: true,
        termYears: true,
        propertyId: true,
        existingProduct: true,
        aipAt: true,
        submittedAt: true,
        offerIssuedAt: true,
        offerExpiresAt: true,
        exchangeAt: true,
        completionAt: true,
        initialRateEndsAt: true,
      },
    }),
  findAdviser: (orgId, adviserId) =>
    prisma.user.findFirst({
      where: { id: adviserId, orgId },
      select: { id: true },
    }),
  updateCase: (id, data) =>
    prisma.case.update({
      where: { id },
      data: data as never,
      select: {
        ...caseListSelect,
        exchangeAt: true,
        completionAt: true,
      },
    }) as never,
  writeAuditLog: logAuditEvent,
  checkStale: checkAndSetRecommendationStale,
  recordCompletionMortgage: async (orgId: string, caseId: string) => {
    const row = await prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        id: true,
        orgId: true,
        clientId: true,
        propertyId: true,
        lenderId: true,
        lenderOtherName: true,
        selectedLender: true,
        selectedProduct: true,
        selectedRate: true,
        rateType: true,
        loanAmount: true,
        monthlyPayment: true,
        initialRateEndsAt: true,
        termYears: true,
        completionAt: true,
      },
    });
    if (!row) return;
    const { recordExistingMortgageOnCaseCompletion } = await import('@/lib/api/rate-ends-data');
    return recordExistingMortgageOnCaseCompletion(row);
  },
  syncCaseExistingProduct: async (orgId: string, caseId: string) => {
    const row = await prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        id: true,
        orgId: true,
        clientId: true,
        propertyId: true,
        type: true,
        existingProduct: true,
        createdAt: true,
      },
    });
    if (!row || !row.existingProduct) return;
    const { syncExistingMortgageFromCaseProduct } = await import('@/lib/api/rate-ends-data');
    return syncExistingMortgageFromCaseProduct(row);
  },
};

export async function updateCaseForOrg(
  orgId: string,
  id: string,
  input: UpdateCaseInput,
  options?: { userId?: string },
  deps: UpdateCaseDeps = defaultUpdateCaseDeps,
) {
  try {
    // Snapshot qualifying fields BEFORE update so we can detect stale triggers and date changes
    const existing = await deps.findCase(orgId, id);
    if (!existing) return { error: 'NOT_FOUND' as const };

    if (input.stage) {
      const violation = validateStageTransition(existing.stage, input.stage);
      if (violation) return { error: 'BUSINESS_RULE_VIOLATION' as const, message: violation };
    }

    if (input.assignedAdviserId) {
      const adviser = await deps.findAdviser(orgId, input.assignedAdviserId);
      if (!adviser) return { error: 'NOT_FOUND' as const, message: 'Adviser not found' };
    }

    const effectiveExistingProduct =
      input.existingProduct !== undefined ? input.existingProduct : existing.existingProduct;

    if (existing.type === 'PRODUCT_TRANSFER') {
      if (input.existingProduct === null || (input.existingProduct && !input.existingProduct.rateEndsAt)) {
        return {
          error: 'BUSINESS_RULE_VIOLATION' as const,
          message: 'Rate end date (rateEndsAt) is required for a product transfer.',
        };
      }
      if (input.selectedLender !== undefined || input.lenderId !== undefined) {
        const pairing = assertProductTransferLenderMatch(effectiveExistingProduct, {
          lenderId: input.lenderId,
          lenderName: input.selectedLender ?? input.lenderOtherName,
        });
        if (!pairing.ok) {
          return { error: 'BUSINESS_RULE_VIOLATION' as const, message: pairing.message };
        }
      }
    }

    const syncedRateType =
      input.rateType !== undefined ? input.rateType : input.existingProduct?.rateType;
    const syncedMonthlyPayment =
      input.monthlyPayment !== undefined
        ? input.monthlyPayment
        : input.existingProduct?.monthlyPayment;
    const syncedInitialRateEndsAt =
      input.initialRateEndsAt !== undefined
        ? input.initialRateEndsAt
        : input.existingProduct?.rateEndsAt;

    const propertyValue = input.propertyValue ?? existing.propertyValue ?? undefined;
    const loanAmount = input.loanAmount ?? existing.loanAmount ?? undefined;
    const ltv =
      propertyValue && loanAmount ? calculateLTV(loanAmount, propertyValue) : undefined;

    const toDate = (v?: string | null): Date | null | undefined => {
      if (v === null) return null;
      if (v === undefined) return undefined;
      return new Date(v);
    };

    const updated = await deps.updateCase(id, {
      ...(input.stage !== undefined ? { stage: input.stage } : {}),
      ...(input.propertyValue !== undefined ? { propertyValue: input.propertyValue } : {}),
      ...(input.loanAmount !== undefined ? { loanAmount: input.loanAmount } : {}),
      ...(input.termYears !== undefined ? { termYears: input.termYears } : {}),
      ...(input.selectedLender !== undefined ? { selectedLender: input.selectedLender } : {}),
      ...(input.selectedProduct !== undefined ? { selectedProduct: input.selectedProduct } : {}),
      ...(input.selectedRate !== undefined ? { selectedRate: input.selectedRate } : {}),
      ...(input.selectedFee !== undefined ? { selectedFee: input.selectedFee } : {}),
      ...(input.adviserNotes !== undefined ? { adviserNotes: input.adviserNotes } : {}),
      ...(input.assignedAdviserId !== undefined ? { assignedAdviserId: input.assignedAdviserId } : {}),
      ...(input.comparisonNote !== undefined ? { comparisonNote: input.comparisonNote } : {}),
      ...(input.existingProduct !== undefined ? { existingProduct: input.existingProduct } : {}),
      ...(ltv !== undefined ? { ltv } : {}),
      ...(input.propertyId !== undefined ? { propertyId: input.propertyId } : {}),
      ...(input.lenderId !== undefined ? { lenderId: input.lenderId } : {}),
      ...(input.lenderOtherName !== undefined ? { lenderOtherName: input.lenderOtherName } : {}),
      ...(input.aipAt !== undefined ? { aipAt: toDate(input.aipAt) } : {}),
      ...(input.submittedAt !== undefined ? { submittedAt: toDate(input.submittedAt) } : {}),
      ...(input.offerIssuedAt !== undefined ? { offerIssuedAt: toDate(input.offerIssuedAt) } : {}),
      ...(input.offerExpiresAt !== undefined ? { offerExpiresAt: toDate(input.offerExpiresAt) } : {}),
      ...(input.exchangeAt !== undefined ? { exchangeAt: toDate(input.exchangeAt) } : {}),
      ...(input.completionAt !== undefined ? { completionAt: toDate(input.completionAt) } : {}),
      ...(syncedRateType !== undefined ? { rateType: syncedRateType } : {}),
      ...(syncedMonthlyPayment !== undefined ? { monthlyPayment: syncedMonthlyPayment } : {}),
      ...(syncedInitialRateEndsAt !== undefined ? { initialRateEndsAt: toDate(syncedInitialRateEndsAt) } : {}),
      ...(input.chargeType !== undefined ? { chargeType: input.chargeType } : {}),
      ...(input.isOffset !== undefined ? { isOffset: input.isOffset } : {}),
    });

    if (input.existingProduct !== undefined) {
      await deps.writeAuditLog({
        orgId,
        userId: options?.userId,
        entityType: 'Case',
        entityId: id,
        action: 'EXISTING_PRODUCT_UPDATED',
        diff: {
          before: { existingProduct: existing.existingProduct ?? null },
          after: { existingProduct: input.existingProduct },
        },
      });
    }

    // ── PRD-18 BR-4: audit milestone date changes ─────────────────────────
    const DATE_AUDIT_FIELDS = [
      'aipAt',
      'submittedAt',
      'offerIssuedAt',
      'offerExpiresAt',
      'exchangeAt',
      'completionAt',
      'initialRateEndsAt',
    ] as const;
    const beforeDates: Record<string, string | null> = {};
    const afterDates: Record<string, string | null> = {};
    for (const field of DATE_AUDIT_FIELDS) {
      if (input[field] === undefined) continue;
      const prevIso = existing[field] ? existing[field].toISOString() : null;
      const nextIso = updated[field] ? updated[field].toISOString() : null;
      if (prevIso !== nextIso) {
        beforeDates[field] = prevIso;
        afterDates[field] = nextIso;
      }
    }
    if (Object.keys(afterDates).length > 0) {
      await deps.writeAuditLog({
        orgId,
        userId: options?.userId,
        entityType: 'Case',
        entityId: id,
        action: 'CASE_DATE_UPDATED',
        diff: { before: beforeDates, after: afterDates },
      });
    }

    // ── PRD-16 W4: stale detection ─────────────────────────────────────────
    // Detect which qualifying fields actually changed value
    const changedFields: string[] = [];
    if (input.loanAmount !== undefined && input.loanAmount !== existing.loanAmount) {
      changedFields.push('loanAmount');
    }
    if (input.propertyValue !== undefined && input.propertyValue !== existing.propertyValue) {
      changedFields.push('propertyValue');
    }
    if (input.termYears !== undefined && input.termYears !== existing.termYears) {
      changedFields.push('termYears');
    }
    if (input.propertyId !== undefined && input.propertyId !== existing.propertyId) {
      changedFields.push('propertyId');
    }

    if (changedFields.length > 0) {
      // Fire-and-forget — stale check reads from DB so runs after the update above
      void deps.checkStale({
        orgId,
        caseId: id,
        changedFields,
        reason: `Case financial details updated (${changedFields.join(', ')})`,
        userId: options?.userId,
      });
    }

    if (input.existingProduct !== undefined && deps.syncCaseExistingProduct) {
      void deps.syncCaseExistingProduct(orgId, id).catch((err) => {
        console.error('[updateCaseForOrg][rate-end-sync]', err);
      });
    }

    if (input.stage === 'COMPLETION' && existing.stage !== 'COMPLETION' && deps.recordCompletionMortgage) {
      void deps.recordCompletionMortgage(orgId, id).catch((err) => {
        console.error('[updateCaseForOrg][rate-end-completion]', err);
      });
    }

    return { case: updated };
  } catch (error) {
    if (!shouldUseDevStore(error)) throw error;
    return devStore.updateCase(orgId, id, input);
  }
}

export async function upsertFactFindForCase(
  orgId: string,
  caseId: string,
  input: UpsertFactFindInput,
) {
  const result = await import('@/lib/api/fact-find-data').then((m) =>
    m.upsertFactFindWithCompliance(orgId, caseId, input, { allowWhenComplete: true }),
  );
  if ('error' in result && result.error === 'FORBIDDEN') {
    return { error: 'NOT_FOUND' as const };
  }
  return result;
}
