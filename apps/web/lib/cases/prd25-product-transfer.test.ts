import assert from 'node:assert/strict';
import test from 'node:test';
import { CaseTypeSchema, CreateCaseSchema } from '@ko/types';
import {
  assertProductTransferLenderMatch,
  calculateProductTransferDeltas,
  estimateMonthlyPayment,
  maskAccountReference,
  resolveReportTemplateForCase,
} from './product-transfer';
import { evaluateResearch } from './research-rules';
import { verifyStageChecklist, type VerifyStageChecklistDeps } from '../compliance/workflow';
import { evaluateCaseCompliance } from '../compliance/checklist';
import { updateCaseForOrg, type UpdateCaseDeps } from '../api/cases-data';
import { createAiReportForOrg, type CreateAiReportDeps } from '../api/ai-data';

test('PRD-25 BR-2 / AC-6: CreateCaseSchema validates PRODUCT_TRANSFER rateEndsAt and rejects Bridge/Commercial clearly', () => {
  const validPt = CreateCaseSchema.safeParse({
    clientId: 'cli_1',
    type: 'PRODUCT_TRANSFER',
    existingProduct: {
      lenderName: 'Halifax',
      productName: '2 Year Fixed',
      currentRate: 5.49,
      rateEndsAt: '2027-03-31',
      monthlyPayment: 1450,
      outstandingBalance: 250000,
    },
  });
  assert.equal(validPt.success, true);

  const missingRateEnd = CreateCaseSchema.safeParse({
    clientId: 'cli_1',
    type: 'PRODUCT_TRANSFER',
    existingProduct: {
      lenderName: 'Halifax',
      currentRate: 5.49,
    },
  });
  assert.equal(missingRateEnd.success, false);
  if (!missingRateEnd.success) {
    assert.match(missingRateEnd.error.issues[0]?.message ?? '', /rate end date/i);
  }

  for (const unsupported of ['BRIDGE', 'Bridge', 'COMMERCIAL', 'Commercial']) {
    const parsedType = CaseTypeSchema.safeParse(unsupported);
    assert.equal(parsedType.success, false, `${unsupported} must reject with 422 validation error`);
    if (!parsedType.success) {
      assert.match(parsedType.error.issues[0]?.message ?? '', /Unsupported case type/i);
    }
  }
});

test('PRD-25 B25-5: rate delta, amortised monthly saving, and account masking helpers', () => {
  const explicitDeltas = calculateProductTransferDeltas(
    { lenderName: 'Halifax', currentRate: 5.5, rateEndsAt: '2027-01-31', monthlyPayment: 1520 },
    { rate: 4.35, monthlyPayment: 1345 },
  );
  assert.equal(explicitDeltas.rateDeltaPct, -1.15);
  assert.equal(explicitDeltas.monthlySaving, 175);
  assert.equal(explicitDeltas.annualSaving, 2100);
  assert.equal(explicitDeltas.calculationMethod, 'explicit_monthly');

  const estimatedPmt = estimateMonthlyPayment(200000, 4.5, 240);
  assert.ok(estimatedPmt !== null && Math.abs(estimatedPmt - 1265.3) < 0.2);

  const amortised = calculateProductTransferDeltas(
    {
      lenderName: 'Halifax',
      currentRate: 5.5,
      rateEndsAt: '2027-01-31',
      outstandingBalance: 200000,
      remainingTermMonths: 240,
    },
    { rate: 4.5 },
  );
  assert.equal(amortised.calculationMethod, 'amortised_estimate');
  assert.ok((amortised.monthlySaving ?? 0) > 100);

  assert.equal(maskAccountReference('ACC12345678'), '*******5678');
  assert.equal(maskAccountReference('1234'), '****');
});

test('PRD-25 BR-2: lender pairing rejects cross-lender offers and updateCaseForOrg enforces PT rules + audit', async () => {
  const sameName = assertProductTransferLenderMatch(
    { lenderName: 'Halifax', rateEndsAt: '2027-01-31' },
    { lenderName: 'halifax' },
  );
  assert.equal(sameName.ok, true);

  const mismatch = assertProductTransferLenderMatch(
    { lenderName: 'Halifax', rateEndsAt: '2027-01-31' },
    { lenderName: 'Nationwide' },
  );
  assert.equal(mismatch.ok, false);

  const auditLogs: Array<Record<string, unknown>> = [];
  const updateCalls: Array<Record<string, unknown>> = [];

  const deps: UpdateCaseDeps = {
    findCase: async (orgId, id) =>
      orgId === 'org_1' && id === 'case_pt'
        ? {
            id: 'case_pt',
            type: 'PRODUCT_TRANSFER',
            stage: 'ENQUIRY',
            propertyValue: 350000,
            loanAmount: 220000,
            termYears: 20,
            propertyId: null,
            existingProduct: { lenderName: 'Halifax', rateEndsAt: '2027-01-31' },
            aipAt: null,
            submittedAt: null,
            offerIssuedAt: null,
            offerExpiresAt: null,
            exchangeAt: null,
            completionAt: null,
            initialRateEndsAt: null,
          }
        : null,
    findAdviser: async () => null,
    updateCase: async (_id, data) => {
      updateCalls.push(data);
      return {
        id: 'case_pt',
        referenceNumber: 'KOF-2026-0099',
        clientId: 'cli_1',
        type: 'PRODUCT_TRANSFER',
        stage: 'ENQUIRY',
        propertyValue: 350000,
        loanAmount: 220000,
        ltv: 62.9,
        termYears: 20,
        selectedLender: null,
        selectedProduct: null,
        updatedAt: new Date('2026-12-04T12:00:00.000Z'),
        aipAt: null,
        submittedAt: null,
        offerIssuedAt: null,
        offerExpiresAt: null,
        exchangeAt: null,
        completionAt: null,
        initialRateEndsAt: new Date('2027-06-30T00:00:00.000Z'),
        client: {
          id: 'cli_1',
          clientType: 'INDIVIDUAL',
          companyName: null,
          firstName: 'David',
          lastName: 'Osei',
          email: 'david@example.com',
          phone: null,
          employmentStatus: 'EMPLOYED',
          annualIncome: 70000,
        },
        adviser: null,
        factFind: null,
        _count: { messages: 0, documents: 0 },
      };
    },
    writeAuditLog: async (entry) => {
      auditLogs.push(entry as unknown as Record<string, unknown>);
    },
    checkStale: async () => false as never,
  };

  // Mismatched lender update blocked with BUSINESS_RULE_VIOLATION
  const badLender = await updateCaseForOrg(
    'org_1',
    'case_pt',
    { selectedLender: 'NatWest' },
    { userId: 'usr_1' },
    deps,
  );
  assert.equal('error' in badLender ? badLender.error : null, 'BUSINESS_RULE_VIOLATION');

  // Cross-org access blocked
  const foreignOrg = await updateCaseForOrg(
    'org_other',
    'case_pt',
    { existingProduct: { lenderName: 'Halifax', rateEndsAt: '2027-06-30' } },
    { userId: 'usr_1' },
    deps,
  );
  assert.equal('error' in foreignOrg ? foreignOrg.error : null, 'NOT_FOUND');

  // Valid update syncs initialRateEndsAt + rateType + logs EXISTING_PRODUCT_UPDATED
  const okUpdate = await updateCaseForOrg(
    'org_1',
    'case_pt',
    {
      existingProduct: {
        lenderName: 'Halifax',
        rateType: 'FIXED',
        currentRate: 5.2,
        rateEndsAt: '2027-06-30T00:00:00.000Z',
        monthlyPayment: 1320,
      },
    },
    { userId: 'usr_1' },
    deps,
  );
  assert.equal('error' in okUpdate, false);
  assert.equal(updateCalls[0]?.rateType, 'FIXED');
  assert.equal(updateCalls[0]?.monthlyPayment, 1320);
  assert.equal(auditLogs.some((a) => a.action === 'EXISTING_PRODUCT_UPDATED'), true);
});

test('PRD-25 BR-3 / AC-3: workflow & checklist branch on PRODUCT_TRANSFER without 3-product block', async () => {
  const missingExisting = evaluateResearch({
    caseType: 'PRODUCT_TRANSFER',
    existingProduct: null,
    productsConsidered: [{ isSelected: true }],
    selectedLender: 'Halifax',
    selectedProduct: '2yr PT Fix',
  });
  assert.equal(missingExisting.blocking.length, 1);
  assert.match(missingExisting.blocking[0]!, /Existing product details/i);

  const singleOfferDeps: VerifyStageChecklistDeps = {
    findResearchCase: async () => ({
      type: 'PRODUCT_TRANSFER',
      existingProduct: { lenderName: 'Halifax', rateEndsAt: '2027-06-30T00:00:00.000Z' },
      selectedProduct: 'Halifax 2yr Retention 4.29%',
      selectedLender: 'Halifax',
      comparisonNote: null,
      productsConsidered: [{ isSelected: true }],
    }),
  };
  const stageCheck = await verifyStageChecklist('case_pt', 'org_1', 'RESEARCH', singleOfferDeps);
  assert.equal(stageCheck.isComplete, true);
  assert.deepEqual(stageCheck.missingItems, []);

  const compliance = evaluateCaseCompliance({
    id: 'case_pt',
    referenceNumber: 'KOF-2026-0099',
    type: 'PRODUCT_TRANSFER',
    stage: 'RESEARCH',
    createdAt: '2026-12-01T00:00:00.000Z',
    existingProduct: { lenderName: 'Halifax', rateEndsAt: '2027-06-30T00:00:00.000Z' },
    selectedLender: 'Halifax',
    selectedProduct: 'Halifax 2yr Retention 4.29%',
    productsConsidered: [{ isSelected: true }],
    client: { firstName: 'David', lastName: 'Osei' },
  });
  assert.equal(compliance.progressTotal, 16);
  const researchPhase = compliance.phases.find((p) => p.id === 'esis');
  assert.equal(researchPhase?.items[0]?.name, 'Existing product & lender offer');
  assert.equal(researchPhase?.items[0]?.status, 'complete');
});

test('PRD-25 BR-4 / BR-5: PRODUCT_TRANSFER selects PRODUCT_TRANSFER template and injects masked existingProduct + deltas', async () => {
  assert.equal(resolveReportTemplateForCase('PRODUCT_TRANSFER'), 'PRODUCT_TRANSFER');
  assert.equal(resolveReportTemplateForCase('PRODUCT_TRANSFER', 'REMORTGAGE'), 'PRODUCT_TRANSFER');
  assert.equal(resolveReportTemplateForCase('PRODUCT_TRANSFER', 'VULNERABLE_OVERLAY'), 'VULNERABLE_OVERLAY');
  assert.equal(resolveReportTemplateForCase('BTL'), 'BTL');

  const capturedPrompts: string[] = [];
  const savedReports: Array<Record<string, unknown>> = [];

  const deps: CreateAiReportDeps = {
    findCase: async (orgId, caseId) =>
      orgId === 'org_1' && caseId === 'case_pt'
        ? {
            id: 'case_pt',
            referenceNumber: 'KOF-2026-0099',
            type: 'PRODUCT_TRANSFER',
            stage: 'OFFER',
            propertyValue: 350000,
            loanAmount: 200000,
            ltv: 57.1,
            termYears: 20,
            selectedLender: 'Halifax',
            selectedProduct: 'Halifax 2yr Retention Fix',
            selectedRate: 4.35,
            adviserNotes: 'Client staying with Halifax ahead of rate maturity.',
            comparisonNote: null,
            existingProduct: {
              lenderName: 'Halifax',
              productName: 'Old 5.5% Fix',
              currentRate: 5.5,
              rateEndsAt: '2027-03-31T00:00:00.000Z',
              monthlyPayment: 1375,
              accountReference: 'HALX99881234',
            },
            client: { firstName: 'David', lastName: 'Osei', isVulnerable: false },
            factFind: { completedAt: new Date('2026-12-01T00:00:00.000Z') },
            productsConsidered: [
              { id: 'p1', lenderName: 'Halifax', productName: 'Halifax 2yr Retention Fix', rate: 4.35, isSelected: true },
            ],
          }
        : null,
    isAiAvailable: () => true,
    callModel: async (messages) => {
      capturedPrompts.push(messages[1]?.content ?? '');
      return JSON.stringify({
        sections: [
          {
            id: 'client-introduction',
            title: 'Client Introduction',
            content: 'Summary with Consumer Duty consideration.',
            complianceFlag: 'OK',
            flagReason: null,
          },
        ],
      });
    },
    createReport: async (data) => {
      const rec = { id: 'rep_pt_1', ...data };
      savedReports.push(rec);
      return rec;
    },
    writeAuditLog: async () => {},
  };

  const out = await createAiReportForOrg('org_1', { caseId: 'case_pt', generatedBy: 'usr_1' }, deps);
  assert.equal('error' in out, false);
  assert.equal(savedReports[0]?.templateType, 'PRODUCT_TRANSFER');
  assert.match(capturedPrompts[0]!, /Template: PRODUCT_TRANSFER\./);
  assert.match(capturedPrompts[0]!, /Existing product \(for Existing Product Summary section\):/);
  assert.match(capturedPrompts[0]!, /\*\*\*\*\*\*\*\*1234/);
  assert.equal(capturedPrompts[0]!.includes('HALX99881234'), false, 'raw accountReference must be masked in AI prompt');
  assert.match(capturedPrompts[0]!, /"rateDeltaPct":-1\.15/);

  const foreignOut = await createAiReportForOrg('org_other', { caseId: 'case_pt' }, deps);
  assert.equal('error' in foreignOut ? foreignOut.error : null, 'NOT_FOUND');
});
