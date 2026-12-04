import assert from 'node:assert/strict';
import test from 'node:test';
import { CreateCaseFeeForCaseSchema } from '@ko/types';
import {
  aggregatePipelineFeeSummary,
  centsToString,
  computePercentOfLoanAmount,
  defaultPayerForFeeKind,
  resolveFeeMoneyAndStatus,
  subtractMoneyStrings,
  sumMoneyStrings,
  toCents,
} from '../cases/fee-math';
import {
  createFeeForCase,
  deleteFeeForCase,
  getFeesSummary,
  listFeesForCase,
  updateFeeForCase,
  type CaseFeeRecord,
  type FeeCaseContext,
  type FeesDataDeps,
} from './fees-data';
import { invalidateFeesSummaryCache } from './fees-summary-cache';

function makeFeeStoreDeps() {
  invalidateFeesSummaryCache();
  const cases: Record<string, FeeCaseContext> = {
    case_adv1_no_lender: {
      id: 'case_adv1_no_lender',
      orgId: 'org_1',
      stage: 'RESEARCH',
      loanAmount: 270000,
      selectedLender: null,
      selectedProduct: null,
      assignedAdviserId: 'user_adv1',
      client: { assignedMember: { userId: 'user_adv1' } },
      productsConsidered: [],
    },
    case_adv2_selected: {
      id: 'case_adv2_selected',
      orgId: 'org_1',
      stage: 'OFFER',
      loanAmount: 315000,
      selectedLender: 'Nationwide',
      selectedProduct: '5yr Fix',
      assignedAdviserId: 'user_adv2',
      client: { assignedMember: { userId: 'user_adv2' } },
      productsConsidered: [{ id: 'prod_nw_1', isSelected: true }],
    },
    case_org2: {
      id: 'case_org2',
      orgId: 'org_2',
      stage: 'ENQUIRY',
      loanAmount: 180000,
      selectedLender: null,
      selectedProduct: null,
      assignedAdviserId: 'user_org2',
      client: { assignedMember: null },
      productsConsidered: [],
    },
  };

  const rows: CaseFeeRecord[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  let seq = 1;
  let nowIso = '2026-12-04T12:00:00.000Z';

  const deps: FeesDataDeps = {
    now: () => new Date(nowIso),
    invalidateSummaryCache: (orgId) => invalidateFeesSummaryCache(orgId),
    writeAuditLog: async (entry) => {
      auditLogs.push(entry as unknown as Record<string, unknown>);
    },
    findCase: async (orgId, caseId) => {
      const c = cases[caseId];
      return c && c.orgId === orgId ? c : null;
    },
    listCaseFees: async (orgId, caseId) =>
      rows.filter((r) => r.orgId === orgId && r.caseId === caseId),
    findFee: async (orgId, caseId, feeId) =>
      rows.find((r) => r.id === feeId && r.caseId === caseId && r.orgId === orgId) ?? null,
    createFee: async (data) => {
      const now = new Date(nowIso);
      const rec: CaseFeeRecord = {
        id: `fee_${seq++}`,
        orgId: String(data.orgId),
        caseId: (data.caseId as string | null) ?? null,
        protectionPolicyId: (data.protectionPolicyId as string | null) ?? null,
        productConsideredId: (data.productConsideredId as string | null) ?? null,
        feeKind: data.feeKind as CaseFeeRecord['feeKind'],
        payer: data.payer as CaseFeeRecord['payer'],
        basis: data.basis as CaseFeeRecord['basis'],
        amountExpected: String(data.amountExpected),
        percent: data.percent !== null && data.percent !== undefined ? String(data.percent) : null,
        status: data.status as CaseFeeRecord['status'],
        amountReceived: String(data.amountReceived),
        receivedAt: (data.receivedAt as Date | null) ?? null,
        dueAt: (data.dueAt as Date | null) ?? null,
        reference: (data.reference as string | null) ?? null,
        notes: (data.notes as string | null) ?? null,
        createdBy: String(data.createdBy ?? 'user_1'),
        createdAt: now,
        updatedAt: now,
      };
      rows.push(rec);
      return rec;
    },
    updateFee: async (id, data) => {
      const idx = rows.findIndex((r) => r.id === id);
      const current = rows[idx]!;
      const updated: CaseFeeRecord = {
        ...current,
        ...(data as Partial<CaseFeeRecord>),
        amountExpected:
          data.amountExpected !== undefined ? String(data.amountExpected) : current.amountExpected,
        amountReceived:
          data.amountReceived !== undefined ? String(data.amountReceived) : current.amountReceived,
        percent:
          data.percent !== undefined
            ? data.percent === null
              ? null
              : String(data.percent)
            : current.percent,
        updatedAt: new Date(nowIso),
      };
      rows[idx] = updated;
      return updated;
    },
    deleteFee: async (id) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx >= 0) rows.splice(idx, 1);
    },
    querySummaryGroups: async ({ orgId, restrictToAdviserUserId, adviser, stage, now }) => {
      const filtered = rows.filter((r) => {
        if (r.orgId !== orgId) return false;
        const c = r.caseId ? cases[r.caseId] : undefined;
        if (restrictToAdviserUserId && (!c || c.assignedAdviserId !== restrictToAdviserUserId)) {
          return false;
        }
        if (adviser && (!c || c.assignedAdviserId !== adviser)) return false;
        if (stage && (!c || c.stage !== stage)) return false;
        return true;
      });
      const summary = aggregatePipelineFeeSummary(
        filtered.map((r) => ({
          feeKind: r.feeKind,
          status: r.status,
          amountExpected: r.amountExpected,
          amountReceived: r.amountReceived,
          dueAt: r.dueAt,
          caseStage: r.caseId ? cases[r.caseId]?.stage ?? null : null,
        })),
        now.getTime(),
      );
      const groups = filtered.map((r) => ({
        feeKind: r.feeKind,
        status: r.status,
        caseStage: r.caseId ? cases[r.caseId]?.stage ?? null : null,
        count: 1,
        amountExpected: String(r.amountExpected),
        amountReceived: String(r.amountReceived),
      }));
      return { groups, overdueCount: summary.overdueCount };
    },
  };

  return { deps, rows, auditLogs, setNow: (iso: string) => { nowIso = iso; } };
}

test('PRD-22 B22-3 / AC-4: zero-float Decimal math computes exact amounts and rejects invalid transitions', () => {
  assert.equal(computePercentOfLoanAmount(270000, '0.35'), '945.00');
  assert.equal(computePercentOfLoanAmount('315000.00', '0.3500'), '1102.50');
  assert.equal(sumMoneyStrings(['0.10', '0.20', '495.00']), '495.30');
  assert.equal(subtractMoneyStrings('695.00', '350.00'), '345.00');
  assert.equal(centsToString(toCents('1234.50')), '1234.50');

  assert.equal(defaultPayerForFeeKind('BROKER_FEE'), 'CLIENT');
  assert.equal(defaultPayerForFeeKind('PROC_FEE'), 'LENDER');

  // Negative rejected
  const neg = CreateCaseFeeForCaseSchema.safeParse({
    feeKind: 'BROKER_FEE',
    basis: 'FIXED',
    amountExpected: -50,
  });
  assert.equal(neg.success, false);

  // NOT_RECEIVED with positive received rejected
  const conflict = resolveFeeMoneyAndStatus({
    isUpdate: false,
    basis: 'FIXED',
    amountExpected: '495.00',
    requestedStatus: 'NOT_RECEIVED',
    amountReceived: '100.00',
  });
  assert.equal(conflict.ok, false);

  // RECEIVED with omitted amountReceived auto-populates full expected + receivedAt
  const autoReceived = resolveFeeMoneyAndStatus({
    isUpdate: false,
    basis: 'FIXED',
    amountExpected: '495.00',
    requestedStatus: 'RECEIVED',
    nowIso: '2026-11-28T00:00:00.000Z',
  });
  assert.equal(autoReceived.ok, true);
  if (autoReceived.ok) {
    assert.equal(autoReceived.amountReceived, '495.00');
    assert.equal(autoReceived.receivedAt, '2026-11-28T00:00:00.000Z');
  }
});

test('PRD-22 B22-2 / B22-4 / B22-5 / B22-7: creates fees, warns on early PROC_FEE, computes chip totals, hard-deletes drafts & writes off paid fees', async () => {
  const { deps, auditLogs } = makeFeeStoreDeps();

  // 1) Percent-of-loan PROC_FEE before lender selection emits soft warning (succeeds cleanly)
  const procOut = await createFeeForCase(
    'org_1',
    'case_adv1_no_lender',
    { feeKind: 'PROC_FEE', basis: 'PERCENT_OF_LOAN', percent: '0.35' },
    { userId: 'user_adv1', role: 'ADVISER', canViewAllClients: false, canViewAccountDetails: true },
    deps,
  );
  assert.equal('error' in procOut, false);
  if (!('error' in procOut)) {
    assert.equal(procOut.fee.payer, 'LENDER');
    assert.equal(procOut.fee.amountExpected, '945.00');
    assert.equal(procOut.warnings?.length, 1);
    assert.equal(procOut.totals.expectedTotal, '945.00');
  }

  // 2) Add BROKER_FEE £495 and mark paid £200 (PARTIALLY_RECEIVED) -> totals update
  const brokerOut = await createFeeForCase(
    'org_1',
    'case_adv1_no_lender',
    { feeKind: 'BROKER_FEE', basis: 'FIXED', amountExpected: '495.00' },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in brokerOut, false);
  if (!('error' in brokerOut)) {
    assert.equal(brokerOut.fee.payer, 'CLIENT');
    assert.equal(brokerOut.totals.expectedTotal, '1440.00');
    assert.equal(brokerOut.totals.outstandingTotal, '1440.00');
  }

  // 3) Hard delete unpaid draft fee_1 (PROC_FEE 945.00 NOT_RECEIVED)
  const hardDel = await deleteFeeForCase(
    'org_1',
    'case_adv1_no_lender',
    'fee_1',
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in hardDel, false);
  if (!('error' in hardDel)) {
    assert.equal(hardDel.deleted, true);
    assert.equal(hardDel.writtenOff, false);
    assert.equal(hardDel.totals.expectedTotal, '495.00');
  }
  assert.equal(auditLogs.some((l) => l.action === 'CASE_FEE_DELETED'), true);

  // 4) Update fee_2 with partial payment £200 -> delete performs soft WRITTEN_OFF preserving history
  const partPaid = await updateFeeForCase(
    'org_1',
    'case_adv1_no_lender',
    'fee_2',
    { amountReceived: '200.00' },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in partPaid, false);
  if (!('error' in partPaid)) {
    assert.equal(partPaid.fee.status, 'PARTIALLY_RECEIVED');
    assert.equal(partPaid.totals.receivedTotal, '200.00');
    assert.equal(partPaid.totals.outstandingTotal, '295.00');
  }

  const softWo = await deleteFeeForCase(
    'org_1',
    'case_adv1_no_lender',
    'fee_2',
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );
  assert.equal('error' in softWo, false);
  if (!('error' in softWo)) {
    assert.equal(softWo.deleted, false);
    assert.equal(softWo.writtenOff, true);
    assert.equal(softWo.fee?.status, 'WRITTEN_OFF');
    assert.equal(softWo.totals.writtenOffTotal, '295.00');
  }
  assert.equal(auditLogs.some((l) => l.action === 'CASE_FEE_WRITTEN_OFF'), true);
});

test('PRD-22 B22-6 / AC-5 / AC-6: permissions matrix (ADMIN / ADVISER / restricted ADVISER / COMPLIANCE / VIEWER / Org B)', async () => {
  const { deps } = makeFeeStoreDeps();
  await createFeeForCase(
    'org_1',
    'case_adv2_selected',
    { feeKind: 'BROKER_FEE', basis: 'FIXED', amountExpected: '495.00' },
    { userId: 'user_admin', role: 'ADMIN' },
    deps,
  );

  // VIEWER blocked on read, write, and summary
  assert.equal(
    (await listFeesForCase('org_1', 'case_adv2_selected', { userId: 'v1', role: 'VIEWER' }, deps)).error,
    'FORBIDDEN',
  );
  assert.equal(
    (
      await createFeeForCase(
        'org_1',
        'case_adv2_selected',
        { feeKind: 'BROKER_FEE', basis: 'FIXED', amountExpected: '100.00' },
        { userId: 'v1', role: 'VIEWER' },
        deps,
      )
    ).error,
    'FORBIDDEN',
  );
  assert.equal(
    (await getFeesSummary('org_1', {}, { userId: 'v1', role: 'VIEWER' }, deps)).error,
    'FORBIDDEN',
  );

  // Optional canViewCommission=false & canViewAccountDetails=false blocked
  assert.equal(
    (
      await listFeesForCase(
        'org_1',
        'case_adv2_selected',
        { userId: 'user_adv2', role: 'ADVISER', canViewAllClients: true, canViewCommission: false },
        deps,
      )
    ).error,
    'FORBIDDEN',
  );
  assert.equal(
    (
      await listFeesForCase(
        'org_1',
        'case_adv2_selected',
        { userId: 'user_adv2', role: 'ADVISER', canViewAllClients: true, canViewAccountDetails: false },
        deps,
      )
    ).error,
    'FORBIDDEN',
  );

  // Restricted adviser can see own case (adv1) but gets 403 on adv2's case
  assert.equal(
    (
      await listFeesForCase(
        'org_1',
        'case_adv2_selected',
        { userId: 'user_adv1', role: 'ADVISER', canViewAllClients: false, canViewAccountDetails: true },
        deps,
      )
    ).error,
    'FORBIDDEN',
  );

  // COMPLIANCE can read, cannot write (403)
  const compRead = await listFeesForCase(
    'org_1',
    'case_adv2_selected',
    { userId: 'comp_1', role: 'COMPLIANCE' },
    deps,
  );
  assert.equal('error' in compRead, false);
  assert.equal(
    (
      await createFeeForCase(
        'org_1',
        'case_adv2_selected',
        { feeKind: 'BROKER_FEE', basis: 'FIXED', amountExpected: '100.00' },
        { userId: 'comp_1', role: 'COMPLIANCE' },
        deps,
      )
    ).error,
    'FORBIDDEN',
  );

  // Cross-org isolation: Org B gets NOT_FOUND on Org A case
  const orgBRead = await listFeesForCase('org_2', 'case_adv2_selected', { userId: 'u2', role: 'ADMIN' }, deps);
  assert.equal('error' in orgBRead ? orgBRead.error : null, 'NOT_FOUND');
});

test('PRD-22 B22-8 / B22-9 / AC-3 / AC-7: summary reconciles against all 7 seeded fees, caches/invalidates cleanly, and handles 5,000 rows < 500ms', async () => {
  // Exact 7 CaseFee rows from packages/db/prisma/seed.ts (seed_fee_1..seed_fee_7)
  const seedRows = [
    { feeKind: 'BROKER_FEE' as const, status: 'RECEIVED' as const, amountExpected: '495.00', amountReceived: '495.00', dueAt: '2026-11-05T00:00:00.000Z', caseStage: 'COMPLETION' as const },
    { feeKind: 'PROC_FEE' as const, status: 'NOT_RECEIVED' as const, amountExpected: '1102.50', amountReceived: '0.00', dueAt: '2026-12-20T00:00:00.000Z', caseStage: 'OFFER' as const },
    { feeKind: 'BROKER_FEE' as const, status: 'PARTIALLY_RECEIVED' as const, amountExpected: '695.00', amountReceived: '350.00', dueAt: '2026-12-10T00:00:00.000Z', caseStage: 'DIP' as const },
    { feeKind: 'BROKER_FEE' as const, status: 'WRITTEN_OFF' as const, amountExpected: '595.00', amountReceived: '0.00', dueAt: '2026-10-20T00:00:00.000Z', caseStage: 'RESEARCH' as const },
    { feeKind: 'PROC_FEE' as const, status: 'RECEIVED' as const, amountExpected: '945.00', amountReceived: '945.00', dueAt: '2026-11-28T00:00:00.000Z', caseStage: 'COMPLETION' as const },
    { feeKind: 'BROKER_FEE' as const, status: 'NOT_RECEIVED' as const, amountExpected: '395.00', amountReceived: '0.00', dueAt: '2026-11-25T00:00:00.000Z', caseStage: 'FACT_FIND' as const },
    { feeKind: 'BROKER_FEE' as const, status: 'PARTIALLY_RECEIVED' as const, amountExpected: '795.00', amountReceived: '200.00', dueAt: '2027-01-15T00:00:00.000Z', caseStage: 'RESEARCH' as const },
  ];

  const reconciled = aggregatePipelineFeeSummary(
    seedRows,
    Date.parse('2026-12-04T00:00:00.000Z'),
  );
  // Active expected: 495 + 1102.50 + 695 + 945 + 395 + 795 = 4427.50
  // Received: 495 + 0 + 350 + 945 + 0 + 200 = 1990.00
  // Outstanding: 0 + 1102.50 + 345 + 0 + 395 + 595 = 2437.50
  // Identity: 1990.00 + 2437.50 === 4427.50; WrittenOff: 595.00
  assert.equal(reconciled.expectedTotal, '4427.50');
  assert.equal(reconciled.receivedTotal, '1990.00');
  assert.equal(reconciled.outstandingTotal, '2437.50');
  assert.equal(
    sumMoneyStrings([reconciled.receivedTotal, reconciled.outstandingTotal]),
    reconciled.expectedTotal,
  );
  assert.equal(reconciled.writtenOffTotal, '595.00');
  assert.equal(reconciled.overdueCount, 1, 'seed_fee_6 (due 2026-11-25) is overdue; seed_fee_4 is WRITTEN_OFF');

  // Cache hit & invalidation on fee write
  const { deps } = makeFeeStoreDeps();
  const s1 = await getFeesSummary('org_1', {}, { userId: 'u_admin', role: 'ADMIN' }, deps);
  assert.equal('error' in s1, false);
  if (!('error' in s1)) assert.equal(s1.cached, false);

  const s2 = await getFeesSummary('org_1', {}, { userId: 'u_admin', role: 'ADMIN' }, deps);
  assert.equal('error' in s2, false);
  if (!('error' in s2)) assert.equal(s2.cached, true);

  await createFeeForCase(
    'org_1',
    'case_adv2_selected',
    { feeKind: 'BROKER_FEE', basis: 'FIXED', amountExpected: '495.00' },
    { userId: 'u_admin', role: 'ADMIN' },
    deps,
  );
  const s3 = await getFeesSummary('org_1', {}, { userId: 'u_admin', role: 'ADMIN' }, deps);
  assert.equal('error' in s3, false);
  if (!('error' in s3)) {
    assert.equal(s3.cached, false);
    assert.equal(s3.summary.expectedTotal, '495.00');
  }

  // Performance budget check (AC-7: < 500ms across 5,000 cases / fee rows)
  const manyRows = Array.from({ length: 5000 }, (_, i) => ({
    feeKind: i % 2 === 0 ? ('BROKER_FEE' as const) : ('PROC_FEE' as const),
    status: i % 3 === 0 ? ('RECEIVED' as const) : ('NOT_RECEIVED' as const),
    amountExpected: '500.00',
    amountReceived: i % 3 === 0 ? '500.00' : '0.00',
    dueAt: '2026-11-01T00:00:00.000Z',
    caseStage: 'RESEARCH' as const,
  }));
  const t0 = performance.now();
  const perfOut = aggregatePipelineFeeSummary(manyRows, Date.parse('2026-12-04T00:00:00.000Z'));
  const elapsedMs = performance.now() - t0;
  assert.equal(perfOut.expectedTotal, '2500000.00');
  assert.ok(elapsedMs < 500, `Expected < 500ms for 5,000 rows, took ${elapsedMs.toFixed(1)}ms`);
});
