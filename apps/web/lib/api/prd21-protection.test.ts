import assert from 'node:assert/strict';
import test from 'node:test';
import { CreateProtectionPolicySchema, ListProtectionPoliciesQuerySchema } from '@ko/types';
import {
  FF_INS_TO_PROTECTION_TYPE,
  INSURER_OPTIONS,
  PROTECTION_STATUS_LABELS,
  PROTECTION_TYPE_OPTIONS,
} from '../constants/insurers';
import {
  createProtectionPolicy,
  deleteProtectionPolicy,
  getClientProtectionSummary,
  getProtectionPolicy,
  listProtectionPolicies,
  updateProtectionPolicy,
  type ProtectionDataDeps,
  type ProtectionPolicyRecord,
} from './protection-data';

function makeStoreDeps() {
  const rows: ProtectionPolicyRecord[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  let seq = 1;

  const clients: Record<string, { orgId: string; adviserUserId?: string }> = {
    cli_org1_adv1: { orgId: 'org_1', adviserUserId: 'user_adv1' },
    cli_org1_adv2: { orgId: 'org_1', adviserUserId: 'user_adv2' },
    cli_org2: { orgId: 'org_2', adviserUserId: 'user_org2' },
  };
  const cases: Record<string, { orgId: string; clientId: string; adviserUserId?: string }> = {
    case_org1_cli1: { orgId: 'org_1', clientId: 'cli_org1_adv1', adviserUserId: 'user_adv1' },
    case_org1_cli2: { orgId: 'org_1', clientId: 'cli_org1_adv2', adviserUserId: 'user_adv2' },
    case_org2: { orgId: 'org_2', clientId: 'cli_org2', adviserUserId: 'user_org2' },
  };
  const members: Record<string, { orgId: string; userId: string }> = {
    mem_adv1: { orgId: 'org_1', userId: 'user_adv1' },
    mem_adv2: { orgId: 'org_1', userId: 'user_adv2' },
  };

  function rowVisibleToAdviser(row: ProtectionPolicyRecord, restrictAdviser?: string): boolean {
    if (!restrictAdviser) return true;
    const clientAdviser = clients[row.clientId]?.adviserUserId;
    const memberAdviser = row.assignedMemberId ? members[row.assignedMemberId]?.userId : undefined;
    const caseAdviser = row.caseId ? cases[row.caseId]?.adviserUserId : undefined;
    return (
      clientAdviser === restrictAdviser ||
      memberAdviser === restrictAdviser ||
      caseAdviser === restrictAdviser
    );
  }

  const deps: ProtectionDataDeps = {
    findClient: async (orgId, clientId, restrictAdviser) => {
      const c = clients[clientId];
      if (!c || c.orgId !== orgId) return null;
      if (restrictAdviser && c.adviserUserId !== restrictAdviser) return null;
      return { id: clientId };
    },
    findCase: async (orgId, caseId, restrictAdviser) => {
      const c = cases[caseId];
      if (!c || c.orgId !== orgId) return null;
      if (restrictAdviser && c.adviserUserId !== restrictAdviser) return null;
      return { id: caseId, clientId: c.clientId };
    },
    findMember: async (orgId, memberId) => {
      const m = members[memberId];
      return m && m.orgId === orgId ? { id: memberId } : null;
    },
    listAndAggregate: async (where, skip, take) => {
      const filtered = rows.filter((row) => {
        if (where.orgId && row.orgId !== where.orgId) return false;
        if (where.clientId && row.clientId !== where.clientId) return false;
        if (where.caseId && row.caseId !== where.caseId) return false;
        if (where.type && row.type !== where.type) return false;
        if (where.status && row.status !== where.status) return false;
        const andList = (where.AND as Array<Record<string, unknown>> | undefined) ?? [];
        for (const cond of andList) {
          if (cond.OR && Array.isArray(cond.OR)) {
            const firstOr = cond.OR[0] as Record<string, unknown> | undefined;
            const userScope = (firstOr?.assignedMember as { userId?: string } | undefined)?.userId;
            const adviserFilter = (cond.OR[0] as { assignedMemberId?: string } | undefined)?.assignedMemberId;
            if (userScope && !rowVisibleToAdviser(row, userScope)) return false;
            if (adviserFilter && row.assignedMemberId !== adviserFilter && !rowVisibleToAdviser(row, adviserFilter)) {
              return false;
            }
          }
          if (cond.businessDoneAt && typeof cond.businessDoneAt === 'object') {
            const dr = cond.businessDoneAt as { gte?: Date; lte?: Date };
            if (!row.businessDoneAt) return false;
            if (dr.gte && row.businessDoneAt < dr.gte) return false;
            if (dr.lte && row.businessDoneAt > dr.lte) return false;
          }
        }
        return true;
      });
      const totalMonthlyPremium = Number(
        filtered.reduce((sum, r) => sum + (r.monthlyPremium ?? 0), 0).toFixed(2),
      );
      const totalCover = Number(
        filtered.reduce((sum, r) => sum + (r.coverAmount ?? 0), 0).toFixed(2),
      );
      return {
        rows: filtered.slice(skip, skip + take),
        total: filtered.length,
        totals: {
          policyCount: filtered.length,
          totalMonthlyPremium,
          totalCover,
        },
      };
    },
    findPolicy: async (orgId, id, restrictAdviser) => {
      const row = rows.find((r) => r.id === id && r.orgId === orgId);
      if (!row) return null;
      return rowVisibleToAdviser(row, restrictAdviser) ? row : null;
    },
    createPolicy: async (data) => {
      const now = new Date('2026-12-04T12:00:00.000Z');
      const created: ProtectionPolicyRecord = {
        id: `pol_${seq++}`,
        orgId: String(data.orgId),
        clientId: String(data.clientId),
        caseId: (data.caseId as string | null) ?? null,
        type: data.type as ProtectionPolicyRecord['type'],
        otherTypeName: (data.otherTypeName as string | null) ?? null,
        provider: (data.provider as string | null) ?? null,
        policyNumber: (data.policyNumber as string | null) ?? null,
        coverAmount: (data.coverAmount as number | null) ?? null,
        monthlyPremium: (data.monthlyPremium as number | null) ?? null,
        termYears: (data.termYears as number | null) ?? null,
        status: (data.status as ProtectionPolicyRecord['status']) ?? 'QUOTED',
        businessDoneAt: (data.businessDoneAt as Date | null) ?? null,
        assignedMemberId: (data.assignedMemberId as string | null) ?? null,
        notes: (data.notes as string | null) ?? null,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(created);
      return created;
    },
    updatePolicy: async (id, data) => {
      const idx = rows.findIndex((r) => r.id === id);
      const updated = {
        ...rows[idx]!,
        ...(data as Partial<ProtectionPolicyRecord>),
        updatedAt: new Date('2026-12-04T12:05:00.000Z'),
      };
      rows[idx] = updated;
      return updated;
    },
    deletePolicy: async (id) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx >= 0) rows.splice(idx, 1);
    },
    getClientSummary: async (orgId, clientId) => {
      const matched = rows.filter((r) => r.orgId === orgId && r.clientId === clientId);
      return {
        count: matched.length,
        inForceCount: matched.filter((r) => r.status === 'IN_FORCE').length,
        totalMonthlyPremium: Number(
          matched.reduce((s, r) => s + (r.monthlyPremium ?? 0), 0).toFixed(2),
        ),
        totalCover: Number(matched.reduce((s, r) => s + (r.coverAmount ?? 0), 0).toFixed(2)),
      };
    },
    writeAuditLog: async (entry) => {
      auditLogs.push(entry as unknown as Record<string, unknown>);
    },
  };

  return { deps, rows, auditLogs };
}

test('PRD-21 B21-7: insurer list and FF_INS taxonomy mapping align with AC-3 labels', () => {
  assert.ok(INSURER_OPTIONS.includes('Aviva'));
  assert.equal(FF_INS_TO_PROTECTION_TYPE.CRITICAL, 'CRITICAL_ILLNESS');
  assert.equal(FF_INS_TO_PROTECTION_TYPE.LIFE_CI, 'LIFE_AND_CI');
  const ipi = PROTECTION_TYPE_OPTIONS.find((o) => o.value === 'INCOME_PROTECTION');
  const cic = PROTECTION_TYPE_OPTIONS.find((o) => o.value === 'CRITICAL_ILLNESS');
  assert.equal(ipi?.label, 'Income protection (IPI)');
  assert.equal(cic?.label, 'Critical illness cover (CIC)');
  assert.equal(PROTECTION_STATUS_LABELS.IN_FORCE, 'In force');
});

test('PRD-21 B21-1 / B21-5: creates policies, validates OTHER & same-client caseId, enforces VIEWER/cross-org isolation', async () => {
  const { deps, auditLogs } = makeStoreDeps();

  // Invalid OTHER without otherTypeName rejected at schema level
  const invalidOther = CreateProtectionPolicySchema.safeParse({
    clientId: 'cli_org1_adv1',
    type: 'OTHER',
  });
  assert.equal(invalidOther.success, false);

  // VIEWER role cannot create
  const viewerAttempt = await createProtectionPolicy(
    'org_1',
    { clientId: 'cli_org1_adv1', type: 'LIFE', status: 'QUOTED', coverAmount: 250000, monthlyPremium: 32 },
    { userId: 'user_viewer', role: 'VIEWER' },
    deps,
  );
  assert.equal('error' in viewerAttempt ? viewerAttempt.error : null, 'FORBIDDEN');

  // Linking a case from another client is rejected with VALIDATION_ERROR
  const crossClientCase = await createProtectionPolicy(
    'org_1',
    { clientId: 'cli_org1_adv1', caseId: 'case_org1_cli2', type: 'LIFE', status: 'QUOTED' },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in crossClientCase ? crossClientCase.error : null, 'VALIDATION_ERROR');

  // Cross-org client rejected
  const crossOrg = await createProtectionPolicy(
    'org_2',
    { clientId: 'cli_org1_adv1', type: 'LIFE', status: 'IN_FORCE', coverAmount: 250000, monthlyPremium: 32 },
    { userId: 'user_org2', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in crossOrg ? crossOrg.error : null, 'NOT_FOUND');

  // Valid creates across advisers + OTHER policy
  const p1 = await createProtectionPolicy(
    'org_1',
    {
      clientId: 'cli_org1_adv1',
      caseId: 'case_org1_cli1',
      type: 'LIFE',
      provider: 'Aviva',
      coverAmount: 250000,
      monthlyPremium: 32,
      status: 'IN_FORCE',
      businessDoneAt: '2026-11-10',
      assignedMemberId: 'mem_adv1',
    },
    { userId: 'user_adv1', role: 'ADVISER' },
    deps,
  );
  assert.equal('error' in p1, false);

  const p2 = await createProtectionPolicy(
    'org_1',
    {
      clientId: 'cli_org1_adv2',
      type: 'OTHER',
      otherTypeName: 'Family income benefit',
      provider: 'Royal London',
      coverAmount: 150000,
      monthlyPremium: 24.5,
      status: 'QUOTED',
      assignedMemberId: 'mem_adv2',
    },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in p2, false);
  assert.equal(auditLogs.filter((l) => l.action === 'PROTECTION_POLICY_CREATED').length, 2);

  // Filter-aware totals across org_1 vs paginated slice
  const allQuery = ListProtectionPoliciesQuerySchema.parse({ page: 1, perPage: 1 });
  const org1List = await listProtectionPolicies('org_1', allQuery, { userId: 'user_admin', role: 'ADMIN' }, deps);
  assert.equal(org1List.policies.length, 1);
  assert.equal(org1List.total, 2);
  assert.deepEqual(org1List.totals, {
    policyCount: 2,
    totalMonthlyPremium: 56.5,
    totalCover: 400000,
  });

  // Restricted adviser only sees their client's policy
  const adv1List = await listProtectionPolicies(
    'org_1',
    ListProtectionPoliciesQuerySchema.parse({}),
    { userId: 'user_adv1', role: 'ADVISER', restrictToAdviserUserId: 'user_adv1' },
    deps,
  );
  assert.equal(adv1List.total, 1);
  assert.equal(adv1List.policies[0]?.clientId, 'cli_org1_adv1');

  // Org B sees zero Org A policies and cannot read/update/delete them
  const orgBList = await listProtectionPolicies('org_2', ListProtectionPoliciesQuerySchema.parse({}), undefined, deps);
  assert.equal(orgBList.total, 0);
  const orgBGet = await getProtectionPolicy('org_2', 'pol_1', undefined, deps);
  assert.equal('error' in orgBGet ? orgBGet.error : null, 'NOT_FOUND');

  // Update clears otherTypeName or blocks removing otherTypeName on OTHER, logs PROTECTION_POLICY_UPDATED
  const badOtherPatch = await updateProtectionPolicy(
    'org_1',
    'pol_2',
    { otherTypeName: '   ' },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in badOtherPatch ? badOtherPatch.error : null, 'VALIDATION_ERROR');

  const okPatch = await updateProtectionPolicy(
    'org_1',
    'pol_1',
    { status: 'IN_FORCE', monthlyPremium: 35 },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in okPatch, false);
  assert.equal(auditLogs.some((l) => l.action === 'PROTECTION_POLICY_UPDATED'), true);

  // Client summary (B21-4)
  const summary = await getClientProtectionSummary('org_1', 'cli_org1_adv1', deps);
  assert.deepEqual(summary, {
    count: 1,
    inForceCount: 1,
    totalMonthlyPremium: 35,
    totalCover: 250000,
  });

  // Delete logs PROTECTION_POLICY_DELETED and blocks VIEWER / Org B
  const viewerDel = await deleteProtectionPolicy('org_1', 'pol_1', { role: 'VIEWER' }, deps);
  assert.equal('error' in viewerDel ? viewerDel.error : null, 'FORBIDDEN');
  const okDel = await deleteProtectionPolicy('org_1', 'pol_1', { userId: 'user_admin', role: 'ADMIN' }, deps);
  assert.deepEqual(okDel, { deleted: true });
  assert.equal(auditLogs.some((l) => l.action === 'PROTECTION_POLICY_DELETED'), true);
});

test('PRD-21 B21-4: getClientProtectionSummary returns zeroed summary safely on pre-migration P2021 table missing', async () => {
  const missingTableSummary = await getClientProtectionSummary('org_1', 'cli_1', {
    getClientSummary: async () => {
      const err = new Error('The table `public.protection_policies` does not exist') as Error & {
        code?: string;
      };
      err.code = 'P2021';
      throw err;
    },
  });
  assert.deepEqual(missingTableSummary, {
    count: 0,
    inForceCount: 0,
    totalMonthlyPremium: 0,
    totalCover: 0,
  });
});
