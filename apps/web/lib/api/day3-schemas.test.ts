/**
 * Day-3 Combined Schema Zod validation tests (B-DB-1 .. B-DB-4).
 * Run: pnpm --filter @ko/db exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/api/day3-schemas.test.ts
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CreateCaseFeeSchema,
  CreateProtectionPolicySchema,
  ExistingProductSchema,
  UpdateCaseFeeSchema,
  UpdateCaseSchema,
  UpdateProtectionPolicySchema,
} from '@ko/types';

describe('Day-3 Combined Schema Validation (PRD-20, PRD-21, PRD-22, PRD-25)', () => {
  it('validates CreateProtectionPolicySchema and requires otherTypeName iff type is OTHER', () => {
    const missingOther = CreateProtectionPolicySchema.safeParse({
      clientId: 'client_1',
      type: 'OTHER',
      coverAmount: 100000,
      monthlyPremium: 25,
      status: 'QUOTED',
    });
    assert.equal(missingOther.success, false);

    const validOther = CreateProtectionPolicySchema.safeParse({
      clientId: 'client_1',
      type: 'OTHER',
      otherTypeName: 'Family Income Benefit',
      coverAmount: 250000,
      monthlyPremium: 32,
      termYears: 25,
      status: 'IN_FORCE',
      businessDoneAt: '2026-11-16',
    });
    assert.equal(validOther.success, true);
    if (validOther.success) {
      assert.equal(validOther.data.businessDoneAt, '2026-11-16T00:00:00.000Z');
    }

    const negativeCover = UpdateProtectionPolicySchema.safeParse({
      coverAmount: -1,
    });
    assert.equal(negativeCover.success, false);
  });

  it('validates CreateCaseFeeSchema money formatting, target requirement, and basis rules', () => {
    const missingTarget = CreateCaseFeeSchema.safeParse({
      feeKind: 'BROKER_FEE',
      basis: 'FIXED',
      amountExpected: '495.00',
    });
    assert.equal(missingTarget.success, false);

    const fixedFee = CreateCaseFeeSchema.safeParse({
      caseId: 'case_1',
      feeKind: 'BROKER_FEE',
      payer: 'CLIENT',
      basis: 'FIXED',
      amountExpected: 495,
      status: 'NOT_RECEIVED',
    });
    assert.equal(fixedFee.success, true);
    if (fixedFee.success) {
      assert.equal(fixedFee.data.amountExpected, '495.00');
    }

    const percentFee = CreateCaseFeeSchema.safeParse({
      caseId: 'case_1',
      feeKind: 'PROC_FEE',
      payer: 'LENDER',
      basis: 'PERCENT_OF_LOAN',
      percent: '0.35',
    });
    assert.equal(percentFee.success, true);

    const badDecimal = UpdateCaseFeeSchema.safeParse({
      amountReceived: '12.345',
    });
    assert.equal(badDecimal.success, false);

    const negativeFee = CreateCaseFeeSchema.safeParse({
      caseId: 'case_1',
      feeKind: 'BROKER_FEE',
      basis: 'FIXED',
      amountExpected: -50,
    });
    assert.equal(negativeFee.success, false);
  });

  it('validates ExistingProductSchema and UpdateCaseSchema comparisonNote + existingProduct', () => {
    const validExisting = ExistingProductSchema.safeParse({
      lenderName: 'Barclays Bank',
      productName: '2 Yr Fixed',
      currentRate: 5.29,
      rateEndsAt: '2026-12-31',
      outstandingBalance: 270000,
    });
    assert.equal(validExisting.success, true);
    if (validExisting.success) {
      assert.equal(validExisting.data.rateEndsAt, '2026-12-31T00:00:00.000Z');
    }

    const updateCase = UpdateCaseSchema.safeParse({
      comparisonNote: '  Only 1 specialist adverse credit lender available.  ',
      existingProduct: null,
    });
    assert.equal(updateCase.success, true);
    if (updateCase.success) {
      assert.equal(
        updateCase.data.comparisonNote,
        'Only 1 specialist adverse credit lender available.',
      );
      assert.equal(updateCase.data.existingProduct, null);
    }
  });
});
