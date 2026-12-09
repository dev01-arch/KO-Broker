-- PRD-20 Phase 2: Case profile tags, structured LenderCriteria rules, CaseLenderScreening

-- Ensure auth.jwt() exists for shadow database / local validation
CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'auth' AND p.proname = 'jwt'
  ) THEN
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS 'SELECT ''{}''::jsonb;';
  END IF;
END $$;

-- ── Enum ──────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "LenderScreeningOutcome" AS ENUM ('ELIGIBLE', 'DISCARDED', 'UNKNOWN', 'OVERRIDDEN');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ── Case profile columns ──────────────────────────────────────────────────────

ALTER TABLE "cases"
  ADD COLUMN IF NOT EXISTS "profileTags"   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "profileParams" JSONB;

-- ── LenderCriteria structured niche rules ─────────────────────────────────────

ALTER TABLE "lender_criteria"
  ADD COLUMN IF NOT EXISTS "maxIncomeMultiple"          DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "incomeMultipleConditions"   JSONB,
  ADD COLUMN IF NOT EXISTS "interestOnlyMinIncome"      DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "interestOnlyMinEquityPct"   DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "acceptsAdverseCredit"       BOOLEAN,
  ADD COLUMN IF NOT EXISTS "adverseCreditNotes"         TEXT,
  ADD COLUMN IF NOT EXISTS "acceptsForeignNationals"    BOOLEAN,
  ADD COLUMN IF NOT EXISTS "foreignNationalNotes"       TEXT,
  ADD COLUMN IF NOT EXISTS "rulesVerifiedAt"            TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "rulesSource"                TEXT;

-- ── case_lender_screenings (insert-only audit) ────────────────────────────────

CREATE TABLE IF NOT EXISTS "case_lender_screenings" (
  "id"           TEXT NOT NULL,
  "orgId"        TEXT NOT NULL,
  "caseId"       TEXT NOT NULL,
  "batchId"      TEXT NOT NULL,
  "lenderId"     TEXT,
  "lenderName"   TEXT NOT NULL,
  "outcome"      "LenderScreeningOutcome" NOT NULL,
  "reasonCode"   TEXT,
  "reasonText"   TEXT NOT NULL,
  "ruleSnapshot" JSONB,
  "overrideReason" TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "case_lender_screenings_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "case_lender_screenings_orgId_caseId_createdAt_idx"
  ON "case_lender_screenings"("orgId", "caseId", "createdAt");

CREATE INDEX IF NOT EXISTS "case_lender_screenings_caseId_batchId_idx"
  ON "case_lender_screenings"("caseId", "batchId");

ALTER TABLE "case_lender_screenings"
  ADD CONSTRAINT "case_lender_screenings_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "case_lender_screenings_caseId_fkey"
    FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "case_lender_screenings_lenderId_fkey"
    FOREIGN KEY ("lenderId") REFERENCES "lenders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── RLS (select + insert only; no update/delete) ──────────────────────────────

ALTER TABLE "case_lender_screenings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "case_lender_screenings" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "case_lender_screenings"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "case_lender_screenings"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));
