/**
 * PRD-20 Phase 1 tests: research-rules single source of truth, workflow checklist,
 * AI report generation & prompt, complianceCheck warnings, and CI grep guard (AC-1..AC-6).
 *
 * Run: pnpm --filter @ko/db exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/cases/prd20-research-rules.test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  evaluateComparisonAdvisory,
  evaluateResearch,
  RESEARCH_RULES,
} from './research-rules.ts';
import { verifyStageChecklist, type VerifyStageChecklistDeps } from '../compliance/workflow.ts';
import { buildReportPrompt } from '../ai/buildReportPrompt.ts';
import { runComplianceCheck, REQUIRED_SECTIONS } from '../ai/complianceCheck.ts';
import { createAiReportForOrg, type CreateAiReportDeps } from '../api/ai-data.ts';

function collectTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '_archived') {
        continue;
      }
      results.push(...collectTsFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(full);
    }
  }
  return results;
}

describe('PRD-20 research-rules (BR-1, BR-5)', () => {
  it('defines minComparisonProducts=3 as advisory and blocks only missing selection', () => {
    assert.equal(RESEARCH_RULES.minComparisonProducts, 3);
    assert.equal(RESEARCH_RULES.comparisonIsMandatory, false);

    const zeroProducts = evaluateResearch({ productsConsidered: [] });
    assert.equal(zeroProducts.hasSelectedProduct, false);
    assert.equal(zeroProducts.blocking.length, 1);
    assert.match(zeroProducts.blocking[0]!, /selected product must be confirmed/i);
    assert.equal(zeroProducts.advisory.length, 1);

    const oneUnselected = evaluateResearch({
      productsConsidered: [{ isSelected: false }],
      comparisonNote: null,
    });
    assert.equal(oneUnselected.hasSelectedProduct, false);
    assert.deepEqual(oneUnselected.blocking, ['A selected product must be confirmed.']);
    assert.equal(oneUnselected.advisory.length, 1);

    const oneWithoutNote = evaluateResearch({
      productsConsidered: [{ isSelected: true }],
      comparisonNote: '   ',
    });
    assert.equal(oneWithoutNote.hasSelectedProduct, true);
    assert.deepEqual(oneWithoutNote.blocking, []);
    assert.equal(oneWithoutNote.advisory.length, 1);
    assert.equal(oneWithoutNote.comparisonShortfallReason, null);

    const oneWithNote = evaluateResearch({
      productsConsidered: [{ isSelected: true }],
      comparisonNote: '  Adverse credit client: only Pepper Money fits policy. ',
    });
    assert.deepEqual(oneWithNote.blocking, []);
    assert.equal(oneWithNote.advisory.length, 1);
    assert.equal(oneWithNote.comparisonCount, 1);
    assert.equal(
      oneWithNote.comparisonShortfallReason,
      'Adverse credit client: only Pepper Money fits policy.',
    );

    const threeProducts = evaluateResearch({
      productsConsidered: [{ isSelected: true }, { isSelected: false }, { isSelected: false }],
    });
    assert.deepEqual(threeProducts.blocking, []);
    assert.deepEqual(threeProducts.advisory, []);
    assert.equal(threeProducts.comparisonCount, 3);
    assert.equal(evaluateComparisonAdvisory(3), null);
  });
});

describe('PRD-20 verifyStageChecklist RESEARCH (BR-2, AC-1..AC-3)', () => {
  it('moves 3-product rule to advisoryItems and allows 1 selected product without comparisonNote', async () => {
    const withNoteDeps: VerifyStageChecklistDeps = {
      findResearchCase: async () => ({
        selectedProduct: 'Pepper 2Yr',
        selectedLender: 'Pepper Money',
        comparisonNote: 'Only adverse credit lender passing DIP.',
        productsConsidered: [{ isSelected: true }],
      }),
    };
    const passRes = await verifyStageChecklist('case-1', 'org-1', 'RESEARCH', withNoteDeps);
    assert.equal(passRes.isComplete, true);
    assert.deepEqual(passRes.missingItems, []);
    assert.equal(passRes.advisoryItems.length, 1);

    const noNoteDeps: VerifyStageChecklistDeps = {
      findResearchCase: async () => ({
        selectedProduct: 'Pepper 2Yr',
        selectedLender: 'Pepper Money',
        comparisonNote: null,
        productsConsidered: [{ isSelected: true }],
      }),
    };
    const passNoNote = await verifyStageChecklist('case-1', 'org-1', 'RESEARCH', noNoteDeps);
    assert.equal(passNoNote.isComplete, true);
    assert.deepEqual(passNoNote.missingItems, []);
    assert.equal(passNoNote.advisoryItems.length, 1);

    const threeDeps: VerifyStageChecklistDeps = {
      findResearchCase: async () => ({
        selectedProduct: 'NatWest 5Yr',
        selectedLender: 'NatWest',
        comparisonNote: null,
        productsConsidered: [{ isSelected: true }, { isSelected: false }, { isSelected: false }],
      }),
    };
    const fullRes = await verifyStageChecklist('case-1', 'org-1', 'RESEARCH', threeDeps);
    assert.equal(fullRes.isComplete, true);
    assert.deepEqual(fullRes.missingItems, []);
    assert.deepEqual(fullRes.advisoryItems, []);
  });
});

describe('PRD-20 AI report generation, prompt & complianceCheck (BR-3, BR-4, AC-4, AC-5)', () => {
  it('generates suitability report with 1 selected product and optional comparisonNote', async () => {
    const capturedPrompts: string[] = [];
    const baseCase = {
      id: 'case-1',
      referenceNumber: 'KO-2026-100',
      type: 'REMORTGAGE',
      stage: 'RESEARCH',
      propertyValue: 400000,
      loanAmount: 280000,
      ltv: 70,
      termYears: 25,
      selectedLender: 'Halifax',
      selectedProduct: '5 Yr Fixed',
      selectedRate: 4.25,
      adviserNotes: null,
      comparisonNote: 'Single qualifying high-LTI lender for 6x multiple.',
      client: { isVulnerable: false, firstName: 'Jane', lastName: 'Doe' },
      factFind: { completedAt: new Date('2026-12-01T10:00:00Z') },
      productsConsidered: [{ id: 'p1', lenderName: 'Halifax', productName: '5 Yr Fixed', isSelected: true }],
    };

    const deps: CreateAiReportDeps = {
      findCase: async () => baseCase,
      isAiAvailable: () => true,
      callModel: async (messages) => {
        capturedPrompts.push(messages[1]?.content ?? '');
        return JSON.stringify({
          sections: [
            {
              id: 'client-introduction',
              title: 'Client Introduction',
              content: 'Fair value and Consumer Duty considered.',
              complianceFlag: 'OK',
              flagReason: null,
            },
          ],
        });
      },
      createReport: async (data) => ({ id: 'rep-1', ...data }),
      writeAuditLog: async () => {},
    };

    const result = await createAiReportForOrg(
      'org-1',
      { caseId: 'case-1', templateType: 'REMORTGAGE', generatedBy: 'user-1' },
      deps,
    );

    assert.equal('error' in result, false);
    assert.equal(capturedPrompts.length, 1);
    assert.match(capturedPrompts[0]!, /Products considered \(1\):/);
    assert.match(capturedPrompts[0]!, /Single qualifying high-LTI lender for 6x multiple\./);

    capturedPrompts.length = 0;
    const withoutNote = await createAiReportForOrg(
      'org-1',
      { caseId: 'case-1', templateType: 'REMORTGAGE' },
      {
        ...deps,
        findCase: async () => ({ ...baseCase, comparisonNote: null }),
      },
    );
    assert.equal('error' in withoutNote, false);
    assert.equal(capturedPrompts.length, 1);
    assert.match(capturedPrompts[0]!, /Products considered \(1\):/);
    assert.doesNotMatch(capturedPrompts[0]!, /Broker comparison shortfall justification/);
  });

  it('builds prompts cleanly and emits complianceCheck warning (not issue) when < 3 products', () => {
    const prompt = buildReportPrompt({
      templateType: 'FTB',
      client: { firstName: 'Alex' },
      caseData: { id: 'c1' },
      productsConsidered: [{ id: 'p1', isSelected: true }],
      selectedProduct: { id: 'p1', isSelected: true },
      comparisonCount: 1,
      comparisonShortfallReason: 'Specialist foreign national product.',
      isVulnerable: false,
    });
    assert.match(prompt, /Products considered \(1\):/);
    assert.match(prompt, /Specialist foreign national product\./);

    const sections = REQUIRED_SECTIONS.FTB.map((title) => ({
      id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      title,
      content: `${title} completed in line with Consumer Duty and fair value obligations.`,
      complianceFlag: 'OK' as const,
      flagReason: null,
    }));

    const checkOne = runComplianceCheck('FTB', sections, 1, false);
    assert.equal(checkOne.passed, true);
    assert.deepEqual(checkOne.issues, []);
    assert.equal(checkOne.warnings.length, 1);

    const checkThree = runComplianceCheck('FTB', sections, 3, false);
    assert.equal(checkThree.passed, true);
    assert.deepEqual(checkThree.issues, []);
    assert.deepEqual(checkThree.warnings, []);
  });
});

describe('PRD-20 AC-6 codebase grep guard', () => {
  it('ensures no < 3 product gating remains outside research-rules.ts in runtime backend code', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const webRoot = path.resolve(here, '../..');
    const scanDirs = [path.join(webRoot, 'app'), path.join(webRoot, 'lib')];
    const files = scanDirs.flatMap((d) => collectTsFiles(d));
    assert.ok(files.length > 10, `Expected runtime TS files to scan, found ${files.length}`);
    const allowedRel = `lib${path.sep}cases${path.sep}research-rules.ts`;

    const forbiddenPatterns = [
      /productsConsidered\.length\s*<\s*3/,
      /productsCount\s*<\s*3/,
      /At least 3 products must/i,
      /≥\s*3 products considered/,
    ];

    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(webRoot, file);
      if (rel === allowedRel) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of forbiddenPatterns) {
        if (pattern.test(content)) {
          violations.push(`${rel} matched ${pattern.toString()}`);
        }
      }
    }

    assert.deepEqual(violations, []);
  });
});
