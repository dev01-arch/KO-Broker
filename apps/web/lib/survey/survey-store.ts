import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@ko/db';
import { prisma } from '@/lib/db';
import { createDocumentForOrg } from '@/lib/api/documents-data';
import { isPrismaMissingColumnError } from '@/lib/api/prisma-errors';
import { logAuditEvent } from '@/lib/compliance/audit';
import { sendComplianceEmail } from '@/lib/notifications/email';
import { uploadToR2 } from '@/lib/storage/r2';
import {
  COMMUNICATION_QUESTIONS,
  EXPERIENCE_QUESTIONS,
  FEEDBACK_QUESTIONS,
  TEXT_QUESTIONS,
  YES_NO_QUESTIONS,
  computeSurveyOverallScore,
  feedbackAnswersValid,
  surveyBelowExpected,
  type FeedbackAnswers,
} from '@/lib/survey/feedback-survey';

const SURVEY_DAYS = 120;

export function hashSurveyToken(token: string): string {
  return createHash('sha256').update(token.trim()).digest('hex');
}

export interface StructuredSurveyInviteRecord {
  id: string;
  orgId: string;
  clientId: string;
  caseId: string;
  tokenHash: string;
  sentAt: Date;
  expiresAt: Date;
  submittedAt: Date | null;
  clientPreferences: unknown;
  firmName: string;
  firstName: string;
  lastName: string;
}

export interface SurveyStoreDeps {
  findCaseForSend: (orgId: string, caseId: string) => Promise<{
    id: string;
    client: { id: string; firstName: string; email: string };
    factFind: { clientPreferences: unknown } | null;
    organisation: { name: string } | null;
  } | null>;
  findFactFindByToken: (token: string) => Promise<{
    id: string;
    caseId: string;
    clientPreferences: unknown;
    case: {
      orgId: string;
      clientId: string;
      organisation: { name: string } | null;
      client: { firstName: string; lastName: string };
    };
  } | null>;
  mergePreferences: (
    caseId: string,
    existing: unknown,
    patch: Record<string, unknown>,
  ) => Promise<unknown>;
  sendEmail: typeof sendComplianceEmail;
  uploadText: typeof uploadToR2;
  createDocument: typeof createDocumentForOrg;
  now: () => number;
  generateToken: () => string;
  findStructuredInviteByTokenHash?: (
    tokenHash: string,
  ) => Promise<StructuredSurveyInviteRecord | null>;
  upsertStructuredSurvey?: (input: {
    orgId: string;
    clientId: string;
    caseId: string;
    tokenHash: string;
    sentAt: Date;
    expiresAt: Date;
    submittedAt?: Date | null;
    answers?: FeedbackAnswers | null;
    comment?: string | null;
    belowExpected?: boolean;
    overallScore?: number | null;
  }) => Promise<void>;
  notifyLowScoreAdviser?: (input: {
    orgId: string;
    clientId: string;
    caseId: string;
    clientName: string;
    overallScore: number | null;
    comment: string;
  }) => Promise<void>;
  writeAudit?: typeof logAuditEvent;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function mergePreferences(
  caseId: string,
  existing: unknown,
  patch: Record<string, unknown>,
) {
  const previous = asRecord(existing) ?? {};
  const clientPreferences = { ...previous, ...patch } as Prisma.InputJsonValue;
  return prisma.factFind.upsert({
    where: { caseId },
    create: { caseId, clientPreferences },
    update: { clientPreferences },
  });
}

async function defaultFindStructuredInviteByTokenHash(
  tokenHash: string,
): Promise<StructuredSurveyInviteRecord | null> {
  try {
    const row = await prisma.clientSurveyResponse.findUnique({
      where: { tokenHash },
      include: {
        organisation: { select: { name: true } },
        client: { select: { firstName: true, lastName: true } },
        case: { select: { factFind: { select: { clientPreferences: true } } } },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      orgId: row.orgId,
      clientId: row.clientId,
      caseId: row.caseId,
      tokenHash: row.tokenHash,
      sentAt: row.sentAt,
      expiresAt: row.expiresAt,
      submittedAt: row.submittedAt,
      clientPreferences: row.case.factFind?.clientPreferences ?? null,
      firmName: row.organisation?.name || 'Your adviser',
      firstName: row.client?.firstName || '',
      lastName: row.client?.lastName || '',
    };
  } catch (error) {
    if (isPrismaMissingColumnError(error)) return null;
    throw error;
  }
}

async function defaultUpsertStructuredSurvey(input: {
  orgId: string;
  clientId: string;
  caseId: string;
  tokenHash: string;
  sentAt: Date;
  expiresAt: Date;
  submittedAt?: Date | null;
  answers?: FeedbackAnswers | null;
  comment?: string | null;
  belowExpected?: boolean;
  overallScore?: number | null;
}): Promise<void> {
  try {
    await prisma.clientSurveyResponse.upsert({
      where: { tokenHash: input.tokenHash },
      create: {
        orgId: input.orgId,
        clientId: input.clientId,
        caseId: input.caseId,
        tokenHash: input.tokenHash,
        sentAt: input.sentAt,
        expiresAt: input.expiresAt,
        submittedAt: input.submittedAt ?? null,
        answers: (input.answers ?? undefined) as Prisma.InputJsonValue | undefined,
        comment: input.comment ?? null,
        belowExpected: input.belowExpected ?? false,
        overallScore: input.overallScore ?? null,
      },
      update: {
        sentAt: input.sentAt,
        expiresAt: input.expiresAt,
        ...(input.submittedAt !== undefined ? { submittedAt: input.submittedAt } : {}),
        ...(input.answers !== undefined
          ? { answers: input.answers as Prisma.InputJsonValue }
          : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
        ...(input.belowExpected !== undefined ? { belowExpected: input.belowExpected } : {}),
        ...(input.overallScore !== undefined ? { overallScore: input.overallScore } : {}),
      },
    });
  } catch (error) {
    if (isPrismaMissingColumnError(error)) return;
    throw error;
  }
}

async function defaultNotifyLowScoreAdviser(input: {
  orgId: string;
  clientId: string;
  caseId: string;
  clientName: string;
  overallScore: number | null;
  comment: string;
}): Promise<void> {
  const scoreLabel =
    input.overallScore !== null ? `Score ${input.overallScore.toFixed(2)}/3.00.` : '';
  const excerpt = input.comment.trim().slice(0, 160);
  await prisma.message.create({
    data: {
      orgId: input.orgId,
      caseId: input.caseId,
      clientId: input.clientId,
      direction: 'SYSTEM',
      channel: 'IN_APP',
      sourceType: 'SYSTEM',
      subject: `Low client survey feedback: ${input.clientName}`,
      body: [
        `${input.clientName} submitted a feedback survey flagged as below expectation.`,
        scoreLabel,
        excerpt ? `Comment: "${excerpt}"` : '',
      ]
        .filter(Boolean)
        .join(' '),
    },
  });
}

const defaultSurveyStoreDeps: SurveyStoreDeps = {
  // Explicit select avoids schema fields the live DB may not have migrated yet (e.g. profileTags).
  findCaseForSend: (orgId, caseId) =>
    prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        id: true,
        client: { select: { id: true, firstName: true, email: true } },
        factFind: { select: { clientPreferences: true } },
        organisation: { select: { name: true } },
      },
    }),
  findFactFindByToken: (token) =>
    prisma.factFind.findFirst({
      where: { clientPreferences: { path: ['surveyAccess', 'token'], equals: token } },
      select: {
        id: true,
        caseId: true,
        clientPreferences: true,
        case: {
          select: {
            orgId: true,
            clientId: true,
            organisation: { select: { name: true } },
            client: { select: { firstName: true, lastName: true } },
          },
        },
      },
    }),
  mergePreferences,
  sendEmail: sendComplianceEmail,
  uploadText: uploadToR2,
  createDocument: createDocumentForOrg,
  now: () => Date.now(),
  generateToken: () => randomBytes(24).toString('hex'),
  findStructuredInviteByTokenHash: defaultFindStructuredInviteByTokenHash,
  upsertStructuredSurvey: defaultUpsertStructuredSurvey,
  notifyLowScoreAdviser: defaultNotifyLowScoreAdviser,
  writeAudit: logAuditEvent,
};

export async function sendCaseSurveyLink(
  input: {
    orgId: string;
    caseId: string;
    origin: string;
    userId?: string;
  },
  deps: SurveyStoreDeps = defaultSurveyStoreDeps,
) {
  const caseRecord = await deps.findCaseForSend(input.orgId, input.caseId);
  if (!caseRecord) return { ok: false as const, code: 'NOT_FOUND' as const, message: 'Case not found' };
  const email = caseRecord.client.email?.trim();
  if (!email) return { ok: false as const, code: 'NO_EMAIL' as const, message: 'This client has no email address.' };

  const token = deps.generateToken();
  const tokenHash = hashSurveyToken(token);
  const nowMs = deps.now();
  const sentDate = new Date(nowMs);
  const expiresDate = new Date(nowMs + SURVEY_DAYS * 24 * 60 * 60 * 1000);
  const sentAt = sentDate.toISOString();
  const expiresAt = expiresDate.toISOString();

  await deps.mergePreferences(caseRecord.id, caseRecord.factFind?.clientPreferences, {
    surveyAccess: { token, sentAt, expiresAt },
  });

  if (deps.upsertStructuredSurvey) {
    await deps.upsertStructuredSurvey({
      orgId: input.orgId,
      clientId: caseRecord.client.id,
      caseId: caseRecord.id,
      tokenHash,
      sentAt: sentDate,
      expiresAt: expiresDate,
    });
  }

  const link = `${input.origin.replace(/\/$/, '')}/survey/${token}`;
  const firm = caseRecord.organisation?.name || 'Your adviser';
  const safeName = (caseRecord.client.firstName || 'Client').replace(/[&<>"]/g, '');
  const sent = await deps.sendEmail({
    orgId: input.orgId,
    caseId: caseRecord.id,
    clientId: caseRecord.client.id,
    to: email,
    subject: 'We would like your feedback',
    body: `Please tell us about the service you received: ${link}`,
    html: `<p>Dear ${safeName},</p><p>${firm} would like your feedback on the service you received.</p><p><a href="${link}">Open the feedback survey</a></p>`,
  });
  if (!sent) return { ok: false as const, code: 'DELIVERY_FAILED' as const, message: 'The email could not be delivered.' };

  const note = Buffer.from(`Feedback survey link sent ${sentAt}\n`);
  const storageUrl = await deps.uploadText(
    note,
    `orgs/${input.orgId}/cases/${caseRecord.id}/survey-sent-${nowMs}.txt`,
    'text/plain',
  );
  await deps.createDocument(input.orgId, {
    name: 'Client Feedback Survey sent.txt',
    documentType: 'COMPLIANCE',
    caseId: caseRecord.id,
    clientId: caseRecord.client.id,
    storageUrl,
    mimeType: 'text/plain',
    sizeBytes: note.byteLength,
    uploadedBy: input.userId,
  });

  if (deps.writeAudit) {
    await deps.writeAudit({
      orgId: input.orgId,
      userId: input.userId,
      entityType: 'Case',
      entityId: caseRecord.id,
      action: 'SURVEY_SENT',
      diff: { after: { clientId: caseRecord.client.id, sentAt, expiresAt } },
      notificationSent: true,
    });
  }

  return { ok: true as const, sent: true };
}

export async function readSurveyInvite(
  token: string,
  deps: SurveyStoreDeps = defaultSurveyStoreDeps,
) {
  const tokenHash = hashSurveyToken(token);

  if (deps.findStructuredInviteByTokenHash) {
    const structured = await deps.findStructuredInviteByTokenHash(tokenHash);
    if (structured) {
      const expiresMs = structured.expiresAt.getTime();
      if (Number.isNaN(expiresMs) || expiresMs < deps.now()) {
        return { error: 'EXPIRED' as const };
      }
      return {
        factFind: {
          id: structured.id,
          caseId: structured.caseId,
          clientPreferences: structured.clientPreferences,
          case: {
            orgId: structured.orgId,
            clientId: structured.clientId,
            organisation: { name: structured.firmName },
            client: { firstName: structured.firstName, lastName: structured.lastName },
          },
        },
        sentAt: structured.sentAt,
        expiresAt: structured.expiresAt,
        tokenHash: structured.tokenHash,
        firmName: structured.firmName,
        firstName: structured.firstName,
        lastName: structured.lastName,
        submitted: Boolean(structured.submittedAt),
      };
    }
  }

  const factFind = await deps.findFactFindByToken(token);
  if (!factFind) return { error: 'NOT_FOUND' as const };
  const access = asRecord(asRecord(factFind.clientPreferences)?.surveyAccess);
  const sentAtRaw = typeof access?.sentAt === 'string' ? access.sentAt : '';
  const expiresAt = typeof access?.expiresAt === 'string' ? access.expiresAt : '';
  const expiresMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  if (!expiresAt || Number.isNaN(expiresMs) || expiresMs < deps.now()) {
    return { error: 'EXPIRED' as const };
  }
  const response = asRecord(asRecord(factFind.clientPreferences)?.feedbackSurvey);
  const parsedSentAt = sentAtRaw ? new Date(sentAtRaw) : new Date(expiresMs - SURVEY_DAYS * 24 * 60 * 60 * 1000);
  return {
    factFind,
    sentAt: Number.isNaN(parsedSentAt.getTime()) ? new Date(expiresMs) : parsedSentAt,
    expiresAt: new Date(expiresMs),
    tokenHash,
    firmName: factFind.case.organisation?.name || 'Your adviser',
    firstName: factFind.case.client.firstName || '',
    lastName: factFind.case.client.lastName || '',
    submitted: Boolean(response?.submittedAt),
  };
}

export async function saveSurveyResponse(
  token: string,
  answers: FeedbackAnswers,
  comment: string,
  deps: SurveyStoreDeps = defaultSurveyStoreDeps,
) {
  const stored: FeedbackAnswers = {
    ...Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, String(value ?? '').trim()])),
    comment: comment.trim(),
  };
  if (!feedbackAnswersValid(stored)) {
    return { ok: false as const, message: 'Please answer each question.' };
  }
  const invite = await readSurveyInvite(token, deps);
  if ('error' in invite) {
    return { ok: false as const, message: invite.error === 'EXPIRED' ? 'This survey link has expired.' : 'This survey link is not valid.' };
  }
  if (invite.submitted) return { ok: true as const, alreadySubmitted: true };

  const nowMs = deps.now();
  const submittedDate = new Date(nowMs);
  const submittedAt = submittedDate.toISOString();
  const belowExpected = surveyBelowExpected(stored);
  const overallScore = computeSurveyOverallScore(stored);
  const savedComment = stored.comment.slice(0, 2000);

  await deps.mergePreferences(invite.factFind.caseId, invite.factFind.clientPreferences, {
    feedbackSurvey: { submittedAt, answers: stored, comment: savedComment, belowExpected },
  });

  if (deps.upsertStructuredSurvey) {
    await deps.upsertStructuredSurvey({
      orgId: invite.factFind.case.orgId,
      clientId: invite.factFind.case.clientId,
      caseId: invite.factFind.caseId,
      tokenHash: invite.tokenHash,
      sentAt: invite.sentAt,
      expiresAt: invite.expiresAt,
      submittedAt: submittedDate,
      answers: stored,
      comment: savedComment,
      belowExpected,
      overallScore,
    });
  }

  const lines = [
    `Submitted ${submittedAt}`,
    `Name: ${stored.firstName} ${stored.lastName}`,
    `Date: ${stored.responseDate}`,
    `Below expected: ${belowExpected ? 'yes' : 'no'}`,
    '',
    'Your experience',
    ...EXPERIENCE_QUESTIONS.map((question) => `${question.label} ${stored[question.id]}`),
    '',
    'Communications',
    ...COMMUNICATION_QUESTIONS.map((question) => `${question.label} ${stored[question.id]}`),
    '',
    ...YES_NO_QUESTIONS.map((question) => `${question.label} ${stored[question.id]}`),
    ...TEXT_QUESTIONS.map((question) => `${question.label} ${stored[question.id]}`),
    '',
    `Additional comments: ${savedComment}`,
  ];
  const body = Buffer.from(`${lines.join('\n')}\n`);
  const storageUrl = await deps.uploadText(
    body,
    `orgs/${invite.factFind.case.orgId}/cases/${invite.factFind.caseId}/survey-response-${nowMs}.txt`,
    'text/plain',
  );
  await deps.createDocument(invite.factFind.case.orgId, {
    name: 'Survey response.txt',
    documentType: 'COMPLIANCE',
    caseId: invite.factFind.caseId,
    clientId: invite.factFind.case.clientId,
    storageUrl,
    mimeType: 'text/plain',
    sizeBytes: body.byteLength,
  });

  if (belowExpected && deps.notifyLowScoreAdviser) {
    const clientName = `${stored.firstName} ${stored.lastName}`.trim() || 'Client';
    await deps.notifyLowScoreAdviser({
      orgId: invite.factFind.case.orgId,
      clientId: invite.factFind.case.clientId,
      caseId: invite.factFind.caseId,
      clientName,
      overallScore,
      comment: savedComment,
    });
  }

  if (deps.writeAudit) {
    await deps.writeAudit({
      orgId: invite.factFind.case.orgId,
      entityType: 'Case',
      entityId: invite.factFind.caseId,
      action: 'SURVEY_SUBMITTED',
      diff: {
        after: {
          clientId: invite.factFind.case.clientId,
          submittedAt,
          belowExpected,
          overallScore,
        },
      },
      notificationSent: belowExpected,
    });
  }

  return { ok: true as const, alreadySubmitted: false };
}

export interface LegacyFactFindSurveyRow {
  caseId: string;
  orgId: string;
  clientId: string;
  clientPreferences: unknown;
}

/**
 * Pure mapper converting a legacy FactFind JSON blob into a ClientSurveyResponse
 * upsert payload for idempotent migration backfill (BR-1 / AC-6).
 */
export function buildBackfillPayloadFromFactFind(row: LegacyFactFindSurveyRow) {
  const prefs = asRecord(row.clientPreferences);
  const access = asRecord(prefs?.surveyAccess);
  const response = asRecord(prefs?.feedbackSurvey);
  if (!access && !response) return null;

  const sentAtRaw = typeof access?.sentAt === 'string' ? access.sentAt : '';
  const expiresAtRaw = typeof access?.expiresAt === 'string' ? access.expiresAt : '';
  const submittedAtRaw = typeof response?.submittedAt === 'string' ? response.submittedAt : '';

  const sentAt = sentAtRaw ? new Date(sentAtRaw) : submittedAtRaw ? new Date(submittedAtRaw) : null;
  if (!sentAt || Number.isNaN(sentAt.getTime())) return null;

  const expiresAt = expiresAtRaw
    ? new Date(expiresAtRaw)
    : new Date(sentAt.getTime() + SURVEY_DAYS * 24 * 60 * 60 * 1000);
  if (Number.isNaN(expiresAt.getTime())) return null;

  const rawToken =
    typeof access?.token === 'string' && access.token.trim()
      ? access.token.trim()
      : `legacy:${row.caseId}:${sentAt.toISOString()}`;
  const tokenHash = hashSurveyToken(rawToken);

  const submittedAt =
    submittedAtRaw && !Number.isNaN(new Date(submittedAtRaw).getTime())
      ? new Date(submittedAtRaw)
      : null;

  const rawAnswers = asRecord(response?.answers);
  const answers = rawAnswers
    ? (Object.fromEntries(
        Object.entries(rawAnswers).filter(([, v]) => typeof v === 'string'),
      ) as FeedbackAnswers)
    : null;
  const comment =
    typeof response?.comment === 'string'
      ? response.comment.slice(0, 2000)
      : answers?.comment ?? null;
  const belowExpected =
    response?.belowExpected === true || (answers ? surveyBelowExpected(answers) : false);
  const overallScore = answers ? computeSurveyOverallScore(answers) : null;

  return {
    orgId: row.orgId,
    clientId: row.clientId,
    caseId: row.caseId,
    tokenHash,
    sentAt,
    expiresAt,
    submittedAt,
    answers,
    comment,
    belowExpected,
    overallScore,
  };
}

export async function backfillClientSurveyResponsesForOrg(orgId?: string) {
  const rows = await prisma.factFind.findMany({
    where: orgId ? { case: { orgId } } : undefined,
    select: {
      caseId: true,
      clientPreferences: true,
      case: { select: { orgId: true, clientId: true } },
    },
  });

  let scanned = 0;
  let upserted = 0;
  for (const row of rows) {
    scanned += 1;
    const payload = buildBackfillPayloadFromFactFind({
      caseId: row.caseId,
      orgId: row.case.orgId,
      clientId: row.case.clientId,
      clientPreferences: row.clientPreferences,
    });
    if (!payload) continue;
    await defaultUpsertStructuredSurvey(payload);
    upserted += 1;
  }

  return { scanned, upserted };
}

export { FEEDBACK_QUESTIONS };
