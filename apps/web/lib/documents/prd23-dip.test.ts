import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import {
  loanToIncome,
  ltv,
  maxBorrowing,
  monthlyPaymentRepayment,
} from '../calculators/formulas';
import { evaluateCaseCompliance, evaluateFirmDocumentLibrary } from '../compliance/checklist';
import { PlatformDipDocument } from '../../components/pdf/PlatformDipDocument';
import {
  buildPlatformDipDocumentName,
  computePlatformDipAssessment,
  extractDipInputsFromCase,
  isPlatformDipDocumentName,
  type PlatformDipCaseSource,
} from './dip-content';
import { generateCasePlatformDip, type GeneratePlatformDipDeps } from './generate-dip';

function makeCaseSource(overrides?: Partial<PlatformDipCaseSource>): PlatformDipCaseSource {
  return {
    id: 'case_dip_1',
    referenceNumber: 'KOF-2026-0042',
    propertyValue: 250000,
    loanAmount: 225000,
    termYears: 25,
    client: {
      id: 'cli_dip_1',
      firstName: 'Olumide',
      lastName: 'Osinaike',
      email: 'olumide@example.com',
      annualIncome: 48000,
    },
    adviser: {
      firstName: 'Olu',
      lastName: 'Awonuga',
      email: 'olu.awonuga@korealm.com',
    },
    organisation: { name: 'KO Financials Ltd' },
    factFind: {
      personalDetails: {
        hasJointApplicant: true,
        client1: { firstName: 'Olumide', lastName: 'Osinaike' },
        client2: { firstName: 'Oluwabunmi', lastName: 'Adekunle' },
      },
      incomeDetails: {
        client1: { grossSalary: 48000 },
        client2: { grossSalary: 32000 },
      },
      expenditureDetails: {
        totalMonthlyCommitments: 400,
      },
      propertyDetails: null,
    },
    ...overrides,
  };
}

test('PRD-23 AC-5 / BR-2: deterministic single & joint DIP calculations match formulas.ts and use BoE rate', () => {
  const fixedNow = new Date('2026-12-07T10:00:00.000Z');
  const boe = {
    value: 4.35,
    label: 'Bank of England 2yr Fixed (75% LTV)',
    asAt: '2026-10-31T00:00:00.000Z',
  };

  // Joint fixture
  const jointInputs = extractDipInputsFromCase(makeCaseSource(), {
    boeBenchmark: boe,
    now: fixedNow,
  });
  const jointRes = computePlatformDipAssessment(jointInputs);
  assert.equal(jointRes.ok, true);
  if (jointRes.ok) {
    assert.equal(jointRes.documentName, 'Decision in Principle (platform assessment) - KOF-2026-0042.pdf');
    assert.deepEqual(jointRes.snapshot.applicantNames, [
      'Olumide Osinaike',
      'Oluwabunmi Adekunle',
    ]);
    assert.equal(jointRes.snapshot.inputs.combinedIncome, 80000);
    assert.equal(jointRes.snapshot.inputs.assumedRatePct, 4.35);
    assert.equal(jointRes.snapshot.inputs.rateAsOfDate, '2026-10-31');
    assert.equal(jointRes.snapshot.issuedDate, '2026-12-07');
    assert.equal(jointRes.snapshot.expiresDate, '2027-01-06');

    assert.equal(jointRes.snapshot.outputs.ltvPct, Number(ltv(225000, 250000).toFixed(2)));
    assert.equal(
      jointRes.snapshot.outputs.loanToIncomeRatio,
      Number(loanToIncome(225000, 80000).toFixed(2)),
    );
    assert.equal(
      jointRes.snapshot.outputs.indicativeMaxBorrowing,
      Number(maxBorrowing(48000, 32000, 4.5).toFixed(2)),
    );
    assert.equal(
      jointRes.snapshot.outputs.indicativeMonthlyPayment,
      Number(monthlyPaymentRepayment(225000, 4.35, 25).toFixed(2)),
    );
  }

  // Single fixture with adviser rate override
  const singleCase = makeCaseSource({
    factFind: null,
    propertyValue: 300000,
    loanAmount: 180000,
    termYears: 30,
  });
  const singleInputs = extractDipInputsFromCase(singleCase, {
    assumedRatePct: 5.1,
    boeBenchmark: boe,
    now: fixedNow,
  });
  const singleRes = computePlatformDipAssessment(singleInputs);
  assert.equal(singleRes.ok, true);
  if (singleRes.ok) {
    assert.equal(singleRes.snapshot.isJoint, false);
    assert.equal(singleRes.snapshot.inputs.combinedIncome, 48000);
    assert.equal(singleRes.snapshot.inputs.assumedRatePct, 5.1);
    assert.equal(singleRes.snapshot.inputs.rateSourceLabel, 'Adviser assumed rate');
    assert.equal(
      singleRes.snapshot.outputs.indicativeMonthlyPayment,
      Number(monthlyPaymentRepayment(180000, 5.1, 30).toFixed(2)),
    );
  }
});

test('PRD-23 BR-3: returns INCOMPLETE listing exact missing fields when case/fact-find minimums are absent', () => {
  const emptyCase = makeCaseSource({
    propertyValue: null,
    loanAmount: null,
    termYears: null,
    client: {
      id: 'cli_empty',
      firstName: 'Sam',
      lastName: 'Lee',
      email: 'sam@example.com',
      annualIncome: null,
    },
    factFind: null,
  });
  const res = computePlatformDipAssessment(extractDipInputsFromCase(emptyCase));
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'INCOMPLETE');
    assert.deepEqual(res.missingFields, ['income', 'loanAmount', 'propertyValue', 'termYears']);
  }
});

test('PRD-23 AC-3 / B23-4: platform DIP never completes lender AIP checklist or library AIP, while lender AIP does', () => {
  const platformFilename = buildPlatformDipDocumentName('KOF-2026-0042');
  assert.equal(isPlatformDipDocumentName(platformFilename), true);
  assert.equal(isPlatformDipDocumentName('Halifax Agreement in Principle.pdf'), false);
  assert.equal(isPlatformDipDocumentName('NatWest DIP.pdf'), false);

  const docsWithPlatformDipOnly = [
    {
      name: platformFilename,
      documentType: 'COMPLIANCE',
      createdAt: new Date('2026-12-07T00:00:00.000Z'),
    },
  ];

  const evalPlatformOnly = evaluateCaseCompliance({
    type: 'PURCHASE',
    stage: 'RESEARCH',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-07T00:00:00.000Z'),
    client: { portalEnabled: true },
    documents: docsWithPlatformDipOnly,
  });
  const aipItemPlatformOnly = evalPlatformOnly.phases
    .flatMap((phase) => phase.items)
    .find((item) => item.itemId === 'aip');
  assert.ok(aipItemPlatformOnly);
  assert.equal(aipItemPlatformOnly.status, 'pending');

  const libPlatformOnly = evaluateFirmDocumentLibrary(docsWithPlatformDipOnly);
  assert.equal(libPlatformOnly.find((row) => row.id === 'aip')?.uploaded, false);

  // Adding a genuine lender AIP completes both checklist AIP item and firm library AIP row
  const docsWithLenderAip = [
    ...docsWithPlatformDipOnly,
    {
      name: 'Halifax Agreement in Principle.pdf',
      documentType: 'LENDER',
      createdAt: new Date('2026-12-07T12:00:00.000Z'),
    },
  ];
  const evalWithLender = evaluateCaseCompliance({
    type: 'PURCHASE',
    stage: 'RESEARCH',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-07T00:00:00.000Z'),
    client: { portalEnabled: true },
    documents: docsWithLenderAip,
  });
  assert.equal(
    evalWithLender.phases.flatMap((phase) => phase.items).find((item) => item.itemId === 'aip')
      ?.status,
    'complete',
  );
  assert.equal(
    evaluateFirmDocumentLibrary(docsWithLenderAip).find((row) => row.id === 'aip')?.uploaded,
    true,
  );
});

test('PRD-23 AC-1 / AC-2 / AC-4 / AC-6: renders valid PDF, keeps insert-only versions, enforces NO_EMAIL on Send, writes DIP_GENERATED & DIP_SENT', async () => {
  const storedDocs: Array<{ name: string; storageUrl: string; sizeBytes: number }> = [];
  const audits: Array<{ action: string; diff: unknown }> = [];
  let emailsSent = 0;
  let tick = 1000;

  let currentCase = makeCaseSource();
  const deps: GeneratePlatformDipDeps = {
    findCase: async () => currentCase,
    getBoeRate: async () => ({
      value: 4.35,
      label: 'Bank of England 2yr Fixed (75% LTV)',
      asAt: '2026-10-31T00:00:00.000Z',
    }),
    renderPdf: async (snapshot) => {
      const buf = await renderToBuffer(
        React.createElement(PlatformDipDocument, {
          snapshot,
        }) as unknown as React.ReactElement<import('@react-pdf/renderer').DocumentProps>,
      );
      return Buffer.from(buf);
    },
    uploadPdf: async (_buffer, key) => `r2://${key}`,
    createDocument: async (_orgId, data) => {
      storedDocs.push({ name: data.name, storageUrl: data.storageUrl, sizeBytes: data.sizeBytes });
      return { document: data };
    },
    sendEmail: async () => {
      emailsSent += 1;
      return true;
    },
    audit: async (entry) => {
      audits.push({ action: entry.action, diff: entry.diff });
    },
    now: () => {
      tick += 500;
      return 1_796_640_000_000 + tick;
    },
  };

  // AC-1: Generate real PDF + audit
  const gen1 = await generateCasePlatformDip(
    { orgId: 'org_1', caseId: 'case_dip_1', userId: 'usr_1', deliver: false },
    deps,
  );
  assert.equal(gen1.ok, true);
  assert.equal(storedDocs.length, 1);
  assert.ok(storedDocs[0]!.sizeBytes > 500, 'Rendered PDF has non-trivial bytes');
  assert.equal(emailsSent, 0);
  assert.deepEqual(audits.map((a) => a.action), ['DIP_GENERATED']);

  // AC-2: Regenerate after income increase retains earlier document row + snapshot
  currentCase = makeCaseSource({
    factFind: {
      personalDetails: { hasJointApplicant: false },
      incomeDetails: { client1: { grossSalary: 62000 } },
      expenditureDetails: null,
      propertyDetails: null,
    },
  });
  const gen2 = await generateCasePlatformDip(
    { orgId: 'org_1', caseId: 'case_dip_1', userId: 'usr_1', deliver: true },
    deps,
  );
  assert.equal(gen2.ok, true);
  assert.equal(storedDocs.length, 2);
  assert.notEqual(storedDocs[0]!.storageUrl, storedDocs[1]!.storageUrl);
  assert.equal(emailsSent, 1);
  assert.deepEqual(audits.map((a) => a.action), ['DIP_GENERATED', 'DIP_GENERATED', 'DIP_SENT']);

  // AC-4: Client with blank email -> Generate works, Send returns NO_EMAIL without sending/writing
  currentCase = makeCaseSource({
    client: {
      id: 'cli_no_mail',
      firstName: 'NoMail',
      lastName: 'Client',
      email: '',
      annualIncome: 55000,
    },
  });
  const sendNoMail = await generateCasePlatformDip(
    { orgId: 'org_1', caseId: 'case_dip_1', deliver: true },
    deps,
  );
  assert.equal(sendNoMail.ok, false);
  if (!sendNoMail.ok) assert.equal(sendNoMail.code, 'NO_EMAIL');
  assert.equal(storedDocs.length, 2, 'NO_EMAIL did not create a document row');

  const genNoMail = await generateCasePlatformDip(
    { orgId: 'org_1', caseId: 'case_dip_1', deliver: false },
    deps,
  );
  assert.equal(genNoMail.ok, true);
  assert.equal(storedDocs.length, 3);
});
