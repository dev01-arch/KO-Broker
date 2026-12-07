import { prisma } from '@/lib/db';
import { isPrismaMissingColumnError } from '@/lib/api/prisma-errors';
import {
  caseAssignedToAdviserWhere,
  clientAssignedToAdviserWhere,
} from '@/lib/auth/adviser-scope';
import {
  COMMUNICATION_QUESTIONS,
  EXPERIENCE_QUESTIONS,
  YES_NO_QUESTIONS,
  computeSurveyOverallScore,
  surveyBelowExpected,
  type FeedbackAnswers,
} from '@/lib/survey/feedback-survey';

export type SurveyLifecycleStatus = 'Not sent' | 'Sent' | 'Submitted' | 'Expired';

export interface SurveyDocumentRef {
  id: string;
  name: string;
  storageUrl: string;
  caseId: string | null;
  clientId: string | null;
  createdAt: string;
}

export interface SurveyRatingsSummary {
  betterThanExpected: number;
  asExpected: number;
  belowExpectation: number;
  notApplicable: number;
  yesCount: number;
  noCount: number;
}

export interface CaseSurveySummary {
  caseId: string;
  caseReference: string;
  caseType: string;
  caseStage: string;
  clientId: string;
  clientName: string;
  canResend: boolean;
  status: SurveyLifecycleStatus;
  sentAt: string | null;
  expiresAt: string | null;
  submittedAt: string | null;
  belowExpected: boolean;
  overallScore: number | null;
  ratingsSummary: SurveyRatingsSummary | null;
  answers: FeedbackAnswers | null;
  comment: string | null;
  documents: SurveyDocumentRef[];
}

export interface ClientSurveysPayload {
  client: {
    id: string;
    referenceNumber: string;
    firstName: string;
    lastName: string;
    email: string;
    canResend: boolean;
  };
  latestSurvey: CaseSurveySummary | null;
  summary: {
    totalCases: number;
    sentCount: number;
    submittedCount: number;
    expiredCount: number;
    belowExpectedCount: number;
  };
  surveys: CaseSurveySummary[];
}

export interface CaseSurveySourceRecord {
  id: string;
  referenceNumber: string;
  type: string;
  stage: string;
  clientId: string;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
  factFind: {
    clientPreferences: unknown;
  } | null;
  surveyResponses?: Array<{
    sentAt: Date | string;
    expiresAt: Date | string;
    submittedAt?: Date | string | null;
    answers?: unknown;
    comment?: string | null;
    belowExpected?: boolean;
    overallScore?: number | null;
  }>;
  documents: Array<{
    id: string;
    name: string;
    storageUrl: string;
    caseId: string | null;
    clientId: string | null;
    createdAt: Date | string;
  }>;
}

export interface ClientSurveysSourceRecord {
  id: string;
  referenceNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  cases: Array<Omit<CaseSurveySourceRecord, 'clientId' | 'client'>>;
}

export interface SurveyReadDeps {
  findCase: (
    orgId: string,
    caseId: string,
    restrictToAdviserUserId?: string,
  ) => Promise<CaseSurveySourceRecord | null>;
  findClientWithCases: (
    orgId: string,
    clientId: string,
    restrictToAdviserUserId?: string,
  ) => Promise<ClientSurveysSourceRecord | null>;
  now: () => number;
}

const RATING_QUESTION_IDS = [
  ...EXPERIENCE_QUESTIONS.map((q) => q.id),
  ...COMMUNICATION_QUESTIONS.map((q) => q.id),
] as const;

const YES_NO_QUESTION_IDS = YES_NO_QUESTIONS.map((q) => q.id);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asIsoString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function isSurveyDocument(doc: { name: string; storageUrl: string }): boolean {
  const lowerName = doc.name.trim().toLowerCase();
  const lowerUrl = doc.storageUrl.trim().toLowerCase();
  return (
    lowerName === 'client feedback survey sent.txt' ||
    lowerName === 'survey response.txt' ||
    lowerUrl.includes('/survey-sent-') ||
    lowerUrl.includes('/survey-response-')
  );
}

function summariseAnswers(answers: FeedbackAnswers): {
  overallScore: number | null;
  ratingsSummary: SurveyRatingsSummary;
} {
  let betterThanExpected = 0;
  let asExpected = 0;
  let belowExpectation = 0;
  let notApplicable = 0;

  for (const id of RATING_QUESTION_IDS) {
    const val = answers[id];
    if (val === 'Better than expected') {
      betterThanExpected += 1;
    } else if (val === 'As expected') {
      asExpected += 1;
    } else if (val === 'Below expectation') {
      belowExpectation += 1;
    } else if (val === 'Not Applicable') {
      notApplicable += 1;
    }
  }

  let yesCount = 0;
  let noCount = 0;
  for (const id of YES_NO_QUESTION_IDS) {
    const val = answers[id];
    if (val === 'Yes') yesCount += 1;
    else if (val === 'No') noCount += 1;
  }

  return {
    overallScore: computeSurveyOverallScore(answers),
    ratingsSummary: {
      betterThanExpected,
      asExpected,
      belowExpectation,
      notApplicable,
      yesCount,
      noCount,
    },
  };
}

function toFeedbackAnswers(raw: unknown): FeedbackAnswers | null {
  const record = asRecord(raw);
  if (!record) return null;
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(record)) {
    if (typeof v === 'string') entries.push([k, v]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function toIsoTimestamp(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return asIsoString(value);
}

/**
 * Pure mapper converting a case + structured ClientSurveyResponse (when present) +
 * factFind.clientPreferences + survey Document rows into the PRD-28 API shape.
 */
export function buildCaseSurveySummary(
  record: CaseSurveySourceRecord,
  nowMs: number = Date.now(),
): CaseSurveySummary {
  const latestStructured = record.surveyResponses?.[0] ?? null;
  const preferences = asRecord(record.factFind?.clientPreferences);
  const access = asRecord(preferences?.surveyAccess);
  const response = asRecord(preferences?.feedbackSurvey);

  const sentAt = toIsoTimestamp(latestStructured?.sentAt) ?? asIsoString(access?.sentAt);
  const expiresAt = toIsoTimestamp(latestStructured?.expiresAt) ?? asIsoString(access?.expiresAt);
  const submittedAt =
    toIsoTimestamp(latestStructured?.submittedAt) ?? asIsoString(response?.submittedAt);

  const docs: SurveyDocumentRef[] = record.documents
    .filter((doc) => isSurveyDocument(doc))
    .map((doc) => ({
      id: doc.id,
      name: doc.name,
      storageUrl: doc.storageUrl,
      caseId: doc.caseId,
      clientId: doc.clientId,
      createdAt:
        doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    }));

  const hasResponseDoc = docs.some(
    (d) =>
      d.name.trim().toLowerCase() === 'survey response.txt' ||
      d.storageUrl.toLowerCase().includes('/survey-response-'),
  );
  const hasSentDoc = docs.some(
    (d) =>
      d.name.trim().toLowerCase() === 'client feedback survey sent.txt' ||
      d.storageUrl.toLowerCase().includes('/survey-sent-'),
  );

  let status: SurveyLifecycleStatus = 'Not sent';
  if (submittedAt || hasResponseDoc) {
    status = 'Submitted';
  } else if (sentAt || asIsoString(access?.token) || hasSentDoc) {
    if (expiresAt) {
      const expMs = new Date(expiresAt).getTime();
      status = Number.isNaN(expMs) || expMs < nowMs ? 'Expired' : 'Sent';
    } else if (sentAt || asIsoString(access?.token)) {
      status = 'Expired';
    } else {
      status = 'Sent';
    }
  }

  const answers =
    toFeedbackAnswers(latestStructured?.answers) ?? toFeedbackAnswers(response?.answers);
  const comment =
    asIsoString(latestStructured?.comment) ??
    asIsoString(response?.comment) ??
    (answers?.comment ? answers.comment : null);
  const belowExpected =
    latestStructured?.belowExpected === true ||
    response?.belowExpected === true ||
    (answers ? surveyBelowExpected(answers) : false);
  const stats = answers ? summariseAnswers(answers) : null;

  return {
    caseId: record.id,
    caseReference: record.referenceNumber,
    caseType: record.type,
    caseStage: record.stage,
    clientId: record.client.id,
    clientName: `${record.client.firstName} ${record.client.lastName}`.trim(),
    canResend: Boolean(record.client.email?.trim()),
    status,
    sentAt,
    expiresAt,
    submittedAt,
    belowExpected,
    overallScore: latestStructured?.overallScore ?? stats?.overallScore ?? null,
    ratingsSummary: stats?.ratingsSummary ?? null,
    answers,
    comment,
    documents: docs,
  };
}

const defaultDeps: SurveyReadDeps = {
  now: () => Date.now(),
  findCase: async (orgId, caseId, restrictToAdviserUserId) => {
    const baseWhere = {
      id: caseId,
      orgId,
      ...(restrictToAdviserUserId
        ? caseAssignedToAdviserWhere(restrictToAdviserUserId)
        : {}),
    };
    const baseSelect = {
      id: true,
      referenceNumber: true,
      type: true,
      stage: true,
      clientId: true,
      client: { select: { id: true, firstName: true, lastName: true, email: true } },
      factFind: { select: { clientPreferences: true } },
      documents: {
        where: { documentType: 'COMPLIANCE' as const },
        orderBy: { createdAt: 'desc' as const },
        select: {
          id: true,
          name: true,
          storageUrl: true,
          caseId: true,
          clientId: true,
          createdAt: true,
        },
      },
    };
    try {
      return await prisma.case.findFirst({
        where: baseWhere,
        select: {
          ...baseSelect,
          surveyResponses: {
            orderBy: { sentAt: 'desc' },
            take: 1,
            select: {
              sentAt: true,
              expiresAt: true,
              submittedAt: true,
              answers: true,
              comment: true,
              belowExpected: true,
              overallScore: true,
            },
          },
        },
      });
    } catch (error) {
      if (!isPrismaMissingColumnError(error)) throw error;
      return prisma.case.findFirst({ where: baseWhere, select: baseSelect });
    }
  },
  findClientWithCases: async (orgId, clientId, restrictToAdviserUserId) => {
    const baseWhere = {
      id: clientId,
      orgId,
      ...(restrictToAdviserUserId
        ? clientAssignedToAdviserWhere(restrictToAdviserUserId)
        : {}),
    };
    const caseBaseSelect = {
      id: true,
      referenceNumber: true,
      type: true,
      stage: true,
      factFind: { select: { clientPreferences: true } },
      documents: {
        where: { documentType: 'COMPLIANCE' as const },
        orderBy: { createdAt: 'desc' as const },
        select: {
          id: true,
          name: true,
          storageUrl: true,
          caseId: true,
          clientId: true,
          createdAt: true,
        },
      },
    };
    try {
      return await prisma.client.findFirst({
        where: baseWhere,
        select: {
          id: true,
          referenceNumber: true,
          firstName: true,
          lastName: true,
          email: true,
          cases: {
            orderBy: { createdAt: 'desc' },
            select: {
              ...caseBaseSelect,
              surveyResponses: {
                orderBy: { sentAt: 'desc' },
                take: 1,
                select: {
                  sentAt: true,
                  expiresAt: true,
                  submittedAt: true,
                  answers: true,
                  comment: true,
                  belowExpected: true,
                  overallScore: true,
                },
              },
            },
          },
        },
      });
    } catch (error) {
      if (!isPrismaMissingColumnError(error)) throw error;
      return prisma.client.findFirst({
        where: baseWhere,
        select: {
          id: true,
          referenceNumber: true,
          firstName: true,
          lastName: true,
          email: true,
          cases: {
            orderBy: { createdAt: 'desc' },
            select: caseBaseSelect,
          },
        },
      });
    }
  },
};

export async function getCaseSurveyForOrg(
  orgId: string,
  caseId: string,
  options?: { restrictToAdviserUserId?: string },
  deps: SurveyReadDeps = defaultDeps,
): Promise<{ survey: CaseSurveySummary } | { error: 'NOT_FOUND' }> {
  const row = await deps.findCase(orgId, caseId, options?.restrictToAdviserUserId);
  if (!row) return { error: 'NOT_FOUND' };
  return { survey: buildCaseSurveySummary(row, deps.now()) };
}

export async function listClientSurveysForOrg(
  orgId: string,
  clientId: string,
  options?: { restrictToAdviserUserId?: string },
  deps: SurveyReadDeps = defaultDeps,
): Promise<ClientSurveysPayload | { error: 'NOT_FOUND' }> {
  const client = await deps.findClientWithCases(
    orgId,
    clientId,
    options?.restrictToAdviserUserId,
  );
  if (!client) return { error: 'NOT_FOUND' };

  const nowMs = deps.now();
  const surveys = client.cases.map((c) =>
    buildCaseSurveySummary(
      {
        ...c,
        clientId: client.id,
        client: {
          id: client.id,
          firstName: client.firstName,
          lastName: client.lastName,
          email: client.email,
        },
      },
      nowMs,
    ),
  );

  // Latest survey prefers submitted responses by submittedAt, then sent invites by sentAt.
  const latestSurvey =
    [...surveys]
      .filter((s) => s.status !== 'Not sent')
      .sort((a, b) => {
        const aTime = new Date(a.submittedAt ?? a.sentAt ?? 0).getTime();
        const bTime = new Date(b.submittedAt ?? b.sentAt ?? 0).getTime();
        return bTime - aTime;
      })[0] ??
    surveys[0] ??
    null;

  return {
    client: {
      id: client.id,
      referenceNumber: client.referenceNumber,
      firstName: client.firstName,
      lastName: client.lastName,
      email: client.email,
      canResend: Boolean(client.email?.trim()),
    },
    latestSurvey,
    summary: {
      totalCases: surveys.length,
      sentCount: surveys.filter((s) => s.sentAt !== null || s.status === 'Sent').length,
      submittedCount: surveys.filter((s) => s.status === 'Submitted').length,
      expiredCount: surveys.filter((s) => s.status === 'Expired').length,
      belowExpectedCount: surveys.filter(
        (s) => s.status === 'Submitted' && s.belowExpected,
      ).length,
    },
    surveys,
  };
}
