/**
 * PRD-18 case milestone dates normalisation, handler integration & radar cache tests.
 * Run: pnpm --filter @ko/db exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/api/prd18-case-dates.test.ts
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normaliseCaseDateInput, UpdateCaseSchema } from '@ko/types';
import {
  updateCaseForOrg,
  type UpdateCaseDeps,
  type UpdateCaseSnapshot,
} from './cases-data.ts';
import { serializeCaseSummary } from './cases.ts';
import { recomputeRadarCounts } from './query-cache.ts';
import type { CaseSummary } from './client.ts';

describe('PRD-18 normaliseCaseDateInput', () => {
  it('normalises YYYY-MM-DD to UTC midnight without timezone drift', () => {
    assert.equal(normaliseCaseDateInput('2026-11-01'), '2026-11-01T00:00:00.000Z');
    assert.equal(normaliseCaseDateInput('2026-06-15'), '2026-06-15T00:00:00.000Z');
  });

  it('accepts ISO datetimes with offset and rejects impossible calendar dates', () => {
    assert.equal(
      normaliseCaseDateInput('2026-11-01T00:30:00+01:00'),
      '2026-10-31T23:30:00.000Z',
    );
    assert.equal(normaliseCaseDateInput('2026-02-31'), null);
    assert.equal(normaliseCaseDateInput('not-a-date'), null);
  });
});

describe('PRD-18 UpdateCaseSchema milestone dates', () => {
  it('accepts YYYY-MM-DD and null clearing for all five milestone dates without changing stage', () => {
    const setResult = UpdateCaseSchema.safeParse({
      aipAt: '2026-11-01',
      submittedAt: '2026-11-03',
      offerIssuedAt: '2026-11-10',
      offerExpiresAt: '2027-05-10',
      initialRateEndsAt: '2031-11-10',
    });
    assert.equal(setResult.success, true);
    if (setResult.success) {
      assert.equal(setResult.data.aipAt, '2026-11-01T00:00:00.000Z');
      assert.equal(setResult.data.submittedAt, '2026-11-03T00:00:00.000Z');
      assert.equal(setResult.data.offerIssuedAt, '2026-11-10T00:00:00.000Z');
      assert.equal(setResult.data.offerExpiresAt, '2027-05-10T00:00:00.000Z');
      assert.equal(setResult.data.initialRateEndsAt, '2031-11-10T00:00:00.000Z');
      assert.equal(setResult.data.stage, undefined);
    }

    const clearResult = UpdateCaseSchema.safeParse({
      aipAt: null,
      submittedAt: null,
      offerIssuedAt: null,
      offerExpiresAt: null,
      initialRateEndsAt: null,
    });
    assert.equal(clearResult.success, true);
    if (clearResult.success) {
      assert.equal(clearResult.data.aipAt, null);
      assert.equal(clearResult.data.submittedAt, null);
      assert.equal(clearResult.data.offerIssuedAt, null);
      assert.equal(clearResult.data.offerExpiresAt, null);
      assert.equal(clearResult.data.initialRateEndsAt, null);
    }
  });

  it('allows out-of-order dates as broker overrides', () => {
    const parsed = UpdateCaseSchema.safeParse({
      offerIssuedAt: '2026-11-10',
      offerExpiresAt: '2026-11-01',
    });
    assert.equal(parsed.success, true);
  });

  it('rejects impossible years (< 2000) and > 1 year future on AIP/submitted/issued', () => {
    const pre2000 = UpdateCaseSchema.safeParse({ aipAt: '1999-12-31' });
    assert.equal(pre2000.success, false);

    const farFuture = new Date();
    farFuture.setUTCFullYear(farFuture.getUTCFullYear() + 2);
    const futureAip = UpdateCaseSchema.safeParse({
      aipAt: farFuture.toISOString().slice(0, 10),
    });
    assert.equal(futureAip.success, false);

    // Expiry and rate-end dates may legitimately be > 1 year ahead (e.g. 5-year fix)
    const futureRateEnd = UpdateCaseSchema.safeParse({
      initialRateEndsAt: farFuture.toISOString().slice(0, 10),
    });
    assert.equal(futureRateEnd.success, true);
  });
});

describe('PRD-18 updateCaseForOrg handler integration (BR-1, BR-4, AC-7)', () => {
  function makeDeps() {
    const state: UpdateCaseSnapshot & {
      referenceNumber: string;
      clientId: string;
      type: 'PURCHASE';
      updatedAt: Date;
      adviserNotes: string | null;
    } = {
      id: 'case-1',
      referenceNumber: 'KOF-2026-0001',
      clientId: 'client-1',
      type: 'PURCHASE',
      stage: 'DIP',
      propertyValue: 300000,
      loanAmount: 240000,
      termYears: 25,
      propertyId: null,
      aipAt: null,
      submittedAt: null,
      offerIssuedAt: null,
      offerExpiresAt: null,
      exchangeAt: null,
      completionAt: null,
      initialRateEndsAt: null,
      adviserNotes: null,
      updatedAt: new Date('2026-12-01T10:00:00Z'),
    };
    const auditLogs: Array<Record<string, unknown>> = [];

    const deps: UpdateCaseDeps = {
      findCase: async (orgId, id) =>
        orgId === 'org-A' && id === state.id ? { ...state } : null,
      findAdviser: async () => null,
      updateCase: async (_id, data) => {
        Object.assign(state, {
          ...data,
          updatedAt: new Date('2026-12-03T12:00:00Z'),
        });
        return {
          ...state,
          client: {
            id: 'client-1',
            clientType: 'INDIVIDUAL' as const,
            companyName: null,
            firstName: 'Anita',
            lastName: 'Patel',
            email: 'anita@example.com',
          },
          adviser: null,
          factFind: null,
          _count: { messages: 0, documents: 0 },
        };
      },
      writeAuditLog: async (event) => {
        auditLogs.push(event as unknown as Record<string, unknown>);
      },
      checkStale: async () => undefined,
    };

    return { state, auditLogs, deps };
  }

  it('sets and clears all five milestone dates without changing stage and audits before/after', async () => {
    const { state, auditLogs, deps } = makeDeps();

    // Step 1: set all five dates from YYYY-MM-DD inputs
    const setInput = UpdateCaseSchema.parse({
      aipAt: '2026-11-01',
      submittedAt: '2026-11-03',
      offerIssuedAt: '2026-11-10',
      offerExpiresAt: '2026-12-12',
      initialRateEndsAt: '2027-01-15',
    });
    const setRes = await updateCaseForOrg('org-A', 'case-1', setInput, { userId: 'adv-1' }, deps);
    assert.ok('case' in setRes);
    assert.equal(state.stage, 'DIP');

    const summaryAfterSet = serializeCaseSummary(setRes.case);
    assert.equal(summaryAfterSet.aipAt, '2026-11-01T00:00:00.000Z');
    assert.equal(summaryAfterSet.submittedAt, '2026-11-03T00:00:00.000Z');
    assert.equal(summaryAfterSet.offerIssuedAt, '2026-11-10T00:00:00.000Z');
    assert.equal(summaryAfterSet.offerExpiresAt, '2026-12-12T00:00:00.000Z');
    assert.equal(summaryAfterSet.initialRateEndsAt, '2027-01-15T00:00:00.000Z');

    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0]?.action, 'CASE_DATE_UPDATED');
    assert.deepEqual(auditLogs[0]?.diff, {
      before: {
        aipAt: null,
        submittedAt: null,
        offerIssuedAt: null,
        offerExpiresAt: null,
        initialRateEndsAt: null,
      },
      after: {
        aipAt: '2026-11-01T00:00:00.000Z',
        submittedAt: '2026-11-03T00:00:00.000Z',
        offerIssuedAt: '2026-11-10T00:00:00.000Z',
        offerExpiresAt: '2026-12-12T00:00:00.000Z',
        initialRateEndsAt: '2027-01-15T00:00:00.000Z',
      },
    });

    // Step 2: clear offerExpiresAt & aipAt via null
    const clearInput = UpdateCaseSchema.parse({ aipAt: null, offerExpiresAt: null });
    const clearRes = await updateCaseForOrg('org-A', 'case-1', clearInput, { userId: 'adv-1' }, deps);
    assert.ok('case' in clearRes);
    assert.equal(state.stage, 'DIP');

    const summaryAfterClear = serializeCaseSummary(clearRes.case);
    assert.equal(summaryAfterClear.aipAt, undefined);
    assert.equal(summaryAfterClear.offerExpiresAt, undefined);
    assert.equal(summaryAfterClear.submittedAt, '2026-11-03T00:00:00.000Z');

    assert.equal(auditLogs.length, 2);
    assert.deepEqual(auditLogs[1]?.diff, {
      before: {
        aipAt: '2026-11-01T00:00:00.000Z',
        offerExpiresAt: '2026-12-12T00:00:00.000Z',
      },
      after: {
        aipAt: null,
        offerExpiresAt: null,
      },
    });
  });

  it('does not emit CASE_DATE_UPDATED for non-date edits and blocks cross-org access', async () => {
    const { auditLogs, deps } = makeDeps();

    const crossOrg = await updateCaseForOrg(
      'org-B',
      'case-1',
      UpdateCaseSchema.parse({ aipAt: '2026-11-01' }),
      { userId: 'adv-2' },
      deps,
    );
    assert.deepEqual(crossOrg, { error: 'NOT_FOUND' });

    const noteOnly = await updateCaseForOrg(
      'org-A',
      'case-1',
      UpdateCaseSchema.parse({ adviserNotes: 'Updated note' }),
      { userId: 'adv-1' },
      deps,
    );
    assert.ok('case' in noteOnly);
    assert.equal(auditLogs.length, 0);
  });
});

describe('PRD-18 recomputeRadarCounts cache sync (BR-5)', () => {
  it('recomputes offersEnding14d and ratesEnding90d when milestone dates are set or cleared', () => {
    const now = Date.UTC(2026, 11, 3, 12, 0, 0); // 2026-12-03T12:00:00Z
    const baseCase: CaseSummary = {
      id: 'case-1',
      referenceNumber: 'KOF-2026-0001',
      clientId: 'client-1',
      client: { id: 'client-1', firstName: 'Anita', lastName: 'Patel', email: '' },
      type: 'PURCHASE',
      stage: 'OFFER',
      adviser: null,
      updatedAt: '2026-12-03T12:00:00.000Z',
      _count: { messages: 0, documents: 0 },
    };

    const withDates: CaseSummary[] = [
      {
        ...baseCase,
        offerExpiresAt: '2026-12-10T00:00:00.000Z', // 7 days away (in 14d)
        initialRateEndsAt: '2027-01-15T00:00:00.000Z', // 43 days away (in 90d)
      },
      {
        ...baseCase,
        id: 'case-2',
        stage: 'COMPLETION', // completed cases excluded from radars
        offerExpiresAt: '2026-12-10T00:00:00.000Z',
        initialRateEndsAt: '2027-01-15T00:00:00.000Z',
      },
    ];
    assert.deepEqual(recomputeRadarCounts(withDates, now), {
      offersEnding14d: 1,
      ratesEnding90d: 1,
    });

    const cleared: CaseSummary[] = [
      { ...baseCase, offerExpiresAt: undefined, initialRateEndsAt: undefined },
    ];
    assert.deepEqual(recomputeRadarCounts(cleared, now), {
      offersEnding14d: 0,
      ratesEnding90d: 0,
    });
  });
});
