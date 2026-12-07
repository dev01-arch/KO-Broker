-- PRD-28 Phase 2: Structured ClientSurveyResponse table + indexes + RLS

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

CREATE TABLE IF NOT EXISTS "client_survey_responses" (
  "id"            TEXT NOT NULL,
  "orgId"         TEXT NOT NULL,
  "clientId"      TEXT NOT NULL,
  "caseId"        TEXT NOT NULL,
  "tokenHash"     TEXT NOT NULL,
  "sentAt"        TIMESTAMP(3) NOT NULL,
  "expiresAt"     TIMESTAMP(3) NOT NULL,
  "submittedAt"   TIMESTAMP(3),
  "answers"       JSONB,
  "comment"       TEXT,
  "belowExpected" BOOLEAN NOT NULL DEFAULT false,
  "overallScore"  DOUBLE PRECISION,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,

  CONSTRAINT "client_survey_responses_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "client_survey_responses_tokenHash_key"
  ON "client_survey_responses"("tokenHash");

CREATE UNIQUE INDEX IF NOT EXISTS "client_survey_responses_caseId_tokenHash_key"
  ON "client_survey_responses"("caseId", "tokenHash");

CREATE INDEX IF NOT EXISTS "client_survey_responses_orgId_clientId_idx"
  ON "client_survey_responses"("orgId", "clientId");

CREATE INDEX IF NOT EXISTS "client_survey_responses_orgId_caseId_idx"
  ON "client_survey_responses"("orgId", "caseId");

CREATE INDEX IF NOT EXISTS "client_survey_responses_orgId_submittedAt_idx"
  ON "client_survey_responses"("orgId", "submittedAt");

CREATE INDEX IF NOT EXISTS "client_survey_responses_orgId_belowExpected_idx"
  ON "client_survey_responses"("orgId", "belowExpected");

ALTER TABLE "client_survey_responses"
  ADD CONSTRAINT "client_survey_responses_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "client_survey_responses_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "client_survey_responses_caseId_fkey"
    FOREIGN KEY ("caseId") REFERENCES "cases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Row Level Security ────────────────────────────────────────────────────────

ALTER TABLE "client_survey_responses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client_survey_responses" FORCE ROW LEVEL SECURITY;

CREATE POLICY "Allow select for same organisation" ON "client_survey_responses"
  FOR SELECT TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow insert for same organisation" ON "client_survey_responses"
  FOR INSERT TO authenticated
  WITH CHECK ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow update for same organisation" ON "client_survey_responses"
  FOR UPDATE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));

CREATE POLICY "Allow delete for same organisation" ON "client_survey_responses"
  FOR DELETE TO authenticated
  USING ("orgId" = (auth.jwt() ->> 'orgId'));
