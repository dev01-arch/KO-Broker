-- PRD-24: ExistingMortgage & RateEndAlert tables + indexes + constraints + RLS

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
  CREATE TYPE "ExistingRateType" AS ENUM ('FIXED', 'TRACKER', 'VARIABLE', 'DISCOUNT', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "ExistingMortgageSource" AS ENUM ('FACT_FIND', 'MANUAL', 'CASE_COMPLETION');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "RateEndWorkflowStatus" AS ENUM ('NOT_CONTACTED', 'CONTACTED', 'CASE_OPENED', 'DISMISSED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- ── existing_mortgages ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "existing_mortgages" (
  "id"               TEXT NOT NULL,
  "orgId"            TEXT NOT NULL,
  "clientId"         TEXT NOT NULL,
  "propertyId"       TEXT,
  "sourceCaseId"     TEXT,
  "lenderId"         TEXT,
  "lenderOtherName"  TEXT,
  "productName"      TEXT,
  "rateType"         "ExistingRateType" NOT NULL DEFAULT 'FIXED',
  "currentRate"      DOUBLE PRECISION,
  "balance"          DECIMAL(12,2),
  "monthlyPayment"   DECIMAL(12,2),
  "rateEndsAt"       TIMESTAMP(3),
  "ercAmount"        DECIMAL(12,2),
  "ercPct"           DECIMAL(6,4),
  "ercEndsAt"        TIMESTAMP(3),
  "termEndsAt"       TIMESTAMP(3),
  "accountReference" TEXT,
  "source"           "ExistingMortgageSource" NOT NULL DEFAULT 'MANUAL',
  "workflowStatus"   "RateEndWorkflowStatus" NOT NULL DEFAULT 'NOT_CONTACTED',
  "dismissedAt"      TIMESTAMP(3),
  "notes"            TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL,

  CONSTRAINT "existing_mortgages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "existing_mortgages_non_negative_check"
    CHECK (
      ("currentRate" IS NULL OR ("currentRate" >= 0 AND "currentRate" <= 50))
      AND ("balance" IS NULL OR "balance" >= 0)
      AND ("monthlyPayment" IS NULL OR "monthlyPayment" >= 0)
      AND ("ercAmount" IS NULL OR "ercAmount" >= 0)
      AND ("ercPct" IS NULL OR ("ercPct" >= 0 AND "ercPct" <= 100))
    )
);

CREATE INDEX IF NOT EXISTS "existing_mortgages_orgId_rateEndsAt_idx"
  ON "existing_mortgages"("orgId", "rateEndsAt");

CREATE INDEX IF NOT EXISTS "existing_mortgages_orgId_clientId_idx"
  ON "existing_mortgages"("orgId", "clientId");

CREATE INDEX IF NOT EXISTS "existing_mortgages_orgId_workflowStatus_idx"
  ON "existing_mortgages"("orgId", "workflowStatus");

ALTER TABLE "existing_mortgages"
  ADD CONSTRAINT "existing_mortgages_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "existing_mortgages_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "existing_mortgages_propertyId_fkey"
    FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "existing_mortgages_lenderId_fkey"
    FOREIGN KEY ("lenderId") REFERENCES "lenders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── rate_end_alerts ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "rate_end_alerts" (
  "id"                 TEXT NOT NULL,
  "orgId"              TEXT NOT NULL,
  "existingMortgageId" TEXT NOT NULL,
  "thresholdDays"      INTEGER NOT NULL,
  "recipientUserId"    TEXT,
  "recipientMemberId"  TEXT,
  "messageId"          TEXT,
  "sentAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "rate_end_alerts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rate_end_alerts_threshold_check"
    CHECK ("thresholdDays" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "rate_end_alerts_existingMortgageId_thresholdDays_key"
  ON "rate_end_alerts"("existingMortgageId", "thresholdDays");

CREATE INDEX IF NOT EXISTS "rate_end_alerts_orgId_sentAt_idx"
  ON "rate_end_alerts"("orgId", "sentAt");

ALTER TABLE "rate_end_alerts"
  ADD CONSTRAINT "rate_end_alerts_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "rate_end_alerts_existingMortgageId_fkey"
    FOREIGN KEY ("existingMortgageId") REFERENCES "existing_mortgages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Row Level Security ────────────────────────────────────────────────────────

ALTER TABLE "existing_mortgages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "existing_mortgages" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "existing_mortgages"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "existing_mortgages"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow update for same organisation" ON "existing_mortgages"
  FOR UPDATE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow delete for same organisation" ON "existing_mortgages"
  FOR DELETE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

ALTER TABLE "rate_end_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_end_alerts" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "rate_end_alerts"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "rate_end_alerts"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow update for same organisation" ON "rate_end_alerts"
  FOR UPDATE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow delete for same organisation" ON "rate_end_alerts"
  FOR DELETE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));
