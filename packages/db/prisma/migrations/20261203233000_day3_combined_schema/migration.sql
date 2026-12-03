-- Day-3 Combined Migration (B-DB-1 .. B-DB-4)
-- Includes:
--   - PRD-20: Case.comparisonNote
--   - PRD-25: Case.existingProduct
--   - PRD-21: ProtectionPolicy + enums + RLS
--   - PRD-22: CaseFee + enums + DB checks + RLS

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

-- ── New Enums ─────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "ProtectionType" AS ENUM ('LIFE', 'INCOME_PROTECTION', 'CRITICAL_ILLNESS', 'LIFE_AND_CI', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProtectionStatus" AS ENUM ('QUOTED', 'APPLIED', 'IN_FORCE', 'DECLINED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "FeeKind" AS ENUM ('BROKER_FEE', 'PROC_FEE');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "FeePayer" AS ENUM ('CLIENT', 'LENDER');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "FeeBasis" AS ENUM ('FIXED', 'PERCENT_OF_LOAN');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "FeeStatus" AS ENUM ('NOT_RECEIVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'WRITTEN_OFF');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ── Case columns (PRD-20 & PRD-25) ────────────────────────────────────────────

ALTER TABLE "cases"
  ADD COLUMN IF NOT EXISTS "comparisonNote"  TEXT,
  ADD COLUMN IF NOT EXISTS "existingProduct" JSONB;

-- ── protection_policies (PRD-21 B-DB-1) ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS "protection_policies" (
  "id"               TEXT NOT NULL,
  "orgId"            TEXT NOT NULL,
  "clientId"         TEXT NOT NULL,
  "caseId"           TEXT,
  "type"             "ProtectionType" NOT NULL,
  "otherTypeName"    TEXT,
  "provider"         TEXT,
  "policyNumber"     TEXT,
  "coverAmount"      DOUBLE PRECISION,
  "monthlyPremium"   DOUBLE PRECISION,
  "termYears"        INTEGER,
  "status"           "ProtectionStatus" NOT NULL DEFAULT 'QUOTED',
  "businessDoneAt"   TIMESTAMP(3),
  "assignedMemberId" TEXT,
  "notes"            TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL,

  CONSTRAINT "protection_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "protection_policies_non_negative_check"
    CHECK (
      ("coverAmount" IS NULL OR "coverAmount" >= 0)
      AND ("monthlyPremium" IS NULL OR "monthlyPremium" >= 0)
      AND ("termYears" IS NULL OR "termYears" > 0)
    )
);

CREATE INDEX IF NOT EXISTS "protection_policies_orgId_clientId_idx"
  ON "protection_policies"("orgId", "clientId");

CREATE INDEX IF NOT EXISTS "protection_policies_orgId_status_idx"
  ON "protection_policies"("orgId", "status");

ALTER TABLE "protection_policies"
  ADD CONSTRAINT "protection_policies_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "protection_policies_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "protection_policies_caseId_fkey"
    FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "protection_policies_assignedMemberId_fkey"
    FOREIGN KEY ("assignedMemberId") REFERENCES "organisation_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── case_fees (PRD-22 B-DB-2) ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "case_fees" (
  "id"                  TEXT NOT NULL,
  "orgId"               TEXT NOT NULL,
  "caseId"              TEXT,
  "protectionPolicyId"  TEXT,
  "productConsideredId" TEXT,
  "feeKind"             "FeeKind" NOT NULL,
  "payer"               "FeePayer" NOT NULL,
  "amountExpected"      DECIMAL(12,2) NOT NULL,
  "basis"               "FeeBasis" NOT NULL DEFAULT 'FIXED',
  "percent"             DECIMAL(6,4),
  "status"              "FeeStatus" NOT NULL DEFAULT 'NOT_RECEIVED',
  "amountReceived"      DECIMAL(12,2) NOT NULL DEFAULT 0,
  "receivedAt"          TIMESTAMP(3),
  "dueAt"               TIMESTAMP(3),
  "reference"           TEXT,
  "notes"               TEXT,
  "createdBy"           TEXT NOT NULL,
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"           TIMESTAMP(3) NOT NULL,

  CONSTRAINT "case_fees_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "case_fees_target_check"
    CHECK ("caseId" IS NOT NULL OR "protectionPolicyId" IS NOT NULL),
  CONSTRAINT "case_fees_non_negative_check"
    CHECK (
      "amountExpected" >= 0
      AND "amountReceived" >= 0
      AND ("percent" IS NULL OR "percent" >= 0)
    )
);

CREATE INDEX IF NOT EXISTS "case_fees_orgId_caseId_idx"
  ON "case_fees"("orgId", "caseId");

CREATE INDEX IF NOT EXISTS "case_fees_orgId_status_idx"
  ON "case_fees"("orgId", "status");

CREATE INDEX IF NOT EXISTS "case_fees_orgId_dueAt_idx"
  ON "case_fees"("orgId", "dueAt");

ALTER TABLE "case_fees"
  ADD CONSTRAINT "case_fees_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "case_fees_caseId_fkey"
    FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "case_fees_protectionPolicyId_fkey"
    FOREIGN KEY ("protectionPolicyId") REFERENCES "protection_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "case_fees_productConsideredId_fkey"
    FOREIGN KEY ("productConsideredId") REFERENCES "products_considered"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Row Level Security (B-DB-4) ───────────────────────────────────────────────

ALTER TABLE "protection_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "protection_policies" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "protection_policies"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "protection_policies"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow update for same organisation" ON "protection_policies"
  FOR UPDATE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow delete for same organisation" ON "protection_policies"
  FOR DELETE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

ALTER TABLE "case_fees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "case_fees" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "case_fees"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "case_fees"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow update for same organisation" ON "case_fees"
  FOR UPDATE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow delete for same organisation" ON "case_fees"
  FOR DELETE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));
