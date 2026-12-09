/**
 * PRD-20 Phase 2 FE screening fixtures (FR-5..FR-7 / AC-1..AC-3 style).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyOverride,
  discardedReportLines,
  expectedComparisonsForProfiles,
  screenLendersForProfile,
} from './prd20-lender-screening.ts';

describe('PRD-20 Phase 2 lender screening fixtures', () => {
  it('adverse credit lists eligible first, discarded with reasons, and UNKNOWN for missing rules', () => {
    const rows = screenLendersForProfile(['ADVERSE_CREDIT']);
    assert.equal(expectedComparisonsForProfiles(['ADVERSE_CREDIT']), 1);
    assert.ok(rows.length >= 4);
    assert.equal(rows[0]?.outcome, 'ELIGIBLE');
    assert.ok(rows.some((r) => r.outcome === 'DISCARDED' && /defaults/i.test(r.reason)));
    assert.ok(
      rows.some(
        (r) =>
          r.outcome === 'UNKNOWN' && /Rule data not held — check with lender/i.test(r.reason),
      ),
    );
  });

  it('6x income multiple discards lenders citing the required multiple', () => {
    const rows = screenLendersForProfile(['HIGH_INCOME_MULTIPLE'], { incomeMultiple: 6 });
    const discarded = rows.filter((r) => r.outcome === 'DISCARDED');
    assert.ok(discarded.length >= 1);
    assert.ok(discarded.every((r) => /6\.0x|required 6/i.test(r.reason)));
  });

  it('interest-only discards below min income and override records a reason', () => {
    const rows = screenLendersForProfile(['INTEREST_ONLY']);
    assert.ok(rows.some((r) => r.outcome === 'DISCARDED' && /£75,000|75000/i.test(r.reason)));
    const idx = rows.findIndex((r) => r.outcome === 'DISCARDED');
    const next = applyOverride(rows, idx, 'BDM confirmed exception in writing.');
    assert.equal(next[idx]?.outcome, 'OVERRIDDEN');
    assert.match(next[idx]?.reason ?? '', /Broker override/i);
    assert.ok(discardedReportLines(next).some((line) => /Override recorded/i.test(line)));
  });
});
