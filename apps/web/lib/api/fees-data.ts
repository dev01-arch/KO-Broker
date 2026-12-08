import { prisma } from '@/lib/db';
import {
  caseAssignedToAdviserWhere,
  isRestrictedAdviser,
} from '@/lib/auth/adviser-scope';
import { logAuditEvent } from '@/lib/compliance/audit';
import {
  centsToString,
  computeCaseFeeTotals,
  defaultPayerForFeeKind,
  resolveFeeMoneyAndStatus,
  toCents,
  type FeeSummaryBreakdown,
  type FeeSummaryCaseRow,
  type FeeTotalsSummary,
} from '@/lib/cases/fee-math';
import {
  buildFeesSummaryCacheKey,
  getCachedFeesSummary,
  invalidateFeesSummaryCache,
  setCachedFeesSummary,
} from '@/lib/api/fees-summary-cache';
import type {
  CaseStage,
  CreateCaseFeeInput,
  FeeBasis,
  FeeKind,
  FeePayer,
  FeeStatus,
  FeesSummaryQuery,
  UpdateCaseFeeInput,
} from '@ko/types';

export interface FeeActorContext {
  userId?: string;
  role?: string | null;
  canViewAllClients?: boolean | null;
  canViewAccountDetails?: boolean | null;
  /** Optional explicit commission permission flag (PRD-22 B22-6 Q4). */
  canViewCommission?: boolean | null;
}

export interface FeeCaseContext {
  id: string;
  orgId: string;
  stage: CaseStage;
  loanAmount: number | null;
  selectedLender: string | null;
  selectedProduct: string | null;
  assignedAdviserId: string | null;
  client: {
    assignedMember: { userId: string } | null;
  };
  productsConsidered: Array<{ id: string; isSelected: boolean }>;
}

export interface CaseFeeRecord {
  id: string;
  orgId: string;
  caseId: string | null;
  protectionPolicyId: string | null;
  productConsideredId: string | null;
  feeKind: FeeKind;
  payer: FeePayer;
  amountExpected: string | { toString(): string };
  basis: FeeBasis;
  percent: string | { toString(): string } | null;
  status: FeeStatus;
  amountReceived: string | { toString(): string };
  receivedAt: Date | null;
  dueAt: Date | null;
  reference: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface FeesDataDeps {
  findCase: (orgId: string, caseId: string) => Promise<FeeCaseContext | null>;
  listCaseFees: (orgId: string, caseId: string) => Promise<CaseFeeRecord[]>;
  findFee: (orgId: string, caseId: string, feeId: string) => Promise<CaseFeeRecord | null>;
  createFee: (data: Record<string, unknown>) => Promise<CaseFeeRecord>;
  updateFee: (id: string, data: Record<string, unknown>) => Promise<CaseFeeRecord>;
  deleteFee: (id: string) => Promise<void>;
  querySummaryGroups: (params: {
    orgId: string;
    restrictToAdviserUserId?: string;
    adviser?: string;
    stage?: CaseStage;
    fromDate?: Date;
    toDate?: Date;
    now: Date;
  }) => Promise<{
    groups: Array<{
      feeKind: FeeKind;
      status: FeeStatus;
      caseStage: CaseStage | null;
      count: number;
      amountExpected: string;
      amountReceived: string;
    }>;
    overdueCount: number;
    caseRows?: FeeSummaryCaseRow[];
  }>;
  invalidateSummaryCache: (orgId: string) => void;
  writeAuditLog: typeof logAuditEvent;
  now: () => Date;
}

export function caseHasSelectedProductOrLender(caseRecord: FeeCaseContext): boolean {
  return Boolean(
    caseRecord.selectedLender?.trim() ||
      caseRecord.selectedProduct?.trim() ||
      caseRecord.productsConsidered.some((p) => p.isSelected),
  );
}

export function caseOwnedByAdviser(caseRecord: FeeCaseContext, userId: string): boolean {
  return (
    caseRecord.assignedAdviserId === userId ||
    caseRecord.client.assignedMember?.userId === userId
  );
}

export function assertCommissionAccess(
  actor: FeeActorContext | undefined,
  mode: 'read' | 'write',
  caseRecord?: FeeCaseContext,
): { ok: true; restrictToAdviserUserId?: string } | { ok: false; message: string } {
  if (!actor?.role) {
    return { ok: false, message: 'Commission permissions could not be verified.' };
  }
  if (actor.role === 'VIEWER') {
    return { ok: false, message: 'Viewers cannot access commission or fee records.' };
  }
  if (actor.canViewCommission === false) {
    return { ok: false, message: 'You do not have permission to view commission records.' };
  }
  if (actor.role === 'ADVISER' && actor.canViewAccountDetails === false) {
    return { ok: false, message: 'Financial account details permission is disabled for your user.' };
  }
  if (mode === 'write' && actor.role === 'COMPLIANCE') {
    return { ok: false, message: 'Compliance users have read-only access to commission fees.' };
  }

  const restricted = isRestrictedAdviser(actor);
  if (restricted && actor.userId) {
    if (caseRecord && !caseOwnedByAdviser(caseRecord, actor.userId)) {
      return {
        ok: false,
        message: 'Advisers without firm-wide client access may only access fees on their own cases.',
      };
    }
    return { ok: true, restrictToAdviserUserId: actor.userId };
  }

  return { ok: true };
}

export function serializeCaseFee(row: CaseFeeRecord) {
  return {
    id: row.id,
    orgId: row.orgId,
    caseId: row.caseId ?? undefined,
    protectionPolicyId: row.protectionPolicyId ?? undefined,
    productConsideredId: row.productConsideredId ?? undefined,
    feeKind: row.feeKind,
    payer: row.payer,
    amountExpected: centsToString(toCents(row.amountExpected)),
    basis: row.basis,
    percent: row.percent !== null && row.percent !== undefined ? row.percent.toString() : undefined,
    status: row.status,
    amountReceived: centsToString(toCents(row.amountReceived)),
    receivedAt: row.receivedAt?.toISOString() ?? undefined,
    dueAt: row.dueAt?.toISOString() ?? undefined,
    reference: row.reference ?? undefined,
    notes: row.notes ?? undefined,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const defaultDeps: FeesDataDeps = {
  now: () => new Date(),
  invalidateSummaryCache: invalidateFeesSummaryCache,
  writeAuditLog: logAuditEvent,
  findCase: (orgId, caseId) =>
    prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        id: true,
        orgId: true,
        stage: true,
        loanAmount: true,
        selectedLender: true,
        selectedProduct: true,
        assignedAdviserId: true,
        client: {
          select: {
            assignedMember: { select: { userId: true } },
          },
        },
        productsConsidered: {
          select: { id: true, isSelected: true },
        },
      },
    }) as Promise<FeeCaseContext | null>,
  listCaseFees: (orgId, caseId) =>
    prisma.caseFee.findMany({
      where: { orgId, caseId },
      orderBy: { createdAt: 'asc' },
    }) as Promise<CaseFeeRecord[]>,
  findFee: (orgId, caseId, feeId) =>
    prisma.caseFee.findFirst({
      where: { id: feeId, caseId, orgId },
    }) as Promise<CaseFeeRecord | null>,
  createFee: (data) =>
    prisma.caseFee.create({
      data: data as never,
    }) as Promise<CaseFeeRecord>,
  updateFee: (id, data) =>
    prisma.caseFee.update({
      where: { id },
      data: data as never,
    }) as Promise<CaseFeeRecord>,
  deleteFee: async (id) => {
    await prisma.caseFee.delete({ where: { id } });
  },
  querySummaryGroups: async ({
    orgId,
    restrictToAdviserUserId,
    adviser,
    stage,
    fromDate,
    toDate,
    now,
  }) => {
    const caseAndFilters: Record<string, unknown>[] = [];
    if (restrictToAdviserUserId) {
      caseAndFilters.push(caseAssignedToAdviserWhere(restrictToAdviserUserId));
    }
    if (adviser) {
      caseAndFilters.push({
        OR: [
          { assignedAdviserId: adviser },
          { client: { assignedMember: { userId: adviser } } },
        ],
      });
    }
    if (stage) {
      caseAndFilters.push({ stage });
    }

    const baseWhere: Record<string, unknown> = {
      orgId,
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
      ...(caseAndFilters.length > 0 ? { case: { AND: caseAndFilters } } : {}),
    };

    const [grouped, overdueCount, overdueCaseRows] = await Promise.all([
      prisma.caseFee.groupBy({
        by: ['feeKind', 'status', 'caseId'],
        where: baseWhere as never,
        _count: { _all: true },
        _sum: { amountExpected: true, amountReceived: true },
      }),
      prisma.caseFee.count({
        where: {
          ...baseWhere,
          status: { in: ['NOT_RECEIVED', 'PARTIALLY_RECEIVED'] },
          dueAt: { lt: now },
        } as never,
      }),
      prisma.caseFee.findMany({
        where: {
          ...baseWhere,
          caseId: { not: null },
          status: { in: ['NOT_RECEIVED', 'PARTIALLY_RECEIVED'] },
          dueAt: { lt: now },
        } as never,
        distinct: ['caseId'],
        select: { caseId: true },
      }),
    ]);

    const overdueCaseSet = new Set(
      overdueCaseRows.map((r) => r.caseId).filter((v): v is string => Boolean(v)),
    );
    const caseIds = Array.from(
      new Set(grouped.map((g) => g.caseId).filter((v): v is string => Boolean(v))),
    );
    const stageMap = new Map<string, CaseStage>();
    const caseMetaMap = new Map<
      string,
      { clientName: string; stage: CaseStage; updatedAtMs: number }
    >();
    if (caseIds.length > 0) {
      const caseMetaRows = await prisma.case.findMany({
        where: { orgId, id: { in: caseIds } },
        select: {
          id: true,
          stage: true,
          referenceNumber: true,
          updatedAt: true,
          client: {
            select: {
              clientType: true,
              companyName: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
      for (const c of caseMetaRows) {
        const stageVal = c.stage as CaseStage;
        stageMap.set(c.id, stageVal);
        const clientName =
          c.client?.clientType === 'COMPANY' && c.client.companyName?.trim()
            ? c.client.companyName.trim()
            : `${c.client?.firstName ?? ''} ${c.client?.lastName ?? ''}`.trim() ||
              c.referenceNumber ||
              c.id;
        caseMetaMap.set(c.id, {
          clientName,
          stage: stageVal,
          updatedAtMs: c.updatedAt.getTime(),
        });
      }
    }

    const perCaseAcc = new Map<
      string,
      { broker: bigint; proc: bigint; expected: bigint; received: bigint }
    >();
    for (const g of grouped) {
      if (!g.caseId || g.status === 'WRITTEN_OFF') continue;
      const exp = toCents(g._sum.amountExpected?.toString() ?? '0.00');
      const rec = toCents(g._sum.amountReceived?.toString() ?? '0.00');
      const cur = perCaseAcc.get(g.caseId) ?? {
        broker: BigInt(0),
        proc: BigInt(0),
        expected: BigInt(0),
        received: BigInt(0),
      };
      if (g.feeKind === 'BROKER_FEE') cur.broker += exp;
      else cur.proc += exp;
      cur.expected += exp;
      cur.received += rec;
      perCaseAcc.set(g.caseId, cur);
    }

    const caseRows: FeeSummaryCaseRow[] = Array.from(perCaseAcc.entries())
      .map(([caseId, acc]) => {
        const meta = caseMetaMap.get(caseId);
        let status: FeeSummaryCaseRow['status'] = 'NOT_RECEIVED';
        if (acc.expected > BigInt(0) && acc.received >= acc.expected) {
          status = 'RECEIVED';
        } else if (acc.received > BigInt(0)) {
          status = 'PART_PAID';
        } else if (overdueCaseSet.has(caseId)) {
          status = 'OVERDUE';
        }
        return {
          caseId,
          clientName: meta?.clientName ?? caseId,
          stage: meta?.stage ?? 'ENQUIRY',
          brokerFee: centsToString(acc.broker),
          procFee: centsToString(acc.proc),
          feesExpected: centsToString(acc.expected),
          receivedAmount: centsToString(acc.received),
          status,
        };
      })
      .sort(
        (a, b) =>
          (caseMetaMap.get(b.caseId)?.updatedAtMs ?? 0) -
          (caseMetaMap.get(a.caseId)?.updatedAtMs ?? 0),
      );

    const groups = grouped.map((g) => ({
      feeKind: g.feeKind as FeeKind,
      status: g.status as FeeStatus,
      caseStage: g.caseId ? (stageMap.get(g.caseId) ?? null) : null,
      count: g._count._all,
      amountExpected: g._sum.amountExpected?.toString() ?? '0.00',
      amountReceived: g._sum.amountReceived?.toString() ?? '0.00',
    }));

    return { groups, overdueCount, caseRows };
  },
};

export async function listFeesForCase(
  orgId: string,
  caseId: string,
  actor?: FeeActorContext,
  deps: FeesDataDeps = defaultDeps,
) {
  const accessCheck = assertCommissionAccess(actor, 'read');
  if (!accessCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: accessCheck.message };
  }

  const caseRecord = await deps.findCase(orgId, caseId);
  if (!caseRecord) return { error: 'NOT_FOUND' as const, message: 'Case not found' };

  const ownerCheck = assertCommissionAccess(actor, 'read', caseRecord);
  if (!ownerCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: ownerCheck.message };
  }

  const rows = await deps.listCaseFees(orgId, caseId);
  return {
    fees: rows.map(serializeCaseFee),
    totals: computeCaseFeeTotals(rows),
  };
}

export async function createFeeForCase(
  orgId: string,
  caseId: string,
  input: Omit<CreateCaseFeeInput, 'caseId' | 'basis' | 'status'> & {
    caseId?: string | null;
    basis?: FeeBasis;
    status?: FeeStatus;
  },
  actor?: FeeActorContext,
  deps: FeesDataDeps = defaultDeps,
) {
  const accessCheck = assertCommissionAccess(actor, 'write');
  if (!accessCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: accessCheck.message };
  }

  const caseRecord = await deps.findCase(orgId, caseId);
  if (!caseRecord) return { error: 'NOT_FOUND' as const, message: 'Case not found' };

  const ownerCheck = assertCommissionAccess(actor, 'write', caseRecord);
  if (!ownerCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: ownerCheck.message };
  }

  if (input.productConsideredId) {
    const productMatch = caseRecord.productsConsidered.some(
      (p) => p.id === input.productConsideredId,
    );
    if (!productMatch) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Selected productConsideredId does not belong to this case.',
      };
    }
  }

  const basis: FeeBasis = input.basis ?? 'FIXED';
  const moneyResolved = resolveFeeMoneyAndStatus({
    isUpdate: false,
    basis,
    amountExpected: input.amountExpected,
    percent: input.percent ?? null,
    loanAmount: caseRecord.loanAmount,
    requestedStatus: input.status ?? 'NOT_RECEIVED',
    amountReceived: input.amountReceived,
    requestedReceivedAt: input.receivedAt ?? null,
    nowIso: deps.now().toISOString(),
  });
  if (!moneyResolved.ok) {
    return { error: 'VALIDATION_ERROR' as const, message: moneyResolved.message };
  }

  const payer = input.payer ?? defaultPayerForFeeKind(input.feeKind);
  const warnings: string[] = [];
  if (input.feeKind === 'PROC_FEE' && !caseHasSelectedProductOrLender(caseRecord)) {
    warnings.push(
      'Procuration fee added before a lender or product is selected on this case.',
    );
  }

  const created = await deps.createFee({
    orgId,
    caseId,
    protectionPolicyId: input.protectionPolicyId ?? null,
    productConsideredId: input.productConsideredId ?? null,
    feeKind: input.feeKind,
    payer,
    basis,
    amountExpected: moneyResolved.amountExpected,
    percent: moneyResolved.percent,
    status: moneyResolved.status,
    amountReceived: moneyResolved.amountReceived,
    receivedAt: moneyResolved.receivedAt ? new Date(moneyResolved.receivedAt) : null,
    dueAt: input.dueAt ? new Date(input.dueAt) : null,
    reference: input.reference?.trim() || null,
    notes: input.notes?.trim() || null,
    createdBy: actor?.userId ?? 'system',
  });

  const allFees = await deps.listCaseFees(orgId, caseId);
  const totals: FeeTotalsSummary = computeCaseFeeTotals(allFees);
  deps.invalidateSummaryCache(orgId);

  const serialized = serializeCaseFee(created);
  await deps.writeAuditLog({
    orgId,
    userId: actor?.userId,
    entityType: 'CaseFee',
    entityId: created.id,
    action: 'CASE_FEE_CREATED',
    diff: {
      after: {
        caseId,
        feeKind: serialized.feeKind,
        payer: serialized.payer,
        basis: serialized.basis,
        percent: serialized.percent ?? null,
        amountExpected: serialized.amountExpected,
        amountReceived: serialized.amountReceived,
        status: serialized.status,
      },
    },
  });

  return {
    fee: serialized,
    totals,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export async function updateFeeForCase(
  orgId: string,
  caseId: string,
  feeId: string,
  input: UpdateCaseFeeInput,
  actor?: FeeActorContext,
  deps: FeesDataDeps = defaultDeps,
) {
  const accessCheck = assertCommissionAccess(actor, 'write');
  if (!accessCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: accessCheck.message };
  }

  const caseRecord = await deps.findCase(orgId, caseId);
  if (!caseRecord) return { error: 'NOT_FOUND' as const, message: 'Case not found' };

  const ownerCheck = assertCommissionAccess(actor, 'write', caseRecord);
  if (!ownerCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: ownerCheck.message };
  }

  const existing = await deps.findFee(orgId, caseId, feeId);
  if (!existing) return { error: 'NOT_FOUND' as const, message: 'Case fee not found' };

  if (input.productConsideredId) {
    const productMatch = caseRecord.productsConsidered.some(
      (p) => p.id === input.productConsideredId,
    );
    if (!productMatch) {
      return {
        error: 'VALIDATION_ERROR' as const,
        message: 'Selected productConsideredId does not belong to this case.',
      };
    }
  }

  const nextBasis = input.basis ?? existing.basis;
  const existingPercentStr =
    existing.percent !== null && existing.percent !== undefined ? existing.percent.toString() : null;
  const moneyResolved = resolveFeeMoneyAndStatus({
    isUpdate: true,
    basis: nextBasis,
    amountExpected:
      input.amountExpected ?? centsToString(toCents(existing.amountExpected)),
    percent: input.percent !== undefined ? input.percent : existingPercentStr,
    loanAmount: caseRecord.loanAmount,
    requestedStatus: input.status,
    existingStatus: existing.status,
    amountReceived: input.amountReceived,
    existingAmountReceived: centsToString(toCents(existing.amountReceived)),
    requestedReceivedAt: input.receivedAt,
    existingReceivedAt: existing.receivedAt?.toISOString() ?? null,
    nowIso: deps.now().toISOString(),
  });
  if (!moneyResolved.ok) {
    return { error: 'VALIDATION_ERROR' as const, message: moneyResolved.message };
  }

  const nextKind = input.feeKind ?? existing.feeKind;
  const warnings: string[] = [];
  if (nextKind === 'PROC_FEE' && !caseHasSelectedProductOrLender(caseRecord)) {
    warnings.push(
      'Procuration fee recorded before a lender or product is selected on this case.',
    );
  }

  const updated = await deps.updateFee(feeId, {
    ...(input.productConsideredId !== undefined
      ? { productConsideredId: input.productConsideredId }
      : {}),
    ...(input.feeKind !== undefined ? { feeKind: input.feeKind } : {}),
    ...(input.payer !== undefined ? { payer: input.payer } : {}),
    ...(input.basis !== undefined ? { basis: input.basis } : {}),
    amountExpected: moneyResolved.amountExpected,
    percent: moneyResolved.percent,
    status: moneyResolved.status,
    amountReceived: moneyResolved.amountReceived,
    receivedAt: moneyResolved.receivedAt ? new Date(moneyResolved.receivedAt) : null,
    ...(input.dueAt !== undefined ? { dueAt: input.dueAt ? new Date(input.dueAt) : null } : {}),
    ...(input.reference !== undefined ? { reference: input.reference?.trim() || null } : {}),
    ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
  });

  const allFees = await deps.listCaseFees(orgId, caseId);
  const totals = computeCaseFeeTotals(allFees);
  deps.invalidateSummaryCache(orgId);

  const beforeSerialized = serializeCaseFee(existing);
  const afterSerialized = serializeCaseFee(updated);

  await deps.writeAuditLog({
    orgId,
    userId: actor?.userId,
    entityType: 'CaseFee',
    entityId: feeId,
    action: 'CASE_FEE_UPDATED',
    diff: {
      before: {
        amountExpected: beforeSerialized.amountExpected,
        amountReceived: beforeSerialized.amountReceived,
        status: beforeSerialized.status,
        feeKind: beforeSerialized.feeKind,
      },
      after: {
        amountExpected: afterSerialized.amountExpected,
        amountReceived: afterSerialized.amountReceived,
        status: afterSerialized.status,
        feeKind: afterSerialized.feeKind,
      },
    },
  });

  return {
    fee: afterSerialized,
    totals,
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * Deletes an unpaid draft fee line cleanly, or marks paid/part-paid lines as `WRITTEN_OFF`
 * per HoE Decision D6 so financial history is never lost without trace.
 */
export async function deleteFeeForCase(
  orgId: string,
  caseId: string,
  feeId: string,
  actor?: FeeActorContext,
  deps: FeesDataDeps = defaultDeps,
) {
  const accessCheck = assertCommissionAccess(actor, 'write');
  if (!accessCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: accessCheck.message };
  }

  const caseRecord = await deps.findCase(orgId, caseId);
  if (!caseRecord) return { error: 'NOT_FOUND' as const, message: 'Case not found' };

  const ownerCheck = assertCommissionAccess(actor, 'write', caseRecord);
  if (!ownerCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: ownerCheck.message };
  }

  const existing = await deps.findFee(orgId, caseId, feeId);
  if (!existing) return { error: 'NOT_FOUND' as const, message: 'Case fee not found' };

  const beforeSerialized = serializeCaseFee(existing);
  const isUnpaidDraft =
    existing.status === 'NOT_RECEIVED' && toCents(existing.amountReceived) === BigInt(0);

  if (isUnpaidDraft) {
    await deps.deleteFee(feeId);
    const remaining = await deps.listCaseFees(orgId, caseId);
    const totals = computeCaseFeeTotals(remaining);
    deps.invalidateSummaryCache(orgId);

    await deps.writeAuditLog({
      orgId,
      userId: actor?.userId,
      entityType: 'CaseFee',
      entityId: feeId,
      action: 'CASE_FEE_DELETED',
      diff: {
        before: {
          caseId,
          feeKind: beforeSerialized.feeKind,
          amountExpected: beforeSerialized.amountExpected,
          amountReceived: beforeSerialized.amountReceived,
          status: beforeSerialized.status,
        },
      },
    });

    return { deleted: true, writtenOff: false, totals };
  }

  const updated =
    existing.status === 'WRITTEN_OFF'
      ? existing
      : await deps.updateFee(feeId, { status: 'WRITTEN_OFF' });
  const remaining = await deps.listCaseFees(orgId, caseId);
  const totals = computeCaseFeeTotals(remaining);
  deps.invalidateSummaryCache(orgId);

  if (existing.status !== 'WRITTEN_OFF') {
    const afterSerialized = serializeCaseFee(updated);
    await deps.writeAuditLog({
      orgId,
      userId: actor?.userId,
      entityType: 'CaseFee',
      entityId: feeId,
      action: 'CASE_FEE_WRITTEN_OFF',
      diff: {
        before: {
          amountExpected: beforeSerialized.amountExpected,
          amountReceived: beforeSerialized.amountReceived,
          status: beforeSerialized.status,
        },
        after: {
          amountExpected: afterSerialized.amountExpected,
          amountReceived: afterSerialized.amountReceived,
          status: afterSerialized.status,
        },
      },
    });
  }

  return {
    deleted: false,
    writtenOff: true,
    fee: serializeCaseFee(updated),
    totals,
  };
}

export async function getFeesSummary(
  orgId: string,
  query: FeesSummaryQuery,
  actor?: FeeActorContext,
  deps: FeesDataDeps = defaultDeps,
): Promise<{ summary: FeeSummaryBreakdown; cached: boolean } | { error: 'FORBIDDEN'; message: string }> {
  const accessCheck = assertCommissionAccess(actor, 'read');
  if (!accessCheck.ok) {
    return { error: 'FORBIDDEN' as const, message: accessCheck.message };
  }

  const now = deps.now();
  const cacheKey = buildFeesSummaryCacheKey(orgId, {
    scopeUserId: accessCheck.restrictToAdviserUserId,
    from: query.from ?? undefined,
    to: query.to ?? undefined,
    adviser: query.adviser,
    stage: query.stage,
  });

  const cached = getCachedFeesSummary(cacheKey, now.getTime());
  if (cached) {
    return { summary: cached, cached: true };
  }

  const fromDate = query.from ? new Date(query.from) : undefined;
  let toDate: Date | undefined;
  if (query.to) {
    toDate = new Date(query.to);
    if (toDate.getUTCHours() === 0 && toDate.getUTCMinutes() === 0) {
      toDate.setUTCHours(23, 59, 59, 999);
    }
  }

  const { groups, overdueCount, caseRows } = await deps.querySummaryGroups({
    orgId,
    restrictToAdviserUserId: accessCheck.restrictToAdviserUserId,
    adviser: query.adviser,
    stage: query.stage,
    fromDate,
    toDate,
    now,
  });

  const zero = BigInt(0);
  const byKindAcc: Record<FeeKind, { count: number; exp: bigint; rec: bigint; out: bigint }> = {
    BROKER_FEE: { count: 0, exp: zero, rec: zero, out: zero },
    PROC_FEE: { count: 0, exp: zero, rec: zero, out: zero },
  };
  const byStatusAcc: Record<FeeStatus, { count: number; exp: bigint; rec: bigint }> = {
    NOT_RECEIVED: { count: 0, exp: zero, rec: zero },
    PARTIALLY_RECEIVED: { count: 0, exp: zero, rec: zero },
    RECEIVED: { count: 0, exp: zero, rec: zero },
    WRITTEN_OFF: { count: 0, exp: zero, rec: zero },
  };
  const byStageAcc: Partial<Record<CaseStage, { count: number; exp: bigint; rec: bigint; out: bigint }>> = {};

  let expectedTotal = zero;
  let receivedTotal = zero;
  let outstandingTotal = zero;
  let writtenOffTotal = zero;

  for (const g of groups) {
    const exp = toCents(g.amountExpected);
    const rec = toCents(g.amountReceived);
    const rem = exp - rec > zero ? exp - rec : zero;

    byStatusAcc[g.status].count += g.count;
    byStatusAcc[g.status].exp += exp;
    byStatusAcc[g.status].rec += rec;

    if (g.status === 'WRITTEN_OFF') {
      writtenOffTotal += rem;
      continue;
    }

    expectedTotal += exp;
    receivedTotal += rec;
    outstandingTotal += rem;

    byKindAcc[g.feeKind].count += g.count;
    byKindAcc[g.feeKind].exp += exp;
    byKindAcc[g.feeKind].rec += rec;
    byKindAcc[g.feeKind].out += rem;

    if (g.caseStage) {
      const s = byStageAcc[g.caseStage] ?? { count: 0, exp: zero, rec: zero, out: zero };
      s.count += g.count;
      s.exp += exp;
      s.rec += rec;
      s.out += rem;
      byStageAcc[g.caseStage] = s;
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

  const summary: FeeSummaryBreakdown = {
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
    ...(caseRows ? { cases: caseRows } : {}),
  };

  setCachedFeesSummary(cacheKey, summary, undefined, now.getTime());
  return { summary, cached: false };
}
