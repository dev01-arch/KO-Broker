import { prisma } from '@/lib/db';
import {
  isPrismaConnectionError,
  isPrismaMissingColumnError,
} from '@/lib/api/prisma-errors';
import { clientAssignedToAdviserWhere } from '@/lib/auth/adviser-scope';
import { computeDiff, logAuditEvent } from '@/lib/compliance/audit';
import type {
  CreateProtectionPolicyInput,
  ListProtectionPoliciesQuery,
  ProtectionStatus,
  ProtectionType,
  UpdateProtectionPolicyInput,
} from '@ko/types';

export interface ProtectionPolicyRecord {
  id: string;
  orgId: string;
  clientId: string;
  caseId: string | null;
  type: ProtectionType;
  otherTypeName: string | null;
  provider: string | null;
  policyNumber: string | null;
  coverAmount: number | null;
  monthlyPremium: number | null;
  termYears: number | null;
  status: ProtectionStatus;
  businessDoneAt: Date | null;
  assignedMemberId: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  client?: {
    id: string;
    referenceNumber: string;
    firstName: string;
    lastName: string;
    companyName?: string | null;
    clientType?: string;
  };
  case?: {
    id: string;
    referenceNumber: string;
    type: string;
    stage: string;
  } | null;
  assignedMember?: {
    id: string;
    userId: string;
    firstName: string;
    lastName: string;
  } | null;
}

export interface ProtectionTotals {
  policyCount: number;
  totalMonthlyPremium: number;
  totalCover: number;
}

export interface ClientProtectionSummary {
  count: number;
  inForceCount: number;
  totalMonthlyPremium: number;
  totalCover: number;
}

export interface ProtectionActorContext {
  userId?: string;
  role?: string | null;
  restrictToAdviserUserId?: string;
}

export interface ProtectionDataDeps {
  findClient: (
    orgId: string,
    clientId: string,
    restrictToAdviserUserId?: string,
  ) => Promise<{ id: string } | null>;
  findCase: (
    orgId: string,
    caseId: string,
    restrictToAdviserUserId?: string,
  ) => Promise<{ id: string; clientId: string } | null>;
  findMember: (orgId: string, memberId: string) => Promise<{ id: string } | null>;
  listAndAggregate: (
    where: Record<string, unknown>,
    skip: number,
    take: number,
  ) => Promise<{
    rows: ProtectionPolicyRecord[];
    total: number;
    totals: ProtectionTotals;
  }>;
  findPolicy: (
    orgId: string,
    id: string,
    restrictToAdviserUserId?: string,
  ) => Promise<ProtectionPolicyRecord | null>;
  createPolicy: (data: Record<string, unknown>) => Promise<ProtectionPolicyRecord>;
  updatePolicy: (id: string, data: Record<string, unknown>) => Promise<ProtectionPolicyRecord>;
  deletePolicy: (id: string) => Promise<void>;
  getClientSummary: (orgId: string, clientId: string) => Promise<ClientProtectionSummary>;
  writeAuditLog: typeof logAuditEvent;
}

const policyInclude = {
  client: {
    select: {
      id: true,
      referenceNumber: true,
      firstName: true,
      lastName: true,
      companyName: true,
      clientType: true,
    },
  },
  case: {
    select: {
      id: true,
      referenceNumber: true,
      type: true,
      stage: true,
    },
  },
  assignedMember: {
    select: {
      id: true,
      userId: true,
      firstName: true,
      lastName: true,
    },
  },
} as const;

export function protectionAdviserScopeWhere(adviserUserId: string) {
  return {
    OR: [
      { assignedMember: { userId: adviserUserId } },
      { client: clientAssignedToAdviserWhere(adviserUserId) },
      { case: { assignedAdviserId: adviserUserId } },
    ],
  };
}

function isMissingProtectionTableError(error: unknown): boolean {
  if (isPrismaMissingColumnError(error)) return true;
  if (error && typeof error === 'object' && 'code' in error) {
    return (error as { code?: string }).code === 'P2021';
  }
  return false;
}

const defaultDeps: ProtectionDataDeps = {
  findClient: (orgId, clientId, restrictToAdviserUserId) =>
    prisma.client.findFirst({
      where: {
        id: clientId,
        orgId,
        ...(restrictToAdviserUserId ? clientAssignedToAdviserWhere(restrictToAdviserUserId) : {}),
      },
      select: { id: true },
    }),
  findCase: (orgId, caseId, restrictToAdviserUserId) =>
    prisma.case.findFirst({
      where: {
        id: caseId,
        orgId,
        ...(restrictToAdviserUserId
          ? {
              OR: [
                { assignedAdviserId: restrictToAdviserUserId },
                { client: { assignedMember: { userId: restrictToAdviserUserId } } },
              ],
            }
          : {}),
      },
      select: { id: true, clientId: true },
    }),
  findMember: (orgId, memberId) =>
    prisma.organisationMember.findFirst({
      where: { id: memberId, orgId },
      select: { id: true },
    }),
  listAndAggregate: async (where, skip, take) => {
    const [rows, agg] = await Promise.all([
      prisma.protectionPolicy.findMany({
        where: where as never,
        orderBy: [{ businessDoneAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
        include: policyInclude,
      }),
      prisma.protectionPolicy.aggregate({
        where: where as never,
        _count: { _all: true },
        _sum: { monthlyPremium: true, coverAmount: true },
      }),
    ]);
    return {
      rows: rows as ProtectionPolicyRecord[],
      total: agg._count._all,
      totals: {
        policyCount: agg._count._all,
        totalMonthlyPremium: Number((agg._sum.monthlyPremium ?? 0).toFixed(2)),
        totalCover: Number((agg._sum.coverAmount ?? 0).toFixed(2)),
      },
    };
  },
  findPolicy: (orgId, id, restrictToAdviserUserId) =>
    prisma.protectionPolicy.findFirst({
      where: {
        id,
        orgId,
        ...(restrictToAdviserUserId ? protectionAdviserScopeWhere(restrictToAdviserUserId) : {}),
      } as never,
      include: policyInclude,
    }) as Promise<ProtectionPolicyRecord | null>,
  createPolicy: (data) =>
    prisma.protectionPolicy.create({
      data: data as never,
      include: policyInclude,
    }) as Promise<ProtectionPolicyRecord>,
  updatePolicy: (id, data) =>
    prisma.protectionPolicy.update({
      where: { id },
      data: data as never,
      include: policyInclude,
    }) as Promise<ProtectionPolicyRecord>,
  deletePolicy: async (id) => {
    await prisma.protectionPolicy.delete({ where: { id } });
  },
  getClientSummary: async (orgId, clientId) => {
    const [allAgg, inForceCount] = await Promise.all([
      prisma.protectionPolicy.aggregate({
        where: { orgId, clientId },
        _count: { _all: true },
        _sum: { monthlyPremium: true, coverAmount: true },
      }),
      prisma.protectionPolicy.count({
        where: { orgId, clientId, status: 'IN_FORCE' },
      }),
    ]);
    return {
      count: allAgg._count._all,
      inForceCount,
      totalMonthlyPremium: Number((allAgg._sum.monthlyPremium ?? 0).toFixed(2)),
      totalCover: Number((allAgg._sum.coverAmount ?? 0).toFixed(2)),
    };
  },
  writeAuditLog: logAuditEvent,
};

export function serializeProtectionPolicy(row: ProtectionPolicyRecord) {
  return {
    id: row.id,
    orgId: row.orgId,
    clientId: row.clientId,
    caseId: row.caseId ?? undefined,
    type: row.type,
    otherTypeName: row.otherTypeName ?? undefined,
    provider: row.provider ?? undefined,
    policyNumber: row.policyNumber ?? undefined,
    coverAmount: row.coverAmount ?? undefined,
    monthlyPremium: row.monthlyPremium ?? undefined,
    termYears: row.termYears ?? undefined,
    status: row.status,
    businessDoneAt: row.businessDoneAt?.toISOString() ?? undefined,
    assignedMemberId: row.assignedMemberId ?? undefined,
    notes: row.notes ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(row.client
      ? {
          client: {
            id: row.client.id,
            referenceNumber: row.client.referenceNumber,
            firstName: row.client.firstName,
            lastName: row.client.lastName,
            companyName: row.client.companyName ?? undefined,
            clientType: row.client.clientType ?? undefined,
          },
        }
      : {}),
    ...(row.case
      ? {
          case: {
            id: row.case.id,
            referenceNumber: row.case.referenceNumber,
            type: row.case.type,
            stage: row.case.stage,
          },
        }
      : {}),
    ...(row.assignedMember
      ? {
          assignedMember: {
            id: row.assignedMember.id,
            userId: row.assignedMember.userId,
            firstName: row.assignedMember.firstName,
            lastName: row.assignedMember.lastName,
          },
        }
      : {}),
  };
}

export async function listProtectionPolicies(
  orgId: string,
  query: ListProtectionPoliciesQuery,
  actor?: ProtectionActorContext,
  deps: ProtectionDataDeps = defaultDeps,
) {
  const andFilters: Record<string, unknown>[] = [];
  if (actor?.restrictToAdviserUserId) {
    andFilters.push(protectionAdviserScopeWhere(actor.restrictToAdviserUserId));
  }
  if (query.adviser) {
    andFilters.push({
      OR: [
        { assignedMemberId: query.adviser },
        { assignedMember: { userId: query.adviser } },
        { case: { assignedAdviserId: query.adviser } },
      ],
    });
  }
  if (query.from || query.to) {
    const dateFilter: Record<string, Date> = {};
    if (query.from) dateFilter.gte = new Date(query.from);
    if (query.to) {
      const toDate = new Date(query.to);
      // Include full end day if midnight UTC was passed
      if (toDate.getUTCHours() === 0 && toDate.getUTCMinutes() === 0) {
        toDate.setUTCHours(23, 59, 59, 999);
      }
      dateFilter.lte = toDate;
    }
    andFilters.push({ businessDoneAt: dateFilter });
  }

  const where: Record<string, unknown> = {
    orgId,
    ...(query.clientId ? { clientId: query.clientId } : {}),
    ...(query.caseId ? { caseId: query.caseId } : {}),
    ...(query.type ? { type: query.type } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(andFilters.length > 0 ? { AND: andFilters } : {}),
  };

  const skip = (query.page - 1) * query.perPage;
  const { rows, total, totals } = await deps.listAndAggregate(where, skip, query.perPage);
  return {
    policies: rows.map(serializeProtectionPolicy),
    total,
    totals,
  };
}

export async function getProtectionPolicy(
  orgId: string,
  id: string,
  actor?: ProtectionActorContext,
  deps: ProtectionDataDeps = defaultDeps,
) {
  const row = await deps.findPolicy(orgId, id, actor?.restrictToAdviserUserId);
  if (!row) return { error: 'NOT_FOUND' as const };
  return { policy: serializeProtectionPolicy(row) };
}

export async function createProtectionPolicy(
  orgId: string,
  input: Omit<CreateProtectionPolicyInput, 'status'> & { status?: ProtectionStatus },
  actor?: ProtectionActorContext,
  deps: ProtectionDataDeps = defaultDeps,
) {
  if (actor?.role === 'VIEWER') {
    return { error: 'FORBIDDEN' as const, message: 'Viewers have read-only access.' };
  }

  if (input.type === 'OTHER' && !input.otherTypeName?.trim()) {
    return {
      error: 'VALIDATION_ERROR' as const,
      message: 'Specify the protection type when Other is selected.',
    };
  }

  const client = await deps.findClient(orgId, input.clientId, actor?.restrictToAdviserUserId);
  if (!client) {
    return { error: 'NOT_FOUND' as const, message: 'Client not found' };
  }

  if (input.caseId) {
    const caseRecord = await deps.findCase(orgId, input.caseId, actor?.restrictToAdviserUserId);
    if (!caseRecord) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Linked case was not found in this organisation.',
      };
    }
    if (caseRecord.clientId !== input.clientId) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Linked case must belong to the same client.',
      };
    }
  }

  if (input.assignedMemberId) {
    const member = await deps.findMember(orgId, input.assignedMemberId);
    if (!member) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Assigned member was not found in this organisation.',
      };
    }
  }

  const created = await deps.createPolicy({
    orgId,
    clientId: input.clientId,
    caseId: input.caseId ?? null,
    type: input.type,
    otherTypeName: input.type === 'OTHER' ? input.otherTypeName?.trim() || null : null,
    provider: input.provider?.trim() || null,
    policyNumber: input.policyNumber?.trim() || null,
    coverAmount: input.coverAmount ?? null,
    monthlyPremium: input.monthlyPremium ?? null,
    termYears: input.termYears ?? null,
    status: input.status ?? 'QUOTED',
    businessDoneAt: input.businessDoneAt ? new Date(input.businessDoneAt) : null,
    assignedMemberId: input.assignedMemberId ?? null,
    notes: input.notes?.trim() || null,
  });

  await deps.writeAuditLog({
    orgId,
    userId: actor?.userId,
    entityType: 'ProtectionPolicy',
    entityId: created.id,
    action: 'PROTECTION_POLICY_CREATED',
    diff: {
      after: {
        clientId: created.clientId,
        caseId: created.caseId,
        type: created.type,
        otherTypeName: created.otherTypeName,
        provider: created.provider,
        coverAmount: created.coverAmount,
        monthlyPremium: created.monthlyPremium,
        status: created.status,
      },
    },
  });

  return { policy: serializeProtectionPolicy(created) };
}

export async function updateProtectionPolicy(
  orgId: string,
  id: string,
  input: UpdateProtectionPolicyInput,
  actor?: ProtectionActorContext,
  deps: ProtectionDataDeps = defaultDeps,
) {
  if (actor?.role === 'VIEWER') {
    return { error: 'FORBIDDEN' as const, message: 'Viewers have read-only access.' };
  }

  const existing = await deps.findPolicy(orgId, id, actor?.restrictToAdviserUserId);
  if (!existing) {
    return { error: 'NOT_FOUND' as const, message: 'Protection policy not found' };
  }

  const nextType = input.type ?? existing.type;
  const nextOtherTypeName =
    nextType === 'OTHER'
      ? (input.otherTypeName !== undefined ? input.otherTypeName?.trim() || null : existing.otherTypeName)
      : null;

  if (nextType === 'OTHER' && !nextOtherTypeName?.trim()) {
    return {
      error: 'VALIDATION_ERROR' as const,
      message: 'Specify the protection type when Other is selected.',
    };
  }

  if (input.caseId) {
    const caseRecord = await deps.findCase(orgId, input.caseId, actor?.restrictToAdviserUserId);
    if (!caseRecord) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Linked case was not found in this organisation.',
      };
    }
    if (caseRecord.clientId !== existing.clientId) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Linked case must belong to the same client.',
      };
    }
  }

  if (input.assignedMemberId) {
    const member = await deps.findMember(orgId, input.assignedMemberId);
    if (!member) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Assigned member was not found in this organisation.',
      };
    }
  }

  const updated = await deps.updatePolicy(id, {
    ...(input.caseId !== undefined ? { caseId: input.caseId } : {}),
    ...(input.type !== undefined ? { type: input.type } : {}),
    ...(input.type !== undefined || input.otherTypeName !== undefined
      ? { otherTypeName: nextOtherTypeName }
      : {}),
    ...(input.provider !== undefined ? { provider: input.provider?.trim() || null } : {}),
    ...(input.policyNumber !== undefined ? { policyNumber: input.policyNumber?.trim() || null } : {}),
    ...(input.coverAmount !== undefined ? { coverAmount: input.coverAmount } : {}),
    ...(input.monthlyPremium !== undefined ? { monthlyPremium: input.monthlyPremium } : {}),
    ...(input.termYears !== undefined ? { termYears: input.termYears } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.businessDoneAt !== undefined
      ? { businessDoneAt: input.businessDoneAt ? new Date(input.businessDoneAt) : null }
      : {}),
    ...(input.assignedMemberId !== undefined ? { assignedMemberId: input.assignedMemberId } : {}),
    ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
  });

  await deps.writeAuditLog({
    orgId,
    userId: actor?.userId,
    entityType: 'ProtectionPolicy',
    entityId: id,
    action: 'PROTECTION_POLICY_UPDATED',
    diff: computeDiff(
      serializeProtectionPolicy(existing) as unknown as Record<string, unknown>,
      serializeProtectionPolicy(updated) as unknown as Record<string, unknown>,
    ),
  });

  return { policy: serializeProtectionPolicy(updated) };
}

export async function deleteProtectionPolicy(
  orgId: string,
  id: string,
  actor?: ProtectionActorContext,
  deps: ProtectionDataDeps = defaultDeps,
) {
  if (actor?.role === 'VIEWER') {
    return { error: 'FORBIDDEN' as const, message: 'Viewers have read-only access.' };
  }

  const existing = await deps.findPolicy(orgId, id, actor?.restrictToAdviserUserId);
  if (!existing) {
    return { error: 'NOT_FOUND' as const, message: 'Protection policy not found' };
  }

  await deps.deletePolicy(id);

  await deps.writeAuditLog({
    orgId,
    userId: actor?.userId,
    entityType: 'ProtectionPolicy',
    entityId: id,
    action: 'PROTECTION_POLICY_DELETED',
    diff: {
      before: {
        clientId: existing.clientId,
        caseId: existing.caseId,
        type: existing.type,
        provider: existing.provider,
        coverAmount: existing.coverAmount,
        monthlyPremium: existing.monthlyPremium,
        status: existing.status,
      },
    },
  });

  return { deleted: true as const };
}

/**
 * Rollover-safe helper for GET /api/clients/[id] (`PRD-21 B21-4`):
 * returns zeroed summary if `protection_policies` does not yet exist before G-DB-REVIEW deploy.
 */
export async function getClientProtectionSummary(
  orgId: string,
  clientId: string,
  deps: Pick<ProtectionDataDeps, 'getClientSummary'> = defaultDeps,
): Promise<ClientProtectionSummary> {
  try {
    return await deps.getClientSummary(orgId, clientId);
  } catch (error) {
    if (isMissingProtectionTableError(error) || isPrismaConnectionError(error)) {
      return { count: 0, inForceCount: 0, totalMonthlyPremium: 0, totalCover: 0 };
    }
    throw error;
  }
}
