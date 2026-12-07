import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveJsonKeys } from '../fact-find/preserve-json-keys';
import { expandFactFindUpsertPayload } from '../fact-find/serializeFactFindForm';
import {
  buildCaseSurveySummary,
  getCaseSurveyForOrg,
  listClientSurveysForOrg,
  type CaseSurveySourceRecord,
  type ClientSurveysSourceRecord,
  type SurveyReadDeps,
} from './survey-read';
import {
  buildBackfillPayloadFromFactFind,
  hashSurveyToken,
  readSurveyInvite,
  saveSurveyResponse,
  sendCaseSurveyLink,
  type StructuredSurveyInviteRecord,
  type SurveyStoreDeps,
} from './survey-store';
import { mergeAndSummarizeSurveySources } from '../reports/survey-report-data';

const VALID_ANSWERS = {
  firstName: 'Amira',
  lastName: 'Khan',
  responseDate: '15-10-2026',
  'exp-explanation': 'Better than expected',
  'exp-process': 'As expected',
  'exp-product': 'As expected',
  'exp-fees': 'As expected',
  'exp-pressure': 'Better than expected',
  'exp-timely': 'Not Applicable',
  'com-meetings': 'As expected',
  'com-documents': 'As expected',
  'com-queries': 'As expected',
  'com-overall': 'As expected',
  outcome: 'Yes',
  support: 'Yes',
  value: 'Yes',
  recommend: 'Yes',
  stillQuestions: 'None.',
  improve: 'Keep up the clear updates.',
};

test('PRD-28 VR-2: surveyAccess and feedbackSurvey survive subsequent fact-find saves after send & after submit', async () => {
  const fixedNow = Date.parse('2026-10-15T10:00:00.000Z');
  let prefs: Record<string, unknown> = { riskAppetite: 'LOW' };
  const uploaded: Array<{ key: string; body: string }> = [];
  const createdDocs: Array<Record<string, unknown>> = [];

  const storeDeps: SurveyStoreDeps = {
    now: () => fixedNow,
    generateToken: () => 'tok_vr2_123456',
    findCaseForSend: async () => ({
      id: 'case_1',
      client: { id: 'client_1', firstName: 'Amira', email: 'amira@example.com' },
      factFind: { clientPreferences: prefs },
      organisation: { name: 'KO Mortgages' },
    }),
    findFactFindByToken: async (token) => {
      const access = prefs.surveyAccess as Record<string, unknown> | undefined;
      if (access?.token !== token) return null;
      return {
        id: 'ff_1',
        caseId: 'case_1',
        clientPreferences: prefs,
        case: {
          orgId: 'org_1',
          clientId: 'client_1',
          organisation: { name: 'KO Mortgages' },
          client: { firstName: 'Amira', lastName: 'Khan' },
        },
      };
    },
    mergePreferences: async (_caseId, existing, patch) => {
      prefs = {
        ...((existing && typeof existing === 'object' ? existing : {}) as Record<string, unknown>),
        ...patch,
      };
      return { clientPreferences: prefs };
    },
    sendEmail: async () => true,
    uploadText: async (buf, key) => {
      uploaded.push({ key, body: buf.toString('utf8') });
      return `https://r2.example.com/${key}`;
    },
    createDocument: async (_orgId, doc) => {
      createdDocs.push(doc as unknown as Record<string, unknown>);
      return {} as never;
    },
  };

  // 1) Send survey
  const sent = await sendCaseSurveyLink(
    { orgId: 'org_1', caseId: 'case_1', origin: 'https://app.example.com', userId: 'user_1' },
    storeDeps,
  );
  assert.equal(sent.ok, true);
  assert.equal((prefs.surveyAccess as Record<string, unknown>).token, 'tok_vr2_123456');

  // 2) Simulate subsequent Fact-Find wizard save AFTER survey send (expandFactFindUpsertPayload omits survey keys)
  const expandedAfterSend = expandFactFindUpsertPayload({
    personalDetails: {
      portalFactFindForm: {
        client1Personal: { firstName: 'Amira', lastName: 'Khan' },
        riskAppetite: 'MEDIUM',
      },
    },
  });
  prefs = preserveJsonKeys(prefs, expandedAfterSend.clientPreferences, ['surveyAccess', 'feedbackSurvey'])!;
  assert.equal((prefs.surveyAccess as Record<string, unknown>).token, 'tok_vr2_123456');
  assert.equal(prefs.riskAppetite, 'MEDIUM');

  // 3) Client submits survey
  const submitOut = await saveSurveyResponse('tok_vr2_123456', VALID_ANSWERS, 'Great advice!', storeDeps);
  assert.deepEqual(submitOut, { ok: true, alreadySubmitted: false });
  assert.equal(createdDocs.length, 2);
  assert.equal(createdDocs[1].name, 'Survey response.txt');
  assert.equal(createdDocs[1].caseId, 'case_1');
  assert.equal(createdDocs[1].clientId, 'client_1');

  // 4) Simulate subsequent Fact-Find portal save AFTER survey submit
  prefs = preserveJsonKeys(
    prefs,
    { adviserNotes: 'Updated post-completion note', riskAppetite: 'HIGH' },
    ['surveyAccess', 'feedbackSurvey'],
  )!;
  assert.equal((prefs.surveyAccess as Record<string, unknown>).token, 'tok_vr2_123456');
  const savedFeedback = prefs.feedbackSurvey as Record<string, unknown>;
  assert.equal(savedFeedback.submittedAt, '2026-10-15T10:00:00.000Z');
  assert.equal(savedFeedback.comment, 'Great advice!');
  assert.equal(prefs.adviserNotes, 'Updated post-completion note');
});

test('PRD-28 B28-5: survey invite token states (NOT_FOUND, EXPIRED, invalid expiresAt, alreadySubmitted idempotency)', async () => {
  const nowMs = Date.parse('2026-12-04T12:00:00.000Z');
  let uploadCalls = 0;
  let createDocCalls = 0;

  let storedPrefs: Record<string, unknown> = {
    surveyAccess: {
      token: 'tok_active',
      sentAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2027-03-31T10:00:00.000Z',
    },
  };

  const makeDeps = (): SurveyStoreDeps => ({
    now: () => nowMs,
    generateToken: () => 'tok_active',
    findCaseForSend: async () => null,
    findFactFindByToken: async (token) => {
      if (token === 'tok_expired') {
        return {
          id: 'ff_exp',
          caseId: 'case_exp',
          clientPreferences: {
            surveyAccess: {
              token: 'tok_expired',
              sentAt: '2026-01-01T00:00:00.000Z',
              expiresAt: '2026-05-01T00:00:00.000Z',
            },
          },
          case: {
            orgId: 'org_1',
            clientId: 'client_1',
            organisation: { name: 'KO Mortgages' },
            client: { firstName: 'Amira', lastName: 'Khan' },
          },
        };
      }
      if (token === 'tok_bad_date') {
        return {
          id: 'ff_bad',
          caseId: 'case_bad',
          clientPreferences: {
            surveyAccess: {
              token: 'tok_bad_date',
              sentAt: '2026-01-01T00:00:00.000Z',
              expiresAt: 'not-a-valid-date',
            },
          },
          case: {
            orgId: 'org_1',
            clientId: 'client_1',
            organisation: { name: 'KO Mortgages' },
            client: { firstName: 'Amira', lastName: 'Khan' },
          },
        };
      }
      if (token === 'tok_active') {
        return {
          id: 'ff_1',
          caseId: 'case_1',
          clientPreferences: storedPrefs,
          case: {
            orgId: 'org_1',
            clientId: 'client_1',
            organisation: { name: 'KO Mortgages' },
            client: { firstName: 'Amira', lastName: 'Khan' },
          },
        };
      }
      return null;
    },
    mergePreferences: async (_caseId, existing, patch) => {
      storedPrefs = {
        ...((existing && typeof existing === 'object' ? existing : {}) as Record<string, unknown>),
        ...patch,
      };
      return {};
    },
    sendEmail: async () => true,
    uploadText: async (_buf, key) => {
      uploadCalls += 1;
      return `https://r2.example.com/${key}`;
    },
    createDocument: async () => {
      createDocCalls += 1;
      return {} as never;
    },
  });

  const deps = makeDeps();

  // Unknown token -> NOT_FOUND
  assert.deepEqual(await readSurveyInvite('tok_missing', deps), { error: 'NOT_FOUND' });

  // Expired (>120d) & malformed expiresAt -> EXPIRED
  assert.deepEqual(await readSurveyInvite('tok_expired', deps), { error: 'EXPIRED' });
  assert.deepEqual(await readSurveyInvite('tok_bad_date', deps), { error: 'EXPIRED' });
  const expiredPost = await saveSurveyResponse('tok_expired', VALID_ANSWERS, 'Late', deps);
  assert.deepEqual(expiredPost, { ok: false, message: 'This survey link has expired.' });

  // Valid token -> unsubmitted -> submit -> idempotent repeat
  const firstRead = await readSurveyInvite('tok_active', deps);
  assert.equal('error' in firstRead, false);
  if (!('error' in firstRead)) assert.equal(firstRead.submitted, false);

  const firstSubmit = await saveSurveyResponse('tok_active', VALID_ANSWERS, 'Helpful service.', deps);
  assert.deepEqual(firstSubmit, { ok: true, alreadySubmitted: false });
  assert.equal(uploadCalls, 1);
  assert.equal(createDocCalls, 1);

  const secondRead = await readSurveyInvite('tok_active', deps);
  assert.equal('error' in secondRead, false);
  if (!('error' in secondRead)) assert.equal(secondRead.submitted, true);

  const duplicateSubmit = await saveSurveyResponse('tok_active', VALID_ANSWERS, 'Second click', deps);
  assert.deepEqual(duplicateSubmit, { ok: true, alreadySubmitted: true });
  assert.equal(uploadCalls, 1, 'duplicate submit must not re-upload');
  assert.equal(createDocCalls, 1, 'duplicate submit must not create a second document');
});

test('PRD-28 B28-4: read endpoints return Not sent | Sent | Submitted | Expired, scores, docs, and enforce scoping', async () => {
  const nowMs = Date.parse('2026-12-04T12:00:00.000Z');

  const casesData: CaseSurveySourceRecord[] = [
    {
      id: 'c_submitted',
      referenceNumber: 'KOF-2026-0004',
      type: 'PURCHASE',
      stage: 'COMPLETION',
      clientId: 'cli_1',
      client: { id: 'cli_1', firstName: 'Amira', lastName: 'Khan', email: 'amira@example.com' },
      factFind: {
        clientPreferences: {
          surveyAccess: {
            token: 't1',
            sentAt: '2026-11-01T10:00:00.000Z',
            expiresAt: '2027-03-01T10:00:00.000Z',
          },
          feedbackSurvey: {
            submittedAt: '2026-11-02T09:00:00.000Z',
            belowExpected: true,
            comment: 'Fees could be explained earlier.',
            answers: {
              ...VALID_ANSWERS,
              'exp-fees': 'Below expectation',
              recommend: 'No',
            },
          },
        },
      },
      documents: [
        {
          id: 'doc_resp',
          name: 'Survey response.txt',
          storageUrl: 'https://r2/orgs/o1/cases/c_submitted/survey-response-1.txt',
          caseId: 'c_submitted',
          clientId: 'cli_1',
          createdAt: new Date('2026-11-02T09:00:05.000Z'),
        },
        {
          id: 'doc_other',
          name: 'IDD Disclosure.pdf',
          storageUrl: 'https://r2/orgs/o1/cases/c_submitted/idd.pdf',
          caseId: 'c_submitted',
          clientId: 'cli_1',
          createdAt: new Date('2026-10-01T09:00:00.000Z'),
        },
      ],
    },
    {
      id: 'c_expired',
      referenceNumber: 'KOF-2026-0003',
      type: 'REMORTGAGE',
      stage: 'OFFER',
      clientId: 'cli_1',
      client: { id: 'cli_1', firstName: 'Amira', lastName: 'Khan', email: 'amira@example.com' },
      factFind: {
        clientPreferences: {
          surveyAccess: {
            token: 't_old',
            sentAt: '2026-05-01T10:00:00.000Z',
            expiresAt: '2026-08-29T10:00:00.000Z',
          },
        },
      },
      documents: [],
    },
    {
      id: 'c_sent',
      referenceNumber: 'KOF-2026-0002',
      type: 'BTL',
      stage: 'COMPLETION',
      clientId: 'cli_1',
      client: { id: 'cli_1', firstName: 'Amira', lastName: 'Khan', email: '' },
      factFind: {
        clientPreferences: {
          surveyAccess: {
            token: 't_live',
            sentAt: '2026-12-01T10:00:00.000Z',
            expiresAt: '2027-03-31T10:00:00.000Z',
          },
        },
      },
      documents: [],
    },
    {
      id: 'c_none',
      referenceNumber: 'KOF-2026-0001',
      type: 'PURCHASE',
      stage: 'ENQUIRY',
      clientId: 'cli_1',
      client: { id: 'cli_1', firstName: 'Amira', lastName: 'Khan', email: '' },
      factFind: null,
      documents: [],
    },
  ];

  // Pure summary checks
  assert.equal(buildCaseSurveySummary(casesData[0], nowMs).status, 'Submitted');
  assert.equal(buildCaseSurveySummary(casesData[1], nowMs).status, 'Expired');
  assert.equal(buildCaseSurveySummary(casesData[2], nowMs).status, 'Sent');
  assert.equal(buildCaseSurveySummary(casesData[2], nowMs).canResend, false);
  assert.equal(buildCaseSurveySummary(casesData[3], nowMs).status, 'Not sent');

  const submittedSummary = buildCaseSurveySummary(casesData[0], nowMs);
  assert.equal(submittedSummary.belowExpected, true);
  assert.equal(submittedSummary.documents.length, 1);
  assert.equal(submittedSummary.documents[0].name, 'Survey response.txt');
  assert.deepEqual(submittedSummary.ratingsSummary, {
    betterThanExpected: 2,
    asExpected: 6,
    belowExpectation: 1,
    notApplicable: 1,
    yesCount: 3,
    noCount: 1,
  });
  assert.equal(submittedSummary.overallScore, 2.11);

  const clientRecord: ClientSurveysSourceRecord = {
    id: 'cli_1',
    referenceNumber: 'KOC-2026-0001',
    firstName: 'Amira',
    lastName: 'Khan',
    email: 'amira@example.com',
    cases: casesData.map((c) => ({
      id: c.id,
      referenceNumber: c.referenceNumber,
      type: c.type,
      stage: c.stage,
      factFind: c.factFind,
      documents: c.documents,
    })),
  };

  const deps: SurveyReadDeps = {
    now: () => nowMs,
    findCase: async (orgId, caseId, restrictAdviser) => {
      if (orgId !== 'org_1' || restrictAdviser === 'adv_other') return null;
      return casesData.find((c) => c.id === caseId) ?? null;
    },
    findClientWithCases: async (orgId, clientId, restrictAdviser) => {
      if (orgId !== 'org_1' || clientId !== 'cli_1' || restrictAdviser === 'adv_other') return null;
      return clientRecord;
    },
  };

  // Case survey read
  const caseRes = await getCaseSurveyForOrg('org_1', 'c_submitted', undefined, deps);
  assert.equal('error' in caseRes, false);
  if (!('error' in caseRes)) {
    assert.equal(caseRes.survey.status, 'Submitted');
  }

  // Client survey history read
  const clientRes = await listClientSurveysForOrg('org_1', 'cli_1', undefined, deps);
  assert.equal('error' in clientRes, false);
  if (!('error' in clientRes)) {
    assert.equal(clientRes.client.canResend, true);
    assert.equal(clientRes.latestSurvey?.caseId, 'c_sent', 'most recent active invite or submission sorted cleanly');
    assert.deepEqual(clientRes.summary, {
      totalCases: 4,
      sentCount: 3,
      submittedCount: 1,
      expiredCount: 1,
      belowExpectedCount: 1,
    });
  }

  // Cross-org and restricted-adviser isolation
  assert.deepEqual(
    await getCaseSurveyForOrg('org_other', 'c_submitted', undefined, deps),
    { error: 'NOT_FOUND' },
  );
  assert.deepEqual(
    await listClientSurveysForOrg('org_1', 'cli_1', { restrictToAdviserUserId: 'adv_other' }, deps),
    { error: 'NOT_FOUND' },
  );
});

test('PRD-28 Phase 2 BR-1 / BR-2 / BR-3 / BR-5: indexed tokenHash lookup, dual-write, audit logs & belowExpected adviser notification', async () => {
  const nowMs = Date.parse('2026-12-07T12:00:00.000Z');
  const structuredByHash = new Map<string, StructuredSurveyInviteRecord>();
  const audits: string[] = [];
  const notifications: Array<{ clientId: string; overallScore: number | null }> = [];
  let scannedJsonFallback = false;
  let clientPreferences: unknown = null;

  const deps: SurveyStoreDeps = {
    findCaseForSend: async (orgId, caseId) => {
      if (orgId !== 'org_1' || caseId !== 'case_p2') return null;
      return {
        id: 'case_p2',
        client: { id: 'cli_p2', firstName: 'Amira', email: 'amira@example.com' },
        factFind: { clientPreferences },
        organisation: { name: 'KO Brokers' },
      };
    },
    findFactFindByToken: async () => {
      scannedJsonFallback = true;
      return null;
    },
    mergePreferences: async (_caseId, prev, patch) => {
      clientPreferences = { ...((prev as Record<string, unknown>) ?? {}), ...patch };
      return { caseId: 'case_p2', clientPreferences };
    },
    sendEmail: async () => true,
    uploadText: async (_buf, path) => `r2://${path}`,
    createDocument: async () => ({ document: {} }) as never,
    now: () => nowMs,
    generateToken: () => 'tok_structured_phase2',
    findStructuredInviteByTokenHash: async (tokenHash) => structuredByHash.get(tokenHash) ?? null,
    upsertStructuredSurvey: async (input) => {
      const existing = structuredByHash.get(input.tokenHash);
      structuredByHash.set(input.tokenHash, {
        id: existing?.id ?? 'csr_1',
        orgId: input.orgId,
        clientId: input.clientId,
        caseId: input.caseId,
        tokenHash: input.tokenHash,
        sentAt: input.sentAt,
        expiresAt: input.expiresAt,
        submittedAt: input.submittedAt ?? existing?.submittedAt ?? null,
        clientPreferences,
        firmName: 'KO Brokers',
        firstName: 'Amira',
        lastName: 'Khan',
      });
    },
    notifyLowScoreAdviser: async (input) => {
      notifications.push({ clientId: input.clientId, overallScore: input.overallScore });
    },
    writeAudit: async (entry) => {
      audits.push(entry.action);
    },
  };

  // Send invite -> writes ClientSurveyResponse + FactFind JSON + SURVEY_SENT audit
  const sendRes = await sendCaseSurveyLink(
    { orgId: 'org_1', caseId: 'case_p2', origin: 'https://broker.ko.test', userId: 'usr_1' },
    deps,
  );
  assert.deepEqual(sendRes, { ok: true, sent: true });
  const expectedHash = hashSurveyToken('tok_structured_phase2');
  assert.equal(structuredByHash.has(expectedHash), true);
  assert.equal(audits.includes('SURVEY_SENT'), true);

  // Lookup uses indexed tokenHash, never FactFind JSON scan
  const invite = await readSurveyInvite('tok_structured_phase2', deps);
  assert.equal('error' in invite, false);
  assert.equal(scannedJsonFallback, false);

  // Submit low-score response -> triggers adviser alert + SURVEY_SUBMITTED audit + dual-write
  const lowAnswers = { ...VALID_ANSWERS, 'com-queries': 'Below expectation', value: 'No' };
  const submitRes = await saveSurveyResponse('tok_structured_phase2', lowAnswers, 'Slow follow-up', deps);
  assert.deepEqual(submitRes, { ok: true, alreadySubmitted: false });
  assert.ok(structuredByHash.get(expectedHash)?.submittedAt instanceof Date);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0]?.clientId, 'cli_p2');
  assert.equal(notifications[0]?.overallScore, 2.11);
  assert.equal(audits.includes('SURVEY_SUBMITTED'), true);
});

test('PRD-28 Phase 2 FR-3 / AC-6: backfill mapper & Reports deduplication prevent double counting', () => {
  const backfill = buildBackfillPayloadFromFactFind({
    caseId: 'case_legacy_1',
    orgId: 'org_1',
    clientId: 'cli_1',
    clientPreferences: {
      surveyAccess: {
        token: 'tok_legacy_abc',
        sentAt: '2026-10-10T10:00:00.000Z',
        expiresAt: '2027-02-07T10:00:00.000Z',
      },
      feedbackSurvey: {
        submittedAt: '2026-10-12T10:00:00.000Z',
        belowExpected: true,
        comment: 'Missed call.',
        answers: { ...VALID_ANSWERS, 'exp-fees': 'Below expectation' },
      },
    },
  });
  assert.ok(backfill);
  assert.equal(backfill.tokenHash, hashSurveyToken('tok_legacy_abc'));
  assert.equal(backfill.belowExpected, true);
  assert.equal(backfill.overallScore, 2.11);

  // Both structured row & FactFind row exist for case_legacy_1, plus one un-migrated FactFind-only row
  const report = mergeAndSummarizeSurveySources(
    [
      {
        caseId: 'case_legacy_1',
        sentAt: '2026-10-10T10:00:00.000Z',
        submittedAt: '2026-10-12T10:00:00.000Z',
        belowExpected: true,
      },
    ],
    [
      {
        caseId: 'case_legacy_1',
        sentAt: '2026-10-10T10:00:00.000Z',
        submittedAt: '2026-10-12T10:00:00.000Z',
        belowExpected: true,
      },
      {
        caseId: 'case_legacy_2',
        sentAt: '2026-10-15T10:00:00.000Z',
        submittedAt: null,
        belowExpected: false,
      },
    ],
    { from: '2026-10-01', to: '2026-10-31' },
  );
  assert.equal(report.sent, 2, 'does not double count case_legacy_1');
  assert.equal(report.responses, 1);
  assert.equal(report.belowExpected, 1);

  // Structured record drives buildCaseSurveySummary seamlessly
  const summaryFromStructured = buildCaseSurveySummary(
    {
      id: 'case_legacy_1',
      referenceNumber: 'KO-2026-0050',
      type: 'PURCHASE',
      stage: 'COMPLETION',
      clientId: 'cli_1',
      client: { id: 'cli_1', firstName: 'Amira', lastName: 'Khan', email: 'amira@example.com' },
      factFind: null,
      surveyResponses: [
        {
          sentAt: new Date('2026-10-10T10:00:00.000Z'),
          expiresAt: new Date('2027-02-07T10:00:00.000Z'),
          submittedAt: new Date('2026-10-12T10:00:00.000Z'),
          answers: { ...VALID_ANSWERS, 'exp-fees': 'Below expectation' },
          comment: 'Missed call.',
          belowExpected: true,
          overallScore: 2.11,
        },
      ],
      documents: [],
    },
    Date.parse('2026-10-20T00:00:00.000Z'),
  );
  assert.equal(summaryFromStructured.status, 'Submitted');
  assert.equal(summaryFromStructured.overallScore, 2.11);
  assert.equal(summaryFromStructured.belowExpected, true);
});
