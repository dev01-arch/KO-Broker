import { prisma } from '@/lib/db';
import { isPrismaMissingColumnError } from '@/lib/api/prisma-errors';
import { caseAssignedToAdviserWhere } from '@/lib/auth/adviser-scope';
import type { ReportDateRange } from '@/lib/reports/vulnerability-report';
import { summarizeFeedbackSurveys, type SurveyReport } from '@/lib/survey/feedback-survey';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export interface SurveyReportSourceRow {
  caseId: string;
  sentAt?: string | null;
  submittedAt?: string | null;
  belowExpected?: boolean;
}

/**
 * Merges structured ClientSurveyResponse rows with legacy FactFind.clientPreferences rows
 * deduplicated by caseId so Reports never double-count during the dual-write transition (FR-3).
 */
export function mergeAndSummarizeSurveySources(
  structuredRows: SurveyReportSourceRow[],
  factFindRows: SurveyReportSourceRow[],
  range: { from: string; to: string },
): SurveyReport {
  const seenCaseIds = new Set(structuredRows.map((row) => row.caseId));
  const merged = [
    ...structuredRows,
    ...factFindRows.filter((row) => !seenCaseIds.has(row.caseId)),
  ];
  return summarizeFeedbackSurveys(merged, range);
}

export async function getSurveyReportForOrg(
  orgId: string,
  range: ReportDateRange,
  options?: { restrictToAdviserUserId?: string },
): Promise<SurveyReport> {
  const adviser = options?.restrictToAdviserUserId;

  let structuredRows: SurveyReportSourceRow[] = [];
  try {
    const dbStructured = await prisma.clientSurveyResponse.findMany({
      where: {
        orgId,
        ...(adviser ? { case: caseAssignedToAdviserWhere(adviser) } : {}),
        OR: [{ sentAt: { gte: range.from } }, { submittedAt: { gte: range.from } }],
      },
      orderBy: { sentAt: 'desc' },
      select: {
        caseId: true,
        sentAt: true,
        submittedAt: true,
        belowExpected: true,
      },
    });
    structuredRows = dbStructured.map((row) => ({
      caseId: row.caseId,
      sentAt: row.sentAt.toISOString(),
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      belowExpected: row.belowExpected,
    }));
  } catch (error) {
    if (!isPrismaMissingColumnError(error)) throw error;
  }

  const factFinds = await prisma.factFind.findMany({
    where: {
      // Sending or submitting a survey saves the fact-find, so older rows cannot hold in-range dates.
      updatedAt: { gte: range.from },
      case: {
        orgId,
        ...(adviser ? caseAssignedToAdviserWhere(adviser) : {}),
      },
    },
    select: { caseId: true, clientPreferences: true },
  });

  const legacyRows: SurveyReportSourceRow[] = factFinds.map((row) => {
    const preferences = asRecord(row.clientPreferences);
    const access = asRecord(preferences?.surveyAccess);
    const response = asRecord(preferences?.feedbackSurvey);
    return {
      caseId: row.caseId,
      sentAt: typeof access?.sentAt === 'string' ? access.sentAt : null,
      submittedAt: typeof response?.submittedAt === 'string' ? response.submittedAt : null,
      belowExpected: response?.belowExpected === true,
    };
  });

  return mergeAndSummarizeSurveySources(structuredRows, legacyRows, {
    from: range.fromLabel,
    to: range.toLabel,
  });
}
