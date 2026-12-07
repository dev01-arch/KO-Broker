import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import {
  computeDaysRemainingUtc,
  getRateEndCountdownTone,
  parseExistingMortgageFromCaseProduct,
  parseExistingMortgageFromFactFind,
  parseRateEndSettings,
  pickThresholdForDaysRemaining,
  runRateEndAlerts,
  type RateEndAlertCandidate,
} from './rate-end-alerts';
import {
  createExistingMortgageForOrg,
  listRateEndsForOrg,
  recordExistingMortgageOnCaseCompletion,
  syncExistingMortgageFromCaseProduct,
  updateExistingMortgageForOrg,
  type RateEndsDataDeps,
} from '../api/rate-ends-data';
import { authorizeCronRequest } from '../../app/api/cron/rate-end-alerts/route';

function utcDateOffset(base: Date, days: number): Date {
  return new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + days),
  );
}

test('PRD-24 §4 / §6: UTC day boundary maths, tones, settings parsing, and FactFind JSON mapping', () => {
  const now = new Date('2026-12-07T23:55:00.000Z');
  assert.equal(computeDaysRemainingUtc(new Date('2027-03-02T00:00:00.000Z'), now), 85);
  assert.equal(computeDaysRemainingUtc(new Date('2026-12-07T01:00:00.000Z'), now), 0);

  assert.equal(getRateEndCountdownTone(29), 'red');
  assert.equal(getRateEndCountdownTone(30), 'red');
  assert.equal(getRateEndCountdownTone(74), 'amber');
  assert.equal(getRateEndCountdownTone(91), 'normal');
  assert.equal(getRateEndCountdownTone(null), 'none');

  assert.equal(pickThresholdForDaysRemaining(175, [180, 90, 30]), 180);
  assert.equal(pickThresholdForDaysRemaining(85, [180, 90, 30]), 90);
  assert.equal(pickThresholdForDaysRemaining(29, [180, 90, 30]), 30);
  assert.equal(pickThresholdForDaysRemaining(-1, [180, 90, 30]), null);

  assert.deepEqual(parseRateEndSettings(null), {
    leadDays: [180, 90, 30],
    emailEnabled: false,
  });

  const parsed = parseExistingMortgageFromFactFind({
    hasExistingMortgage: true,
    lenderName: 'Halifax',
    accountNumber: '12345678',
    balance: '£245,000',
    monthlyPayment: 1320.5,
    rate: '4.49%',
    rateType: '2yr fixed',
    productEndDate: '2027-03-31',
    ercUntil: '2027-03-31',
  });
  assert.ok(parsed);
  assert.equal(parsed.lenderOtherName, 'Halifax');
  assert.equal(parsed.balance, '245000.00');
  assert.equal(parsed.monthlyPayment, '1320.50');
  assert.equal(parsed.currentRate, 4.49);
  assert.equal(parsed.rateType, 'FIXED');
  assert.equal(parsed.rateEndsAt?.toISOString().slice(0, 10), '2027-03-31');

  assert.equal(parseExistingMortgageFromFactFind({ hasExistingMortgage: false }), null);
});

test('PRD-24 AC-1 / AC-2: 85d fires one 90-day alert idempotently, 30-day fires later, dismissed/inactive/referred/open-PT suppressed', async () => {
  const baseNow = new Date('2026-12-07T06:00:00.000Z');
  const firedByMortgage = new Map<string, Set<number>>([
    ['em_85d', new Set()],
    ['em_dismissed', new Set()],
    ['em_inactive', new Set()],
    ['em_referred', new Set()],
    ['em_open_pt', new Set()],
  ]);
  const sentMessages: Array<{
    existingMortgageId: string;
    thresholdDays: number;
    recipientUserId: string;
    subject: string;
  }> = [];

  const makeCandidate = (
    id: string,
    daysAway: number,
    overrides?: Partial<RateEndAlertCandidate> & {
      clientOverrides?: Partial<RateEndAlertCandidate['client']>;
    },
  ): RateEndAlertCandidate => ({
    id,
    orgId: 'org_a',
    clientId: `cli_${id}`,
    lenderName: 'Nationwide',
    productName: '5yr Fix',
    rateType: 'FIXED',
    rateEndsAt: utcDateOffset(baseNow, daysAway),
    workflowStatus: overrides?.workflowStatus ?? 'NOT_CONTACTED',
    firedThresholds: Array.from(firedByMortgage.get(id) ?? []),
    client: {
      id: `cli_${id}`,
      firstName: 'Alex',
      lastName: 'Morgan',
      status: 'ACTIVE',
      isReferred: false,
      hasOpenRemortgageOrTransfer: false,
      assignedMember: {
        id: 'mem_1',
        userId: 'usr_adviser_1',
        firstName: 'Sam',
        lastName: 'Adviser',
        email: 'sam@ko.test',
      },
      ...overrides?.clientOverrides,
    },
  });

  const deps = {
    listOrgs: async () => [
      {
        id: 'org_a',
        name: 'KO Brokers',
        settings: { leadDays: [180, 90, 30], emailEnabled: false },
        fallbackAdmin: { userId: 'usr_admin', email: 'admin@ko.test', name: 'Admin' },
      },
    ],
    listCandidates: async () => [
      makeCandidate('em_85d', 85),
      makeCandidate('em_dismissed', 60, { workflowStatus: 'DISMISSED' }),
      makeCandidate('em_inactive', 45, { clientOverrides: { status: 'INACTIVE' } }),
      makeCandidate('em_referred', 45, { clientOverrides: { isReferred: true } }),
      makeCandidate('em_open_pt', 45, {
        clientOverrides: { hasOpenRemortgageOrTransfer: true },
      }),
    ],
    recordAlertAndNotify: async (input: {
      existingMortgageId: string;
      thresholdDays: number;
      recipientUserId: string;
      subject: string;
    }) => {
      const set = firedByMortgage.get(input.existingMortgageId) ?? new Set<number>();
      if (set.has(input.thresholdDays)) return { created: false };
      set.add(input.thresholdDays);
      firedByMortgage.set(input.existingMortgageId, set);
      sentMessages.push(input);
      return { created: true, messageId: `msg_${sentMessages.length}` };
    },
  };

  // Run 1 at 85 days left -> triggers exactly one 90-day alert
  const run1 = await runRateEndAlerts({ now: baseNow }, deps);
  assert.equal(run1.alertsCreated, 1);
  assert.equal(run1.skippedSuppressed, 4);
  assert.equal(sentMessages[0]?.thresholdDays, 90);
  assert.equal(sentMessages[0]?.recipientUserId, 'usr_adviser_1');

  // Run 2 immediately -> idempotent duplicate skip
  const run2 = await runRateEndAlerts({ now: baseNow }, deps);
  assert.equal(run2.alertsCreated, 0);
  assert.equal(run2.skippedDuplicate, 1);

  // Run 3 56 days later (29 days remaining) -> triggers 30-day alert
  const run3 = await runRateEndAlerts({ now: utcDateOffset(baseNow, 56) }, deps);
  assert.equal(run3.alertsCreated, 1);
  assert.equal(sentMessages[1]?.thresholdDays, 30);
});

test('PRD-24 AC-3 / AC-6: RBAC blocks VIEWER, restricts advisers to own clients, isolates orgs, and masks sensitive money', async () => {
  const store = new Map<string, Record<string, unknown>>([
    [
      'em_1',
      {
        id: 'em_1',
        orgId: 'org_a',
        clientId: 'cli_adv1',
        propertyId: null,
        sourceCaseId: null,
        lenderId: null,
        lenderOtherName: 'Santander',
        productName: '2yr Fix',
        rateType: 'FIXED',
        currentRate: 4.99,
        balance: '200000.00',
        monthlyPayment: '1150.00',
        rateEndsAt: new Date('2027-02-15T00:00:00.000Z'),
        ercAmount: null,
        ercPct: null,
        ercEndsAt: null,
        termEndsAt: null,
        accountReference: 'AC99887766',
        source: 'MANUAL',
        workflowStatus: 'NOT_CONTACTED',
        dismissedAt: null,
        notes: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        client: {
          id: 'cli_adv1',
          referenceNumber: 'CL-001',
          firstName: 'Maya',
          lastName: 'Patel',
          status: 'ACTIVE',
          assignedMember: { id: 'mem_1', firstName: 'Adv', lastName: 'One' },
        },
      },
    ],
  ]);
  const audits: string[] = [];

  const deps: RateEndsDataDeps = {
    findClient: async (orgId, clientId, restrictAdviser) => {
      if (orgId !== 'org_a') return null;
      if (restrictAdviser && restrictAdviser !== 'usr_adv1') return null;
      return { id: clientId };
    },
    findProperty: async (_orgId, _clientId, propertyId) => ({ id: propertyId }),
    findLender: async (lenderId) => ({ id: lenderId, name: 'Santander' }),
    findMortgage: async (orgId, id, restrictAdviser) => {
      const row = store.get(id);
      if (!row || row.orgId !== orgId) return null;
      if (restrictAdviser && row.clientId !== 'cli_adv1') return null;
      return row;
    },
    listMortgages: async (where) => {
      const rows = Array.from(store.values()).filter((row) => {
        if (row.orgId !== where.orgId) return false;
        const andArr = (where.AND as Array<Record<string, unknown>> | undefined) ?? [];
        const hasRestrictedClient = andArr.some((clause) => JSON.stringify(clause).includes('usr_adv2'));
        if (hasRestrictedClient) return false;
        return true;
      });
      return { rows, total: rows.length };
    },
    createMortgage: async (data) => {
      const created = {
        ...data,
        id: 'em_created',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      store.set('em_created', created);
      return created;
    },
    updateMortgage: async (id, data) => {
      const next = { ...store.get(id), ...data, updatedAt: new Date() };
      store.set(id, next);
      return next;
    },
    deleteMortgage: async (id) => {
      store.delete(id);
    },
    audit: async (input) => {
      audits.push(input.action);
    },
  };

  // VIEWER blocked on write
  const viewerAttempt = await createExistingMortgageForOrg(
    'org_a',
    { clientId: 'cli_adv1', lenderOtherName: 'HSBC', rateType: 'FIXED', source: 'MANUAL', workflowStatus: 'NOT_CONTACTED' },
    { userId: 'usr_viewer', role: 'VIEWER' },
    deps,
  );
  assert.deepEqual(viewerAttempt, {
    error: 'FORBIDDEN',
    message: 'Viewers cannot modify existing mortgage records',
  });

  // Restricted adviser 2 sees 0 items; Org B sees 0 items
  const adv2List = await listRateEndsForOrg(
    'org_a',
    { page: 1, perPage: 25 },
    { userId: 'usr_adv2', role: 'ADVISER', restrictToAdviserUserId: 'usr_adv2' },
    { now: new Date('2026-12-07T00:00:00.000Z') },
    deps,
  );
  assert.equal(adv2List.total, 0);

  const orgBList = await listRateEndsForOrg(
    'org_b',
    { page: 1, perPage: 25 },
    { userId: 'usr_admin_b', role: 'ADMIN' },
    { now: new Date('2026-12-07T00:00:00.000Z') },
    deps,
  );
  assert.equal(orgBList.total, 0);

  // Restricted account details mask money/rate/raw account number while preserving masked tail
  const maskedList = await listRateEndsForOrg(
    'org_a',
    { page: 1, perPage: 25 },
    { userId: 'usr_adv1', role: 'ADVISER', hideAccountDetails: true },
    { now: new Date('2026-12-07T00:00:00.000Z') },
    deps,
  );
  assert.equal(maskedList.items[0]?.balance, null);
  assert.equal(maskedList.items[0]?.currentRate, null);
  assert.equal(maskedList.items[0]?.accountReference, null);
  assert.equal(maskedList.items[0]?.maskedAccountReference, '******7766');

  // Dismiss stops future alerts and writes audit
  const dismissed = await updateExistingMortgageForOrg(
    'org_a',
    'em_1',
    { workflowStatus: 'DISMISSED' },
    { userId: 'usr_adv1', role: 'ADVISER' },
    deps,
  );
  assert.ok('mortgage' in dismissed);
  assert.equal(dismissed.mortgage.workflowStatus, 'DISMISSED');
  assert.ok(dismissed.mortgage.dismissedAt instanceof Date);
  assert.ok(audits.includes('EXISTING_MORTGAGE_UPDATED'));
});

test('PRD-24 AC-4 / AC-6: CASE_COMPLETION creates ExistingMortgage with termEndsAt & cron rejects missing/bad CRON_SECRET', async () => {
  let savedPayload: Record<string, unknown> | null = null;
  const completedRes = await recordExistingMortgageOnCaseCompletion(
    {
      id: 'case_99',
      orgId: 'org_a',
      clientId: 'cli_1',
      propertyId: 'prop_1',
      lenderId: 'len_1',
      lenderOtherName: null,
      selectedLender: 'Barclays',
      selectedProduct: '2yr Fix 4.25%',
      selectedRate: 4.25,
      rateType: 'Fixed',
      loanAmount: 310000,
      monthlyPayment: 1620.4,
      initialRateEndsAt: new Date('2028-12-01T00:00:00.000Z'),
      termYears: 25,
      completionAt: new Date('2026-12-07T00:00:00.000Z'),
    },
    {
      findBySourceCase: async () => null,
      createRecord: async (data) => {
        savedPayload = data;
        return { id: 'em_from_comp' };
      },
      updateRecord: async () => ({ id: 'em_from_comp' }),
    },
  );
  assert.equal(completedRes.created, true);
  assert.equal(savedPayload?.['source'], 'CASE_COMPLETION');
  assert.equal(savedPayload?.['lenderOtherName'], 'Barclays');
  assert.equal(savedPayload?.['balance'], '310000.00');
  assert.equal(
    (savedPayload?.['termEndsAt'] as Date).toISOString().slice(0, 10),
    '2051-12-07',
  );

  // Cron CRON_SECRET checks
  const unauthReq = new NextRequest('http://localhost/api/cron/rate-end-alerts');
  assert.deepEqual(
    authorizeCronRequest(unauthReq, { cronSecret: 'top-secret', nodeEnv: 'production' }),
    { authorized: false, status: 401, error: 'Unauthorized' },
  );
  assert.deepEqual(
    authorizeCronRequest(unauthReq, { cronSecret: undefined, nodeEnv: 'production' }),
    { authorized: false, status: 503, error: 'CRON_SECRET is required in production' },
  );
  const authReq = new NextRequest('http://localhost/api/cron/rate-end-alerts', {
    headers: { authorization: 'Bearer top-secret' },
  });
  assert.deepEqual(
    authorizeCronRequest(authReq, { cronSecret: 'top-secret', nodeEnv: 'production' }),
    { authorized: true },
  );
});

test('PRD-24 B24-1: parseExistingMortgageFromCaseProduct & syncExistingMortgageFromCaseProduct backfill idempotently', async () => {
  const refDate = new Date('2026-12-07T00:00:00.000Z');
  const parsed = parseExistingMortgageFromCaseProduct(
    {
      lenderName: 'Halifax',
      productName: '2 Yr Fix 5.19%',
      rateType: 'FIXED',
      currentRate: 5.19,
      rateEndsAt: '2027-06-30',
      monthlyPayment: 1420.25,
      outstandingBalance: 265000,
      remainingTermMonths: 240,
      ercPct: 2.5,
      ercEndsAt: '2027-06-30',
      accountReference: 'HLX99881122',
    },
    refDate,
  );
  assert.ok(parsed);
  assert.equal(parsed.lenderOtherName, 'Halifax');
  assert.equal(parsed.balance, '265000.00');
  assert.equal(parsed.monthlyPayment, '1420.25');
  assert.equal(parsed.ercPct, '2.5000');
  assert.equal(parsed.termEndsAt?.toISOString().slice(0, 10), '2046-12-07');

  // Idempotent sync: create on first call, update on second call, sets CASE_OPENED for PRODUCT_TRANSFER
  const byCase = new Map<string, Record<string, unknown>>();
  const syncDeps = {
    findExistingByCase: async (_orgId: string, caseId: string) =>
      byCase.has(caseId) ? { id: String(byCase.get(caseId)!['id']) } : null,
    createRecord: async (data: Record<string, unknown>) => {
      const id = 'em_pt_backfill';
      byCase.set(String(data['sourceCaseId']), { ...data, id });
      return { id };
    },
    updateRecord: async (id: string, data: Record<string, unknown>) => {
      byCase.set(String(data['sourceCaseId']), { ...data, id });
      return { id };
    },
  };

  const first = await syncExistingMortgageFromCaseProduct(
    {
      id: 'case_pt_1',
      orgId: 'org_a',
      clientId: 'cli_1',
      propertyId: null,
      type: 'PRODUCT_TRANSFER',
      existingProduct: {
        lenderName: 'Halifax',
        currentRate: 5.19,
        rateEndsAt: '2027-06-30',
        outstandingBalance: 265000,
      },
      createdAt: refDate,
    },
    syncDeps,
  );
  assert.deepEqual(first, { synced: true, id: 'em_pt_backfill', created: true });
  assert.equal(byCase.get('case_pt_1')?.['workflowStatus'], 'CASE_OPENED');

  const second = await syncExistingMortgageFromCaseProduct(
    {
      id: 'case_pt_1',
      orgId: 'org_a',
      clientId: 'cli_1',
      propertyId: null,
      type: 'PRODUCT_TRANSFER',
      existingProduct: {
        lenderName: 'Halifax',
        currentRate: 4.95,
        rateEndsAt: '2027-06-30',
        outstandingBalance: 260000,
      },
      createdAt: refDate,
    },
    syncDeps,
  );
  assert.deepEqual(second, { synced: true, id: 'em_pt_backfill', created: false });
  assert.equal(byCase.get('case_pt_1')?.['balance'], '260000.00');
});
