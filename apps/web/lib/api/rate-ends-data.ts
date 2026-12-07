import { prisma } from '@/lib/db';
import { isPrismaMissingColumnError } from '@/lib/api/prisma-errors';
import { clientAssignedToAdviserWhere } from '@/lib/auth/adviser-scope';
import { computeDiff, logAuditEvent } from '@/lib/compliance/audit';
import { maskAccountReference } from '@/lib/cases/product-transfer';
import {
  computeDaysRemainingUtc,
  getRateEndCountdownTone,
  normalizeExistingRateType,
  parseExistingMortgageFromCaseProduct,
  parseExistingMortgageFromFactFind,
} from '@/lib/cases/rate-end-alerts';
import type {
  CreateExistingMortgageInput,
  ExistingMortgageSource,
  ExistingRateType,
  RateEndWorkflowStatus,
  RateEndsQuery,
  UpdateExistingMortgageInput,
} from '@ko/types';

export interface ExistingMortgageRecord {
  id: string;
  orgId: string;
  clientId: string;
  propertyId: string | null;
  sourceCaseId: string | null;
  lenderId: string | null;
  lenderOtherName: string | null;
  lenderName: string | null;
  productName: string | null;
  rateType: ExistingRateType;
  currentRate: number | null;
  balance: string | null;
  monthlyPayment: string | null;
  rateEndsAt: Date | null;
  ercAmount: string | null;
  ercPct: string | null;
  ercEndsAt: Date | null;
  termEndsAt: Date | null;
  accountReference: string | null;
  maskedAccountReference: string | null;
  source: ExistingMortgageSource;
  workflowStatus: RateEndWorkflowStatus;
  dismissedAt: Date | null;
  notes: string | null;
  daysRemaining: number | null;
  countdownTone: 'red' | 'amber' | 'normal' | 'none';
  createdAt: Date;
  updatedAt: Date;
  client?: {
    id: string;
    referenceNumber: string;
    firstName: string;
    lastName: string;
    companyName?: string | null;
    clientType?: string;
    status: string;
    assignedMember?: {
      id: string;
      firstName: string;
      lastName: string;
    } | null;
  };
  property?: {
    id: string;
    postcode: string;
  } | null;
}

export interface RateEndActorContext {
  userId?: string;
  role?: string | null;
  restrictToAdviserUserId?: string;
  hideAccountDetails?: boolean;
}

export interface RateEndsDataDeps {
  findClient: (
    orgId: string,
    clientId: string,
    restrictToAdviserUserId?: string,
  ) => Promise<{ id: string } | null>;
  findProperty: (orgId: string, clientId: string, propertyId: string) => Promise<{ id: string } | null>;
  findLender: (lenderId: string) => Promise<{ id: string; name: string } | null>;
  findMortgage: (
    orgId: string,
    id: string,
    restrictToAdviserUserId?: string,
  ) => Promise<Record<string, unknown> | null>;
  listMortgages: (
    where: Record<string, unknown>,
    skip: number,
    take: number,
  ) => Promise<{ rows: Record<string, unknown>[]; total: number }>;
  createMortgage: (data: Record<string, unknown>) => Promise<Record<string, unknown>>;
  updateMortgage: (id: string, data: Record<string, unknown>) => Promise<Record<string, unknown>>;
  deleteMortgage: (id: string) => Promise<void>;
  audit: (input: {
    orgId: string;
    userId?: string;
    entityType: string;
    entityId: string;
    action: string;
    diff?: unknown;
  }) => Promise<void>;
}

function toFixedOrNull(value: unknown, decimals = 2): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && value !== null && 'toFixed' in value) {
    return (value as { toFixed: (d: number) => string }).toFixed(decimals);
  }
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(decimals) : String(value);
}

export function serializeExistingMortgage(
  row: Record<string, unknown>,
  options?: { hideAccountDetails?: boolean; now?: Date },
): ExistingMortgageRecord {
  const lender = row.lender as { id: string; name: string } | null | undefined;
  const lenderOtherName = (row.lenderOtherName as string | null) ?? null;
  const rateEndsAt = row.rateEndsAt instanceof Date ? row.rateEndsAt : null;
  const daysRemaining = rateEndsAt
    ? computeDaysRemainingUtc(rateEndsAt, options?.now ?? new Date())
    : null;
  const hideMoney = options?.hideAccountDetails === true;
  const accountReference = (row.accountReference as string | null) ?? null;

  return {
    id: String(row.id),
    orgId: String(row.orgId),
    clientId: String(row.clientId),
    propertyId: (row.propertyId as string | null) ?? null,
    sourceCaseId: (row.sourceCaseId as string | null) ?? null,
    lenderId: (row.lenderId as string | null) ?? null,
    lenderOtherName,
    lenderName: lender?.name ?? lenderOtherName ?? null,
    productName: (row.productName as string | null) ?? null,
    rateType: (row.rateType as ExistingRateType) ?? 'FIXED',
    currentRate: hideMoney ? null : ((row.currentRate as number | null) ?? null),
    balance: hideMoney ? null : toFixedOrNull(row.balance, 2),
    monthlyPayment: hideMoney ? null : toFixedOrNull(row.monthlyPayment, 2),
    rateEndsAt,
    ercAmount: hideMoney ? null : toFixedOrNull(row.ercAmount, 2),
    ercPct: hideMoney ? null : toFixedOrNull(row.ercPct, 4),
    ercEndsAt: row.ercEndsAt instanceof Date ? row.ercEndsAt : null,
    termEndsAt: row.termEndsAt instanceof Date ? row.termEndsAt : null,
    accountReference: hideMoney ? null : accountReference,
    maskedAccountReference: maskAccountReference(accountReference) ?? null,
    source: (row.source as ExistingMortgageSource) ?? 'MANUAL',
    workflowStatus: (row.workflowStatus as RateEndWorkflowStatus) ?? 'NOT_CONTACTED',
    dismissedAt: row.dismissedAt instanceof Date ? row.dismissedAt : null,
    notes: (row.notes as string | null) ?? null,
    daysRemaining,
    countdownTone: getRateEndCountdownTone(daysRemaining),
    createdAt: row.createdAt as Date,
    updatedAt: row.updatedAt as Date,
    client: row.client as ExistingMortgageRecord['client'],
    property: row.property as ExistingMortgageRecord['property'],
  };
}

const MORTGAGE_INCLUDE = {
  lender: { select: { id: true, name: true } },
  property: { select: { id: true, postcode: true } },
  client: {
    select: {
      id: true,
      referenceNumber: true,
      firstName: true,
      lastName: true,
      companyName: true,
      clientType: true,
      status: true,
      assignedMember: {
        select: { id: true, firstName: true, lastName: true },
      },
    },
  },
} as const;

const defaultRateEndsDataDeps: RateEndsDataDeps = {
  async findClient(orgId, clientId, restrictToAdviserUserId) {
    return prisma.client.findFirst({
      where: {
        id: clientId,
        orgId,
        ...(restrictToAdviserUserId ? clientAssignedToAdviserWhere(restrictToAdviserUserId) : {}),
      },
      select: { id: true },
    });
  },

  async findProperty(orgId, clientId, propertyId) {
    return prisma.property.findFirst({
      where: { id: propertyId, orgId, clientId },
      select: { id: true },
    });
  },

  async findLender(lenderId) {
    return prisma.lender.findUnique({
      where: { id: lenderId },
      select: { id: true, name: true },
    });
  },

  async findMortgage(orgId, id, restrictToAdviserUserId) {
    const row = await prisma.existingMortgage.findFirst({
      where: {
        id,
        orgId,
        ...(restrictToAdviserUserId
          ? { client: clientAssignedToAdviserWhere(restrictToAdviserUserId) }
          : {}),
      },
      include: MORTGAGE_INCLUDE,
    });
    return row as unknown as Record<string, unknown> | null;
  },

  async listMortgages(where, skip, take) {
    const [rows, total] = await Promise.all([
      prisma.existingMortgage.findMany({
        where: where as never,
        orderBy: [{ rateEndsAt: 'asc' }, { updatedAt: 'desc' }],
        skip,
        take,
        include: MORTGAGE_INCLUDE,
      }),
      prisma.existingMortgage.count({ where: where as never }),
    ]);
    return {
      rows: rows as unknown as Record<string, unknown>[],
      total,
    };
  },

  async createMortgage(data) {
    const created = await prisma.existingMortgage.create({
      data: data as never,
      include: MORTGAGE_INCLUDE,
    });
    return created as unknown as Record<string, unknown>;
  },

  async updateMortgage(id, data) {
    const updated = await prisma.existingMortgage.update({
      where: { id },
      data: data as never,
      include: MORTGAGE_INCLUDE,
    });
    return updated as unknown as Record<string, unknown>;
  },

  async deleteMortgage(id) {
    await prisma.existingMortgage.delete({ where: { id } });
  },

  async audit(input) {
    await logAuditEvent(input);
  },
};

function canWriteExistingMortgage(actor: RateEndActorContext): boolean {
  return actor.role !== 'VIEWER';
}

export async function listRateEndsForOrg(
  orgId: string,
  query: RateEndsQuery,
  actor: RateEndActorContext,
  options?: { now?: Date },
  deps: RateEndsDataDeps = defaultRateEndsDataDeps,
) {
  const now = options?.now ?? new Date();
  const andFilters: Record<string, unknown>[] = [];
  const clientFilters: Record<string, unknown>[] = [];

  if (actor.restrictToAdviserUserId) {
    clientFilters.push(clientAssignedToAdviserWhere(actor.restrictToAdviserUserId));
  }
  if (query.adviser) {
    clientFilters.push({ assignedMemberId: query.adviser });
  }
  if (query.search?.trim()) {
    const q = query.search.trim();
    andFilters.push({
      OR: [
        { lenderOtherName: { contains: q, mode: 'insensitive' } },
        { productName: { contains: q, mode: 'insensitive' } },
        { lender: { name: { contains: q, mode: 'insensitive' } } },
        { client: { firstName: { contains: q, mode: 'insensitive' } } },
        { client: { lastName: { contains: q, mode: 'insensitive' } } },
        { client: { referenceNumber: { contains: q, mode: 'insensitive' } } },
      ],
    });
  }
  if (clientFilters.length > 0) {
    andFilters.push({ client: { AND: clientFilters } });
  }

  let rateEndsFilter: Record<string, unknown> | undefined;
  if (query.window !== undefined) {
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const upper = new Date(startOfToday);
    upper.setUTCDate(upper.getUTCDate() + query.window);
    rateEndsFilter = { gte: startOfToday, lte: upper };
  }

  const where: Record<string, unknown> = {
    orgId,
    ...(query.clientId ? { clientId: query.clientId } : {}),
    ...(query.status ? { workflowStatus: query.status } : {}),
    ...(rateEndsFilter ? { rateEndsAt: rateEndsFilter } : {}),
    ...(andFilters.length > 0 ? { AND: andFilters } : {}),
  };

  const skip = (query.page - 1) * query.perPage;
  const { rows, total } = await deps.listMortgages(where, skip, query.perPage);
  return {
    items: rows.map((r) =>
      serializeExistingMortgage(r, { hideAccountDetails: actor.hideAccountDetails, now }),
    ),
    total,
    page: query.page,
    perPage: query.perPage,
  };
}

export async function getExistingMortgageById(
  orgId: string,
  id: string,
  actor: RateEndActorContext,
  deps: RateEndsDataDeps = defaultRateEndsDataDeps,
) {
  const row = await deps.findMortgage(orgId, id, actor.restrictToAdviserUserId);
  if (!row) return { error: 'NOT_FOUND' as const };
  return {
    mortgage: serializeExistingMortgage(row, { hideAccountDetails: actor.hideAccountDetails }),
  };
}

export async function createExistingMortgageForOrg(
  orgId: string,
  input: CreateExistingMortgageInput,
  actor: RateEndActorContext,
  deps: RateEndsDataDeps = defaultRateEndsDataDeps,
) {
  if (!canWriteExistingMortgage(actor)) {
    return { error: 'FORBIDDEN' as const, message: 'Viewers cannot modify existing mortgage records' };
  }

  const client = await deps.findClient(orgId, input.clientId, actor.restrictToAdviserUserId);
  if (!client) {
    return { error: 'NOT_FOUND' as const, message: 'Client not found' };
  }

  if (input.propertyId) {
    const property = await deps.findProperty(orgId, input.clientId, input.propertyId);
    if (!property) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Selected property does not belong to this client',
      };
    }
  }

  let resolvedLenderOtherName = input.lenderOtherName?.trim() || null;
  if (input.lenderId) {
    const lender = await deps.findLender(input.lenderId);
    if (!lender) {
      return { error: 'VALIDATION_ERROR' as const, message: 'Selected lender was not found' };
    }
    if (!resolvedLenderOtherName) resolvedLenderOtherName = lender.name;
  }

  const created = await deps.createMortgage({
    orgId,
    clientId: input.clientId,
    propertyId: input.propertyId ?? null,
    sourceCaseId: input.sourceCaseId ?? null,
    lenderId: input.lenderId ?? null,
    lenderOtherName: resolvedLenderOtherName,
    productName: input.productName?.trim() || null,
    rateType: input.rateType ?? 'FIXED',
    currentRate: input.currentRate ?? null,
    balance: input.balance ?? null,
    monthlyPayment: input.monthlyPayment ?? null,
    rateEndsAt: input.rateEndsAt ? new Date(input.rateEndsAt) : null,
    ercAmount: input.ercAmount ?? null,
    ercPct: input.ercPct ?? null,
    ercEndsAt: input.ercEndsAt ? new Date(input.ercEndsAt) : null,
    termEndsAt: input.termEndsAt ? new Date(input.termEndsAt) : null,
    accountReference: input.accountReference?.trim() || null,
    source: input.source ?? 'MANUAL',
    workflowStatus: input.workflowStatus ?? 'NOT_CONTACTED',
    dismissedAt: input.workflowStatus === 'DISMISSED' ? new Date() : null,
    notes: input.notes?.trim() || null,
  });

  await deps.audit({
    orgId,
    userId: actor.userId,
    entityType: 'ExistingMortgage',
    entityId: String(created.id),
    action: 'EXISTING_MORTGAGE_CREATED',
    diff: { after: { clientId: input.clientId, lenderOtherName: resolvedLenderOtherName, rateEndsAt: input.rateEndsAt ?? null } },
  });

  return {
    mortgage: serializeExistingMortgage(created, { hideAccountDetails: actor.hideAccountDetails }),
  };
}

export async function updateExistingMortgageForOrg(
  orgId: string,
  id: string,
  input: UpdateExistingMortgageInput,
  actor: RateEndActorContext,
  deps: RateEndsDataDeps = defaultRateEndsDataDeps,
) {
  if (!canWriteExistingMortgage(actor)) {
    return { error: 'FORBIDDEN' as const, message: 'Viewers cannot modify existing mortgage records' };
  }

  const existing = await deps.findMortgage(orgId, id, actor.restrictToAdviserUserId);
  if (!existing) {
    return { error: 'NOT_FOUND' as const, message: 'Existing mortgage not found' };
  }

  if (input.propertyId) {
    const property = await deps.findProperty(orgId, String(existing.clientId), input.propertyId);
    if (!property) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Selected property does not belong to this client',
      };
    }
  }

  const updateData: Record<string, unknown> = {};
  if (input.propertyId !== undefined) updateData.propertyId = input.propertyId;
  if (input.lenderId !== undefined) {
    if (input.lenderId) {
      const lender = await deps.findLender(input.lenderId);
      if (!lender) {
        return { error: 'VALIDATION_ERROR' as const, message: 'Selected lender was not found' };
      }
      updateData.lenderId = lender.id;
      if (input.lenderOtherName === undefined && !existing.lenderOtherName) {
        updateData.lenderOtherName = lender.name;
      }
    } else {
      updateData.lenderId = null;
    }
  }
  if (input.lenderOtherName !== undefined) {
    updateData.lenderOtherName = input.lenderOtherName?.trim() || null;
  }
  if (input.productName !== undefined) updateData.productName = input.productName?.trim() || null;
  if (input.rateType !== undefined) updateData.rateType = input.rateType;
  if (input.currentRate !== undefined) updateData.currentRate = input.currentRate;
  if (input.balance !== undefined) updateData.balance = input.balance;
  if (input.monthlyPayment !== undefined) updateData.monthlyPayment = input.monthlyPayment;
  if (input.rateEndsAt !== undefined) {
    updateData.rateEndsAt = input.rateEndsAt ? new Date(input.rateEndsAt) : null;
  }
  if (input.ercAmount !== undefined) updateData.ercAmount = input.ercAmount;
  if (input.ercPct !== undefined) updateData.ercPct = input.ercPct;
  if (input.ercEndsAt !== undefined) {
    updateData.ercEndsAt = input.ercEndsAt ? new Date(input.ercEndsAt) : null;
  }
  if (input.termEndsAt !== undefined) {
    updateData.termEndsAt = input.termEndsAt ? new Date(input.termEndsAt) : null;
  }
  if (input.accountReference !== undefined) {
    updateData.accountReference = input.accountReference?.trim() || null;
  }
  if (input.workflowStatus !== undefined) {
    updateData.workflowStatus = input.workflowStatus;
    updateData.dismissedAt = input.workflowStatus === 'DISMISSED' ? new Date() : null;
  }
  if (input.notes !== undefined) updateData.notes = input.notes?.trim() || null;

  const updated = await deps.updateMortgage(id, updateData);

  await deps.audit({
    orgId,
    userId: actor.userId,
    entityType: 'ExistingMortgage',
    entityId: id,
    action: 'EXISTING_MORTGAGE_UPDATED',
    diff: computeDiff(existing, updated),
  });

  return {
    mortgage: serializeExistingMortgage(updated, { hideAccountDetails: actor.hideAccountDetails }),
  };
}

export async function deleteExistingMortgageForOrg(
  orgId: string,
  id: string,
  actor: RateEndActorContext,
  deps: RateEndsDataDeps = defaultRateEndsDataDeps,
) {
  if (!canWriteExistingMortgage(actor)) {
    return { error: 'FORBIDDEN' as const, message: 'Viewers cannot delete existing mortgage records' };
  }

  const existing = await deps.findMortgage(orgId, id, actor.restrictToAdviserUserId);
  if (!existing) {
    return { error: 'NOT_FOUND' as const, message: 'Existing mortgage not found' };
  }

  await deps.deleteMortgage(id);
  await deps.audit({
    orgId,
    userId: actor.userId,
    entityType: 'ExistingMortgage',
    entityId: id,
    action: 'EXISTING_MORTGAGE_DELETED',
    diff: { before: { clientId: existing.clientId, rateEndsAt: existing.rateEndsAt ?? null } },
  });

  return { deleted: true as const };
}

/**
 * Syncs structured ExistingMortgage rows from FactFind.existingMortgages JSON.
 * Non-blocking pre-migration safe: skips cleanly if columns/tables aren't migrated yet.
 */
export async function syncExistingMortgageFromFactFind(input: {
  orgId: string;
  clientId: string;
  caseId: string;
  propertyId?: string | null;
  existingMortgages: unknown;
}) {
  const parsed = parseExistingMortgageFromFactFind(input.existingMortgages);
  if (!parsed) return { synced: false as const };

  try {
    const existing = await prisma.existingMortgage.findFirst({
      where: {
        orgId: input.orgId,
        clientId: input.clientId,
        sourceCaseId: input.caseId,
        source: 'FACT_FIND',
      },
      select: { id: true },
    });

    const data = {
      propertyId: input.propertyId ?? null,
      lenderOtherName: parsed.lenderOtherName,
      productName: parsed.productName ?? null,
      rateType: parsed.rateType,
      currentRate: parsed.currentRate ?? null,
      balance: parsed.balance ?? null,
      monthlyPayment: parsed.monthlyPayment ?? null,
      rateEndsAt: parsed.rateEndsAt ?? null,
      ercEndsAt: parsed.ercEndsAt ?? null,
      termEndsAt: parsed.termEndsAt ?? null,
      accountReference: parsed.accountReference ?? null,
    };

    if (existing) {
      await prisma.existingMortgage.update({
        where: { id: existing.id },
        data,
      });
      return { synced: true as const, id: existing.id, created: false };
    }

    const created = await prisma.existingMortgage.create({
      data: {
        orgId: input.orgId,
        clientId: input.clientId,
        sourceCaseId: input.caseId,
        source: 'FACT_FIND',
        ...data,
      },
      select: { id: true },
    });
    return { synced: true as const, id: created.id, created: true };
  } catch (error) {
    if (isPrismaMissingColumnError(error)) {
      return { synced: false as const, skippedPreMigration: true };
    }
    throw error;
  }
}

export interface CaseCompletionSnapshot {
  id: string;
  orgId: string;
  clientId: string;
  propertyId: string | null;
  lenderId: string | null;
  lenderOtherName: string | null;
  selectedLender: string | null;
  selectedProduct: string | null;
  selectedRate: number | null;
  rateType: string | null;
  loanAmount: number | null;
  monthlyPayment: number | null;
  initialRateEndsAt: Date | null;
  termYears: number | null;
  completionAt: Date | null;
}

export async function recordExistingMortgageOnCaseCompletion(
  caseRecord: CaseCompletionSnapshot,
  deps?: {
    findBySourceCase: (orgId: string, caseId: string) => Promise<{ id: string } | null>;
    createRecord: (data: Record<string, unknown>) => Promise<{ id: string }>;
    updateRecord: (id: string, data: Record<string, unknown>) => Promise<{ id: string }>;
  },
) {
  if (!caseRecord.initialRateEndsAt) {
    return { created: false as const, reason: 'NO_RATE_END_DATE' as const };
  }

  const impl = deps ?? {
    async findBySourceCase(orgId: string, caseId: string) {
      return prisma.existingMortgage.findFirst({
        where: { orgId, sourceCaseId: caseId, source: 'CASE_COMPLETION' },
        select: { id: true },
      });
    },
    async createRecord(data: Record<string, unknown>) {
      return prisma.existingMortgage.create({
        data: data as never,
        select: { id: true },
      });
    },
    async updateRecord(id: string, data: Record<string, unknown>) {
      return prisma.existingMortgage.update({
        where: { id },
        data: data as never,
        select: { id: true },
      });
    },
  };

  let termEndsAt: Date | null = null;
  if (caseRecord.termYears && caseRecord.termYears > 0) {
    const base = caseRecord.completionAt ?? new Date();
    termEndsAt = new Date(
      Date.UTC(base.getUTCFullYear() + caseRecord.termYears, base.getUTCMonth(), base.getUTCDate()),
    );
  }

  const payload = {
    orgId: caseRecord.orgId,
    clientId: caseRecord.clientId,
    propertyId: caseRecord.propertyId,
    sourceCaseId: caseRecord.id,
    lenderId: caseRecord.lenderId,
    lenderOtherName: caseRecord.lenderOtherName ?? caseRecord.selectedLender ?? null,
    productName: caseRecord.selectedProduct ?? null,
    rateType: normalizeExistingRateType(caseRecord.rateType),
    currentRate: caseRecord.selectedRate ?? null,
    balance:
      caseRecord.loanAmount !== null && Number.isFinite(caseRecord.loanAmount)
        ? caseRecord.loanAmount.toFixed(2)
        : null,
    monthlyPayment:
      caseRecord.monthlyPayment !== null && Number.isFinite(caseRecord.monthlyPayment)
        ? caseRecord.monthlyPayment.toFixed(2)
        : null,
    rateEndsAt: caseRecord.initialRateEndsAt,
    termEndsAt,
    source: 'CASE_COMPLETION' as const,
  };

  try {
    const existing = await impl.findBySourceCase(caseRecord.orgId, caseRecord.id);
    if (existing) {
      const updated = await impl.updateRecord(existing.id, payload);
      return { created: false as const, updated: true as const, id: updated.id };
    }
    const created = await impl.createRecord(payload);
    return { created: true as const, id: created.id };
  } catch (error) {
    if (isPrismaMissingColumnError(error)) {
      return { created: false as const, skippedPreMigration: true as const };
    }
    throw error;
  }
}

export interface CaseExistingProductSnapshot {
  id: string;
  orgId: string;
  clientId: string;
  propertyId: string | null;
  type: string;
  existingProduct: unknown;
  createdAt?: Date;
}

export interface BackfillCaseExistingProductDeps {
  findExistingByCase: (orgId: string, caseId: string) => Promise<{ id: string } | null>;
  createRecord: (data: Record<string, unknown>) => Promise<{ id: string }>;
  updateRecord: (id: string, data: Record<string, unknown>) => Promise<{ id: string }>;
}

const defaultCaseProductSyncDeps: BackfillCaseExistingProductDeps = {
  async findExistingByCase(orgId, caseId) {
    return prisma.existingMortgage.findFirst({
      where: { orgId, sourceCaseId: caseId },
      select: { id: true },
    });
  },
  async createRecord(data) {
    return prisma.existingMortgage.create({
      data: data as never,
      select: { id: true },
    });
  },
  async updateRecord(id, data) {
    return prisma.existingMortgage.update({
      where: { id },
      data: data as never,
      select: { id: true },
    });
  },
};

/**
 * Upserts a structured ExistingMortgage from a case's PRD-25 `existingProduct` JSON snapshot (B24-1).
 */
export async function syncExistingMortgageFromCaseProduct(
  caseRecord: CaseExistingProductSnapshot,
  deps: BackfillCaseExistingProductDeps = defaultCaseProductSyncDeps,
) {
  const parsed = parseExistingMortgageFromCaseProduct(
    caseRecord.existingProduct,
    caseRecord.createdAt ?? new Date(),
  );
  if (!parsed) return { synced: false as const };

  const payload = {
    orgId: caseRecord.orgId,
    clientId: caseRecord.clientId,
    propertyId: caseRecord.propertyId,
    sourceCaseId: caseRecord.id,
    lenderId: parsed.lenderId ?? null,
    lenderOtherName: parsed.lenderOtherName,
    productName: parsed.productName ?? null,
    rateType: parsed.rateType,
    currentRate: parsed.currentRate ?? null,
    balance: parsed.balance ?? null,
    monthlyPayment: parsed.monthlyPayment ?? null,
    rateEndsAt: parsed.rateEndsAt ?? null,
    ercAmount: parsed.ercAmount ?? null,
    ercPct: parsed.ercPct ?? null,
    ercEndsAt: parsed.ercEndsAt ?? null,
    termEndsAt: parsed.termEndsAt ?? null,
    accountReference: parsed.accountReference ?? null,
    source: 'MANUAL' as const,
    ...(caseRecord.type === 'PRODUCT_TRANSFER' ? { workflowStatus: 'CASE_OPENED' as const } : {}),
  };

  try {
    const existing = await deps.findExistingByCase(caseRecord.orgId, caseRecord.id);
    if (existing) {
      const updated = await deps.updateRecord(existing.id, payload);
      return { synced: true as const, id: updated.id, created: false };
    }
    const created = await deps.createRecord(payload);
    return { synced: true as const, id: created.id, created: true };
  } catch (error) {
    if (isPrismaMissingColumnError(error)) {
      return { synced: false as const, skippedPreMigration: true as const };
    }
    throw error;
  }
}

/**
 * Idempotent migration backfill migrating legacy PRD-25 Case.existingProduct JSON rows
 * into the structured ExistingMortgage table (B24-1).
 */
export async function backfillExistingMortgagesFromCases(orgId?: string) {
  const cases = await prisma.case.findMany({
    where: orgId ? { orgId } : undefined,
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

  let scanned = 0;
  let upserted = 0;
  for (const c of cases) {
    if (!c.existingProduct) continue;
    scanned += 1;
    const res = await syncExistingMortgageFromCaseProduct(c);
    if (res.synced) upserted += 1;
  }

  return { scanned, upserted };
}

export function buildRateEndActor(user: {
  id?: string;
  role?: string | null;
  canViewAllClients?: boolean;
  canViewAccountDetails?: boolean;
} | null | undefined): RateEndActorContext {
  const isRestricted = user?.role === 'ADVISER' && !user.canViewAllClients;
  const hideAccountDetails = user?.role === 'ADVISER' && !user.canViewAccountDetails;
  return {
    userId: user?.id,
    role: user?.role,
    restrictToAdviserUserId: isRestricted && user?.id ? user.id : undefined,
    hideAccountDetails,
  };
}

export async function getClientExistingMortgages(
  orgId: string,
  clientId: string,
  hideAccountDetails = false,
): Promise<ExistingMortgageRecord[]> {
  try {
    const rows = await prisma.existingMortgage.findMany({
      where: { orgId, clientId },
      orderBy: [{ rateEndsAt: 'asc' }, { updatedAt: 'desc' }],
      include: MORTGAGE_INCLUDE,
    });
    return rows.map((row) =>
      serializeExistingMortgage(row as unknown as Record<string, unknown>, {
        hideAccountDetails,
      }),
    );
  } catch (error) {
    if (isPrismaMissingColumnError(error)) return [];
    throw error;
  }
}

/**
 * Rollover-safe Overview radar count (`clientRatesEnding90d`) separate from pipeline `ratesEnding90d`.
 */
export async function countClientRatesEnding90d(
  orgId: string,
  restrictToAdviserUserId?: string,
  now: Date = new Date(),
): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 90);

  try {
    return await prisma.existingMortgage.count({
      where: {
        orgId,
        workflowStatus: { not: 'DISMISSED' },
        rateEndsAt: { gte: start, lte: end },
        client: {
          status: { not: 'INACTIVE' },
          ...(restrictToAdviserUserId ? clientAssignedToAdviserWhere(restrictToAdviserUserId) : {}),
        },
      },
    });
  } catch (error) {
    if (isPrismaMissingColumnError(error)) return 0;
    throw error;
  }
}
