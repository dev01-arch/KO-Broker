/**
 * Partitioned PRD Test Runner & Plain-English Guide
 *
 * Runs backend tests grouped by PRD (PRD-17 through PRD-28) and prints plain-English
 * explanations alongside live ✔ / ✖ test results so runs double as a walkthrough guide.
 *
 * Usage:
 *   pnpm test:prds              # Run all PRD suites
 *   pnpm test:prds 21 22        # Run only PRD-21 and PRD-22
 *   pnpm test:prds --verbose    # Include raw app debug logs inside test output
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface PrdSuiteSpec {
  id: string;
  title: string;
  businessProblem: string;
  whatTestsProve: string[];
  files: string[];
}

const PRD_SUITES: PrdSuiteSpec[] = [
  {
    id: 'PRD-17',
    title: 'Optional Client Email & Safe Portal Invites',
    businessProblem:
      'Brokers were blocked from saving clients who have no email address, and portal invites crashed instead of warning cleanly.',
    whatTestsProve: [
      'Clients can be created or updated with a blank email (`""`) while invalid typos like `"bad-email"` are still rejected.',
      'Status-only client updates never accidentally wipe out an existing email address.',
      'Inviting a no-email client to the portal returns a clear `422 NO_EMAIL` error before changing portal state or sending broken mail.',
    ],
    files: ['apps/web/lib/api/prd17-client-email.test.ts'],
  },
  {
    id: 'PRD-18',
    title: 'Case Milestone Dates & Pipeline Expiry Radars',
    businessProblem:
      'Key mortgage dates (AIP, Submitted, Offer, Expiry, Rate End) could not be reliably saved/cleared, timezone-shifted, or refreshed on dashboard countdowns.',
    whatTestsProve: [
      'Dates normalise cleanly to UTC midnight (no 1-day shift) and impossible dates like Feb 31 or years before 2000 are rejected.',
      'Clearing or updating dates leaves stage workflow intact and logs before/after `CASE_DATE_UPDATED` audit history.',
      'Dashboard radar counts ("offers ending in 14d", "rates ending in 90d") update immediately in UI caches.',
    ],
    files: ['apps/web/lib/api/prd18-case-dates.test.ts'],
  },
  {
    id: 'PRD-19',
    title: '25 MB Direct Document Uploads & Orphan Cleanup',
    businessProblem:
      'Uploads over ~4.5 MB hit web-server caps and timed out; errors sometimes came back as HTML instead of clean JSON.',
    whatTestsProve: [
      'Enforces a 25 MB limit across all 9 existing document formats for both Broker Dashboard and Client Portal.',
      'Strips unsafe directory traversal characters from filenames and verifies org/case folder ownership.',
      'Checks R2 storage metadata before confirming an upload, returns clean JSON errors (never HTML), and cleans up abandoned >24h uploads.',
    ],
    files: ['apps/web/lib/api/prd19-documents-upload.test.ts'],
  },
  {
    id: 'DB-DAY3',
    title: 'Combined Day-3 Database Schema Contracts',
    businessProblem:
      'Shared validation rules for Protection, Commission, Existing Product, and Comparison Notes had to be verified before migrating the database.',
    whatTestsProve: [
      'Protection schema enforces `"Other"` description text only when `"OTHER"` is selected.',
      'Commission schema enforces exact non-negative GBP formatting and requires a linked Case or Policy.',
      'Case update schemas validate existing mortgage snapshots and comparison justification notes cleanly.',
    ],
    files: ['apps/web/lib/api/day3-schemas.test.ts'],
  },
  {
    id: 'PRD-20',
    title: 'Flexible Lender Comparison (Removing Forced 3-Product Block)',
    businessProblem:
      'Brokers were forced to enter 3 mortgage products even when only 1 lender matched a specialist client.',
    whatTestsProve: [
      'Only 1 recommended product is mandatory; fewer than 3 products becomes a non-blocking advisory warning when a short written reason is supplied.',
      'Suitability report generation injects that shortfall reason into the AI prompt and emits warnings instead of blocking issues.',
      'Codebase grep guard confirms no duplicate `"< 3 products"` gate was left behind anywhere in runtime backend code.',
    ],
    files: ['apps/web/lib/cases/prd20-research-rules.test.ts'],
  },
  {
    id: 'PRD-21',
    title: 'Standalone Protection Insurance Tracking',
    businessProblem:
      'Life, Income Protection (IPI), Critical Illness (CIC), and combined cover had nowhere to be recorded or totalled outside a mortgage case.',
    whatTestsProve: [
      'Reuses KO insurer taxonomy and exact labels (*Income protection (IPI)*, *Critical illness cover (CIC)*).',
      'Enforces required custom descriptions for `"OTHER"` cover, ensures linked cases belong to the same client, and computes filter-aware cover/premium totals.',
      'Blocks read-only `VIEWER` accounts (`403`), restricts advisers to their own clients, isolates firms (`Org B` sees zero `Org A` rows), writes audit diffs, and degrades safely on `GET /api/clients/[id]` pre-migration.',
    ],
    files: ['apps/web/lib/api/prd21-protection.test.ts'],
  },
  {
    id: 'PRD-22',
    title: 'Broker Commission & Procuration Fee Tracking',
    businessProblem:
      'Broker fees (client-paid) and proc fees (lender-paid) were untracked, leaving leadership blind to expected vs received revenue.',
    whatTestsProve: [
      'Zero-float base-10 money maths: `0.35%` of `£270,000` equals `£945.00` to the exact penny (`Decimal`), rejecting negatives and conflicting payment states.',
      'Warns softly (never blocks) if a proc fee is entered before a lender is picked; deletes unpaid drafts cleanly while marking paid fees `WRITTEN_OFF` so audit history stays intact.',
      'Enforces commission RBAC (`VIEWER` & restricted financial flags blocked with `403`, `COMPLIANCE` read-only, firm-isolated), reconciles against all 7 seeded fixtures (`£4,427.50` expected = `£1,990.00` received + `£2,437.50` outstanding), caches & invalidates summary totals, and processes 5,000 rows in < 500 ms.',
    ],
    files: ['apps/web/lib/api/prd22-fees.test.ts'],
  },
  {
    id: 'PRD-23',
    title: 'Platform Decision in Principle (DIP) Indicative PDF',
    businessProblem:
      'Brokers had no early platform-only indicative borrowing assessment PDF that stays clearly separate from a lender-issued Agreement in Principle.',
    whatTestsProve: [
      'Calculates single & joint LTV, LTI, max borrowing, and monthly repayment deterministically via `formulas.ts` using latest BoE rates or adviser override (zero LLM math).',
      'Returns structured `INCOMPLETE` field lists when minimums (`income`, `loanAmount`, `propertyValue`, `termYears`) are missing and blocks `Send` with `422 NO_EMAIL` when email is blank while still allowing `Generate`.',
      'Renders valid `@react-pdf/renderer` bytes with KO branding/disclaimers, keeps insert-only document versions + `DIP_GENERATED`/`DIP_SENT` audits, and never satisfies the lender AIP checklist item.',
    ],
    files: [
      'apps/web/lib/documents/prd23-dip.test.ts',
      'apps/web/lib/documents/client-templates.test.ts',
    ],
  },
  {
    id: 'PRD-24',
    title: 'Mortgage Expiry & Rate-End Renewal Alerts',
    businessProblem:
      'Brokers had no structured view of clients’ existing mortgages with other lenders and received zero advance alerts before a fixed rate reverted to SVR.',
    whatTestsProve: [
      'Normalises existing mortgage rate-end dates at UTC midnight, assigns `red` (<=30d) / `amber` (<=90d) tones, and cleanly parses legacy Fact-Find `existingMortgages` JSON.',
      'Fires exactly one milestone alert per band (85d triggers 90-day once, then 30-day fires later), suppresses inactive, referred, dismissed, and open Remortgage/PT clients.',
      'Creates `ExistingMortgage` records on case `COMPLETION`, enforces `VIEWER` read-only blocks (`403`), adviser/org scoping, financial masking, and `CRON_SECRET` protection.',
    ],
    files: ['apps/web/lib/cases/prd24-rate-ends.test.ts'],
  },
  {
    id: 'PRD-25',
    title: 'Product Transfer Intake, Same-Lender Pairing & Savings',
    businessProblem:
      'Existing clients staying with the same lender lacked intake fields, rate-end enforcement, savings maths, and Product Transfer report selection.',
    whatTestsProve: [
      'Requires `rateEndsAt` on Product Transfer existing products and clearly rejects unsupported legacy options like *Bridge* or *Commercial* (`422`).',
      'Computes rate deltas and monthly/annual savings accurately and blocks adding offers from a different lender.',
      'Branches workflow & checklist so 1 same-lender offer advances without a 3-product gate, masks raw account numbers in AI prompts, and auto-selects `ReportTemplate.PRODUCT_TRANSFER`.',
    ],
    files: ['apps/web/lib/cases/prd25-product-transfer.test.ts'],
  },
  {
    id: 'PRD-26',
    title: 'Dual-Applicant AI Document Autofill & Portal Extraction',
    businessProblem:
      'Scanning a partner’s payslip or passport on a joint case could overwrite Applicant 1, and the Client Portal had no AI autofill endpoint.',
    whatTestsProve: [
      'Deterministic code guardrails strip any `client1*` fields when extracting for `CLIENT2` (even if an AI model mistakenly emits them) across every document category.',
      'Flags high/medium applicant name mismatches (`nameMatch`) when a partner’s document is uploaded under the wrong applicant tab.',
      'Supports direct 25 MB R2 `storageKey` extraction on both Broker and Portal routes, emits strictly zero-PII logs, preserves `surveyAccess`/`amlEvidence` on Portal saves, and preserves joint marital status.',
    ],
    files: [
      'apps/web/lib/ai/prd26-dual-applicant.test.ts',
      'apps/web/lib/api/case-applicants.test.ts',
    ],
  },
  {
    id: 'PRD-27',
    title: 'Bank of England Rate Feed Fix & Stale-Feed Alerting',
    businessProblem:
      'Market benchmark rates stopped updating due to discontinued series and a date bug that created corrupted `2030`/`2031` rows.',
    whatTestsProve: [
      'Targets BoE’s structured CSV endpoint with title verification and parses `"31 Oct 26"` / `"02 Dec 26"` correctly without turning the day into year `2031`.',
      'Purges corrupted future rows on ingest, skips duplicates idempotently on re-run, and retries failed series cleanly.',
      'Raises `> 40`-day staleness alerts and exposes `ratesStale` so outdated data is always surfaced honestly.',
    ],
    files: ['apps/web/lib/intelligence/boe-ingest.test.ts'],
  },
  {
    id: 'PRD-28',
    title: 'Client Survey Capture, Structured Table & Low-Score Alerts',
    businessProblem:
      'KO needed proof that client survey replies attach safely to both Case & Client records, fast indexed lookup without scanning FactFind JSON, and automatic adviser alerts on low scores.',
    whatTestsProve: [
      'Proves `surveyAccess` and `feedbackSurvey` survive fact-find edits saved *after* survey send and *after* survey submission (`VR-2`) while `ClientSurveyResponse` dual-writes cleanly (`BR-1`).',
      'Uses indexed SHA-256 `tokenHash` lookup without scanning FactFind JSON (`BR-2`), enforces 120-day expiry & idempotency (`B28-5`), logs `SURVEY_SENT`/`SURVEY_SUBMITTED` (`BR-5`), and alerts advisers on `belowExpected` responses (`BR-3`).',
      'Verifies `GET /api/clients/[id]/surveys`, `GET /api/cases/[id]/survey`, backfill mapping, and Reports deduplication so transition counts never double-count.',
    ],
    files: [
      'apps/web/lib/survey/prd28-survey.test.ts',
      'apps/web/lib/survey/feedback-survey.test.ts',
    ],
  },
  {
    id: 'API-SPEC',
    title: 'API Explorer Spec & Route Handler Documentation Guard',
    businessProblem:
      'New API endpoints can accidentally go undocumented or use tags missing from TAG_GROUPS, hiding them from /api-docs.',
    whatTestsProve: [
      'Verifies every tag on every endpoint in `spec.ts` exists inside `TAG_GROUPS` and no duplicate `(METHOD, path)` entries exist.',
      'Confirms all PRD-17 through PRD-28 endpoints are documented in `spec.ts` and backed by real Next.js `route.ts` handlers on disk.',
    ],
    files: ['apps/web/lib/api/spec.test.ts'],
  },
];

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const dbDir = path.join(repoRoot, 'packages', 'db');
const tsconfigPath = path.join(repoRoot, 'apps', 'web', 'tsconfig.json');
const localTsx = path.join(dbDir, 'node_modules', '.bin', 'tsx');
const useLocalTsx = fs.existsSync(localTsx);

const rawArgs = process.argv.slice(2);
const verbose = rawArgs.includes('--verbose') || rawArgs.includes('-v');
const filterTokens = rawArgs
  .filter((a) => !a.startsWith('-'))
  .map((a) => a.trim().toUpperCase());

const selectedSuites =
  filterTokens.length === 0
    ? PRD_SUITES
    : PRD_SUITES.filter((suite) =>
        filterTokens.some((tok) => {
          const normalizedSuite = suite.id.replace(/[^A-Z0-9]/g, '');
          const normalizedTok = tok.replace(/[^A-Z0-9]/g, '');
          return (
            suite.id.toUpperCase().includes(tok) ||
            normalizedSuite.includes(normalizedTok) ||
            suite.id.replace('PRD-', '') === tok
          );
        }),
      );

if (selectedSuites.length === 0) {
  console.error(
    `No PRD test suites matched filter: ${filterTokens.join(', ')}. Available: ${PRD_SUITES.map((s) => s.id).join(', ')}`,
  );
  process.exit(1);
}

interface SuiteSummaryRow {
  id: string;
  title: string;
  passed: number;
  failed: number;
  durationMs: number;
  ok: boolean;
}

const scorecard: SuiteSummaryRow[] = [];

console.log('');
console.log('==============================================================================');
console.log(' KO BROKER BACKEND — PRD TEST & EXPLANATION REPORT');
console.log('==============================================================================');
console.log(
  ` Running ${selectedSuites.length} PRD group(s) | Filter: ${filterTokens.length ? filterTokens.join(', ') : 'ALL'} | Logs: ${verbose ? 'verbose' : 'clean (use --verbose for raw logs)'}`,
);

for (const suite of selectedSuites) {
  console.log('');
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(` ${suite.id} — ${suite.title}`);
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(` Why we built it: ${suite.businessProblem}`);
  console.log(' What this test run proves:');
  for (const point of suite.whatTestsProve) {
    console.log(`   • ${point}`);
  }
  console.log(' Executed tests:');

  const relFiles = suite.files.map((f) => path.relative(dbDir, path.join(repoRoot, f)));
  const start = Date.now();

  const noColorEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };

  const res = useLocalTsx
    ? spawnSync(localTsx, ['--tsconfig', tsconfigPath, '--test', '--test-reporter=spec', ...relFiles], {
        cwd: dbDir,
        encoding: 'utf8',
        env: noColorEnv,
      })
    : spawnSync(
        'pnpm',
        ['--filter', '@ko/db', 'exec', 'tsx', '--tsconfig', tsconfigPath, '--test', '--test-reporter=spec', ...relFiles],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          env: noColorEnv,
        },
      );

  const durationMs = Date.now() - start;
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  const lines = combined.split(/\r?\n/);

  let passedCount = 0;
  let failedCount = 0;
  const checkLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const passMatch = /^ℹ pass (\d+)$/.exec(trimmed);
    if (passMatch) {
      passedCount = Number(passMatch[1]);
      continue;
    }
    const failMatch = /^ℹ fail (\d+)$/.exec(trimmed);
    if (failMatch) {
      failedCount = Number(failMatch[1]);
      continue;
    }

    if (verbose) {
      checkLines.push(`   ${line}`);
    } else if (/^\s*(?:▶|✔|✖)/.test(line)) {
      checkLines.push(`   ${line}`);
    }
  }

  for (const l of checkLines) {
    console.log(l);
  }

  const ok = res.status === 0 && failedCount === 0;
  if (!ok && !verbose) {
    console.log('   --- Full failure details ---');
    console.log(combined);
  }

  console.log(
    ` Result: ${ok ? 'PASS' : 'FAIL'} (${passedCount} passed, ${failedCount} failed, ${durationMs}ms)`,
  );

  scorecard.push({
    id: suite.id,
    title: suite.title,
    passed: passedCount,
    failed: failedCount,
    durationMs,
    ok,
  });
}

const totalPassed = scorecard.reduce((s, r) => s + r.passed, 0);
const totalFailed = scorecard.reduce((s, r) => s + r.failed, 0);
const totalMs = scorecard.reduce((s, r) => s + r.durationMs, 0);

console.log('');
console.log('==============================================================================');
console.log(' FINAL PRD SCORECARD');
console.log('==============================================================================');
for (const row of scorecard) {
  const statusTag = row.ok ? 'PASS' : 'FAIL';
  console.log(
    ` [${statusTag}] ${row.id.padEnd(8)} | ${String(row.passed).padStart(2)} passed, ${String(row.failed).padStart(2)} failed | ${String(row.durationMs).padStart(5)}ms | ${row.title}`,
  );
}
console.log('------------------------------------------------------------------------------');
console.log(
  ` TOTAL: ${totalPassed} passed, ${totalFailed} failed across ${scorecard.length} PRD group(s) in ${(totalMs / 1000).toFixed(2)}s`,
);
console.log('==============================================================================');

if (totalFailed > 0 || scorecard.some((r) => !r.ok)) {
  process.exit(1);
}
