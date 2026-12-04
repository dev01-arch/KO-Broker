import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { MAX_DOCUMENT_FILE_SIZE_BYTES, type ExtractApplicantTarget } from '@ko/types';
import {
  buildExtractionJsonShape,
  categoryGuidance,
  extractFactFindFromDocument,
  FACT_FIND_CATEGORY_FIELDS,
  matchExtractedApplicantName,
  scopeExtractedToApplicant,
  type ExtractFactFindDeps,
} from './extractFactFindFromDocument';
import { handleFactFindExtraction, type FactFindExtractDeps } from '../api/fact-find-extract';
import { preserveJsonKeys } from '../fact-find/preserve-json-keys';
import { serializeFactFindForm } from '../fact-find/serializeFactFindForm';
import type { PortalFactFindFormState } from '../fact-find/types';

function makeAiDeps(rawResponse: Record<string, unknown>, pdfText = 'Sample extracted PDF text'): ExtractFactFindDeps {
  return {
    chatCompletion: async () => JSON.stringify(rawResponse),
    extractPdfTextImpl: async () => pdfText,
  };
}

function makeExtractServiceDeps(
  overrides: Partial<FactFindExtractDeps> = {},
): { deps: FactFindExtractDeps; telemetryLogs: Record<string, unknown>[] } {
  const telemetryLogs: Record<string, unknown>[] = [];
  const deps: FactFindExtractDeps = {
    isAiConfigured: () => true,
    getR2Object: async () => ({
      buffer: Buffer.from('%PDF-1.4\nPartner document content'),
      contentType: 'application/pdf',
      contentLength: 32,
    }),
    findCaseApplicants: async () => ({
      found: true,
      applicants: { client1Name: 'John Smith', client2Name: 'Sarah Smith' },
    }),
    extract: async (input) =>
      extractFactFindFromDocument(
        input,
        makeAiDeps({
          client2Employment: { employerName: 'NHS Trust', jobTitle: 'Senior Nurse' },
        }),
      ),
    logTelemetry: (entry) => {
      telemetryLogs.push(entry);
    },
    ...overrides,
  };
  return { deps, telemetryLogs };
}

test('FACT_FIND_CATEGORY_FIELDS matrix enforces applicant scoping across every category x target', () => {
  const categories = Object.keys(FACT_FIND_CATEGORY_FIELDS);
  assert.ok(categories.length >= 10);

  const targets: ExtractApplicantTarget[] = ['CLIENT1', 'CLIENT2', 'JOINT'];

  for (const cat of categories) {
    const spec = FACT_FIND_CATEGORY_FIELDS[cat];
    for (const target of targets) {
      const fields = spec.fieldsForApplicant(target);
      const guidance = categoryGuidance(cat, target);
      const shape = buildExtractionJsonShape(target);
      const shapeKeys = Object.keys(shape);

      if (cat === 'vulnerability assessment') {
        assert.equal(fields.length, 0, 'vulnerability assessment must never auto-extract scores');
      } else {
        assert.ok(fields.length > 0, `expected fields for ${cat} (${target})`);
      }
      assert.ok(guidance.length > 0, `expected guidance for ${cat} (${target})`);

      if (target === 'CLIENT1') {
        assert.equal(
          shapeKeys.some((k) => k.startsWith('client2')),
          false,
          `CLIENT1 shape must never include client2* keys (${cat})`,
        );
        assert.equal(
          fields.some((f) => f.startsWith('client2')),
          false,
          `CLIENT1 fields must never list client2* (${cat})`,
        );
      } else if (target === 'CLIENT2') {
        assert.equal(
          shapeKeys.some((k) => k.startsWith('client1')),
          false,
          `CLIENT2 shape must never include client1* keys (${cat})`,
        );
        assert.equal(
          fields.some((f) => f.startsWith('client1')),
          false,
          `CLIENT2 fields must never list client1* (${cat})`,
        );
      } else {
        assert.equal(
          shapeKeys.some((k) => k === 'client1Personal') && shapeKeys.some((k) => k === 'client2Personal'),
          true,
          `JOINT shape must expose both client1 and client2 sections (${cat})`,
        );
      }
    }
  }
});

test('CLIENT2 extraction strips client1* keys even when LLM emits client1* fields (partner fixtures)', async () => {
  const passportOut = await extractFactFindFromDocument(
    {
      buffer: Buffer.from('%PDF-1.4\nPassport Sarah Smith'),
      filename: 'partner-passport.pdf',
      mimeType: 'application/pdf',
      documentCategory: 'Personal details',
      applicant: 'CLIENT2',
    },
    makeAiDeps({
      client1Personal: { firstName: 'Hallucinated', lastName: 'Primary' },
      client2Personal: { firstName: 'Sarah', lastName: 'Smith', dateOfBirth: '1991-04-12' },
    }),
  );

  assert.equal(passportOut.applicant, 'CLIENT2');
  assert.equal('client1Personal' in passportOut.extracted, false);
  assert.deepEqual(passportOut.extracted.client2Personal, {
    firstName: 'Sarah',
    lastName: 'Smith',
    dateOfBirth: '1991-04-12',
  });

  const payslipOut = await extractFactFindFromDocument(
    {
      buffer: Buffer.from('%PDF-1.4\nPayslip Sarah Smith'),
      filename: 'partner-payslip.pdf',
      mimeType: 'application/pdf',
      documentCategory: 'Income',
      applicant: 'CLIENT2',
    },
    makeAiDeps({
      client1Income: { employedGrossIncome: '99999' },
      client2Income: { employedGrossIncome: '54000' },
      client2Employment: { employerName: 'NHS Trust', jobTitle: 'Ward Sister' },
    }),
  );

  assert.equal('client1Income' in payslipOut.extracted, false);
  assert.equal('client1Employment' in payslipOut.extracted, false);
  assert.deepEqual(payslipOut.extracted.client2Income, { employedGrossIncome: '54000' });

  const scopedCredit = scopeExtractedToApplicant(
    {
      client1Adverse: { missedPayments: 'yes' },
      client2Adverse: { cccsIvas: 'no', cccsCount: '0' },
    },
    'CLIENT2',
  );
  assert.equal('client1Adverse' in scopedCredit, false);
  assert.deepEqual(scopedCredit.client2Adverse, { cccsIvas: 'no', cccsCount: '0' });
});

test('JOINT extraction preserves both client1* and client2* plus shared financialCommitments', async () => {
  const jointOut = await extractFactFindFromDocument(
    {
      buffer: Buffer.from('%PDF-1.4\nJoint statement'),
      filename: 'joint-credit-report.pdf',
      mimeType: 'application/pdf',
      documentCategory: 'Credit report',
      applicant: 'JOINT',
    },
    makeAiDeps({
      client1Personal: { firstName: 'John', lastName: 'Smith' },
      client2Personal: { firstName: 'Sarah', lastName: 'Smith' },
      financialCommitments: { creditCardsTotalBalance: '3200', carFinanceTotal: '14000' },
    }),
  );

  assert.equal(jointOut.applicant, 'JOINT');
  assert.deepEqual(jointOut.extracted.client1Personal, { firstName: 'John', lastName: 'Smith' });
  assert.deepEqual(jointOut.extracted.client2Personal, { firstName: 'Sarah', lastName: 'Smith' });
  assert.deepEqual(jointOut.extracted.financialCommitments, {
    creditCardsTotalBalance: '3200',
    carFinanceTotal: '14000',
  });
});

test('matchExtractedApplicantName flags high and medium mismatches without mutating target', () => {
  const applicants = { client1Name: 'John Smith', client2Name: 'Sarah Jones' };

  const highMismatch = matchExtractedApplicantName(
    { client1Personal: { firstName: 'Sarah', lastName: 'Jones' } },
    applicants,
  );
  assert.deepEqual(highMismatch, { applicant: 'CLIENT2', confidence: 'high' });

  const exactMatch = matchExtractedApplicantName(
    { client1Personal: { firstName: 'John', lastName: 'Smith' } },
    applicants,
  );
  assert.deepEqual(exactMatch, { applicant: 'CLIENT1', confidence: 'high' });

  const noMatch = matchExtractedApplicantName(
    { client1Personal: { firstName: 'Unknown', lastName: 'Person' } },
    applicants,
  );
  assert.equal(noMatch, null);

  const reverseMismatch = matchExtractedApplicantName(
    { client2Personal: { firstName: 'John', lastName: 'Smith' } },
    applicants,
  );
  assert.deepEqual(reverseMismatch, { applicant: 'CLIENT1', confidence: 'high' });

  const mediumMismatch = matchExtractedApplicantName(
    { client1Personal: { firstName: 'S', lastName: 'Jones' } },
    applicants,
  );
  assert.deepEqual(mediumMismatch, { applicant: 'CLIENT2', confidence: 'medium' });

  const sharedSurnameDifferentInitial = matchExtractedApplicantName(
    { client1Personal: { firstName: 'Sarah', lastName: 'Smith' } },
    { client1Name: 'John Smith', client2Name: 'Sarah Smith' },
  );
  assert.deepEqual(sharedSurnameDifferentInitial, { applicant: 'CLIENT2', confidence: 'high' });
});

test('handleFactFindExtraction supports JSON R2 storageKey, portal default CLIENT1, 413/422 errors, and non-PII telemetry', async () => {
  // 1) Broker presigned storageKey with CLIENT2 + non-PII telemetry check
  const { deps: jsonDeps, telemetryLogs } = makeExtractServiceDeps();
  const jsonReq = new NextRequest('http://localhost/api/ai/extract-fact-find', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      storageKey: 'documents/org_1/cases/case_1/secret-partner-passport.pdf',
      caseId: 'case_1',
      documentCategory: 'Employment',
      applicant: 'CLIENT2',
    }),
  });

  const jsonRes = await handleFactFindExtraction(
    { req: jsonReq, channel: 'broker', orgId: 'org_1' },
    jsonDeps,
  );
  assert.equal(jsonRes.status, 200);
  const jsonBody = await jsonRes.json();
  assert.equal(jsonBody.success, true);
  assert.equal(jsonBody.data.applicant, 'CLIENT2');
  assert.equal(telemetryLogs.length, 1);
  const telemetryJson = JSON.stringify(telemetryLogs[0]);
  assert.equal(telemetryJson.includes('secret-partner-passport'), false);
  assert.equal(telemetryJson.includes('NHS Trust'), false);
  assert.equal(telemetryJson.includes('Sarah'), false);
  assert.equal(telemetryLogs[0].channel, 'broker');
  assert.equal(telemetryLogs[0].applicant, 'CLIENT2');

  // 2) Cross-org storageKey rejected
  const foreignReq = new NextRequest('http://localhost/api/ai/extract-fact-find', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      storageKey: 'documents/org_other/cases/case_1/passport.pdf',
      caseId: 'case_1',
    }),
  });
  const foreignRes = await handleFactFindExtraction(
    { req: foreignReq, channel: 'broker', orgId: 'org_1' },
    jsonDeps,
  );
  assert.equal(foreignRes.status, 422);

  // 3) Portal channel defaults omitted applicant to CLIENT1
  const { deps: portalDeps } = makeExtractServiceDeps({
    extract: async (input) =>
      extractFactFindFromDocument(
        input,
        makeAiDeps({ client1Personal: { firstName: 'John', lastName: 'Smith' } }),
      ),
  });
  const fdPortal = new FormData();
  fdPortal.append('file', new File(['%PDF-1.4\nhello'], 'id.pdf', { type: 'application/pdf' }));
  fdPortal.append('documentCategory', 'Personal details');
  const portalReq = new NextRequest('http://localhost/api/portal/fact-find/extract', {
    method: 'POST',
    body: fdPortal,
  });
  const portalRes = await handleFactFindExtraction(
    { req: portalReq, channel: 'portal', orgId: 'org_1', fixedCaseId: 'case_1', defaultApplicant: 'CLIENT1' },
    portalDeps,
  );
  assert.equal(portalRes.status, 200);
  const portalBody = await portalRes.json();
  assert.equal(portalBody.data.applicant, 'CLIENT1');

  // 4) Invalid applicant -> 422 VALIDATION_ERROR
  const invalidReq = new NextRequest('http://localhost/api/portal/fact-find/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      storageKey: 'documents/org_1/portal-cases/case_1/id.pdf',
      applicant: 'CLIENT3',
    }),
  });
  const invalidRes = await handleFactFindExtraction(
    { req: invalidReq, channel: 'portal', orgId: 'org_1', fixedCaseId: 'case_1', defaultApplicant: 'CLIENT1' },
    portalDeps,
  );
  assert.equal(invalidRes.status, 422);
  const invalidBody = await invalidRes.json();
  assert.equal(invalidBody.error.code, 'VALIDATION_ERROR');

  // 5) Over 25 MB upload -> 413 FILE_TOO_LARGE
  const oversized = new Uint8Array(MAX_DOCUMENT_FILE_SIZE_BYTES + 1);
  const fdLarge = new FormData();
  fdLarge.append('file', new File([oversized], 'huge.pdf', { type: 'application/pdf' }));
  const largeReq = new NextRequest('http://localhost/api/ai/extract-fact-find', {
    method: 'POST',
    body: fdLarge,
  });
  const largeRes = await handleFactFindExtraction(
    { req: largeReq, channel: 'broker', orgId: 'org_1' },
    jsonDeps,
  );
  assert.equal(largeRes.status, 413);
  const largeBody = await largeRes.json();
  assert.equal(largeBody.error.code, 'FILE_TOO_LARGE');
});

test('preserveJsonKeys retains surveyAccess, feedbackSurvey, amlEvidence, and portalFactFindForm on save', () => {
  const existingPrefs = {
    surveyAccess: { enabled: true, pinHash: 'abc' },
    feedbackSurvey: { score: 5 },
    preferredLender: 'Halifax',
  };
  const savedPrefs = preserveJsonKeys(existingPrefs, { preferredLender: 'Nationwide' }, [
    'surveyAccess',
    'feedbackSurvey',
  ]);
  assert.deepEqual(savedPrefs, {
    surveyAccess: { enabled: true, pinHash: 'abc' },
    feedbackSurvey: { score: 5 },
    preferredLender: 'Nationwide',
  });

  const existingPersonal = {
    amlEvidence: { verifiedAt: '2026-12-01' },
    portalFactFindForm: { applicantMode: 'joint', hasJointApplicant: true },
    client1: { firstName: 'John' },
  };
  const savedPersonal = preserveJsonKeys(existingPersonal, { client1: { firstName: 'Jonathan' } }, [
    'amlEvidence',
    'portalFactFindForm',
  ]);
  assert.deepEqual(savedPersonal.amlEvidence, { verifiedAt: '2026-12-01' });
  assert.deepEqual(savedPersonal.portalFactFindForm, { applicantMode: 'joint', hasJointApplicant: true });
  assert.deepEqual(savedPersonal.client1, { firstName: 'Jonathan' });
});

test('serializeFactFindForm keeps joint MARRIED / CIVIL_PARTNERSHIP client2 fields intact', () => {
  const form = {
    hasJointApplicant: true,
    client1Personal: { firstName: 'John', lastName: 'Smith', maritalStatus: 'MARRIED' },
    client2Personal: { firstName: 'Sarah', lastName: 'Smith', maritalStatus: 'CIVIL_PARTNERSHIP' },
    client1Employment: { employerName: 'Acme' },
    client2Employment: { employerName: 'NHS Trust' },
  } as unknown as PortalFactFindFormState;

  const serialized = serializeFactFindForm(form);
  const personalDetails = serialized.personalDetails as Record<string, unknown>;
  const savedForm = personalDetails.portalFactFindForm as Record<string, unknown>;
  assert.equal(savedForm.hasJointApplicant, true);
  assert.deepEqual((personalDetails.client2 as Record<string, unknown>).firstName, 'Sarah');
  assert.deepEqual(
    ((serialized.employmentDetails as Record<string, unknown>).client2 as Record<string, unknown>).employerName,
    'NHS Trust',
  );
});
