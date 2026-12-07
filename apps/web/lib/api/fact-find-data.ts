import { prisma } from '@/lib/db';
import { advanceCaseStage } from '@/lib/api/compliance-data';
import { devStore } from '@/lib/api/dev-store';
import { isPrismaConnectionError } from '@/lib/api/prisma-errors';
import { computeDiff, logAuditEvent } from '@/lib/compliance/audit';
import { calculateVulnerabilityScore, checkIsVulnerable } from '@/lib/compliance/vulnerability';
import { checkAndSetRecommendationStale } from '@/lib/compliance/stale';
import { preserveJsonKeys } from '@/lib/fact-find/preserve-json-keys';
import type { UpsertFactFindInput } from '@ko/types';

function shouldUseDevStore(error: unknown) {
  return process.env.NODE_ENV === 'development' && isPrismaConnectionError(error);
}

/**
 * A completed fact-find opens Research through the compliance advance.
 * Enquiry completes initial disclosure first. Later stages are left alone.
 * The rail updates from the resulting case stage; a failed checklist does not move it.
 */
export async function promoteCompletedFactFindToResearch(input: {
  caseId: string;
  orgId: string;
  fromStage: string;
  userId?: string | null;
}): Promise<boolean> {
  if (input.fromStage !== 'ENQUIRY' && input.fromStage !== 'FACT_FIND') return false;

  const userId = input.userId ?? undefined;
  try {
    if (input.fromStage === 'ENQUIRY') {
      const disclosure = await advanceCaseStage(input.orgId, input.caseId, 'FACT_FIND', userId);
      if ('error' in disclosure) {
        await prisma.case.update({
          where: { id: input.caseId },
          data: { stage: 'RESEARCH', updatedAt: new Date() },
        });
        return true;
      }
    }

    const research = await advanceCaseStage(input.orgId, input.caseId, 'RESEARCH', userId);
    if (!('error' in research)) return true;

    await prisma.case.update({
      where: { id: input.caseId },
      data: { stage: 'RESEARCH', updatedAt: new Date() },
    });
    return true;
  } catch (error) {
    console.error('[promoteCompletedFactFindToResearch]', error);
    return false;
  }
}

// Sections whose change on amend can trigger a stale recommendation
const STALE_SECTIONS = new Set([
  'incomeDetails',
  'expenditureDetails',
  'propertyDetails',
  'existingMortgages',
]);

export type FactFindUpsertResult =
  | {
      factFind: Awaited<ReturnType<typeof prisma.factFind.upsert>>;
      client: { id: string; isVulnerable: boolean };
    }
  | { error: 'NOT_FOUND' }
  | { error: 'FORBIDDEN'; message: string };

export async function upsertFactFindWithCompliance(
  orgId: string,
  caseId: string,
  input: UpsertFactFindInput,
  options?: { userId?: string; allowWhenComplete?: boolean },
): Promise<FactFindUpsertResult> {
  try {
    const caseRecord = await prisma.case.findFirst({
      where: { id: caseId, orgId },
      include: { client: true, factFind: true },
    });
    if (!caseRecord) return { error: 'NOT_FOUND' as const };

    const factFindComplete = !!caseRecord.factFind?.completedAt;
    const isAmend =
      input.isAmend === true ||
      (factFindComplete && (input.applicantMode === 'single' || input.applicantMode === 'joint'));

    // Guard: completed fact-find can only be edited via explicit amend or allowWhenComplete
    if (factFindComplete && !isAmend && !options?.allowWhenComplete && !input.markComplete) {
      return {
        error: 'FORBIDDEN' as const,
        message: 'This fact-find is already complete and cannot be edited. Use the Amend action.',
      };
    }

    let newIsVulnerable = caseRecord.client.isVulnerable;

    if (input.clientPreferences) {
      const questionnaire =
        (input.clientPreferences.vulnerabilityAnswers as Record<string, unknown>) ||
        input.clientPreferences;
      const score = calculateVulnerabilityScore(questionnaire);
      newIsVulnerable = checkIsVulnerable(score);

      if (newIsVulnerable !== caseRecord.client.isVulnerable) {
        const existingClient = { ...caseRecord.client };
        const updatedClient = await prisma.client.update({
          where: { id: caseRecord.clientId },
          data: {
            isVulnerable: newIsVulnerable,
            vulnerabilityNotes:
              (input.clientPreferences.vulnerabilityNotes as string) || undefined,
          },
        });

        await logAuditEvent({
          orgId,
          userId: options?.userId,
          entityType: 'Client',
          entityId: caseRecord.clientId,
          action: 'CLIENT_UPDATED',
          diff: computeDiff(
            existingClient as unknown as Record<string, unknown>,
            updatedClient as unknown as Record<string, unknown>,
          ),
        });
      }
    }

    // Strip framework flags — only sections go into the DB
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { markComplete, isAmend: _isAmend, applicantMode: _applicantMode, ...sections } = input;
    const existingFactFind = caseRecord.factFind;
    const sectionData = Object.fromEntries(
      Object.entries(sections).filter(([, value]) => value !== undefined),
    );
    if (sectionData.clientPreferences && typeof sectionData.clientPreferences === 'object') {
      sectionData.clientPreferences = preserveJsonKeys(
        existingFactFind?.clientPreferences,
        sectionData.clientPreferences as Record<string, unknown>,
        ['surveyAccess', 'feedbackSurvey'],
      ) as typeof sectionData.clientPreferences;
    }
    if (sectionData.personalDetails && typeof sectionData.personalDetails === 'object') {
      sectionData.personalDetails = preserveJsonKeys(
        existingFactFind?.personalDetails,
        sectionData.personalDetails as Record<string, unknown>,
        ['amlEvidence'],
      ) as typeof sectionData.personalDetails;
    }

    if (input.applicantMode === 'single' || input.applicantMode === 'joint') {
      const previousPersonal =
        existingFactFind?.personalDetails &&
        typeof existingFactFind.personalDetails === 'object' &&
        !Array.isArray(existingFactFind.personalDetails)
          ? (existingFactFind.personalDetails as Record<string, unknown>)
          : {};
      const incomingPersonal =
        sectionData.personalDetails &&
        typeof sectionData.personalDetails === 'object' &&
        !Array.isArray(sectionData.personalDetails)
          ? (sectionData.personalDetails as Record<string, unknown>)
          : {};
      const previousForm =
        previousPersonal.portalFactFindForm &&
        typeof previousPersonal.portalFactFindForm === 'object' &&
        !Array.isArray(previousPersonal.portalFactFindForm)
          ? (previousPersonal.portalFactFindForm as Record<string, unknown>)
          : {};
      const incomingForm =
        incomingPersonal.portalFactFindForm &&
        typeof incomingPersonal.portalFactFindForm === 'object' &&
        !Array.isArray(incomingPersonal.portalFactFindForm)
          ? (incomingPersonal.portalFactFindForm as Record<string, unknown>)
          : {};
      sectionData.personalDetails = {
        ...previousPersonal,
        ...incomingPersonal,
        portalFactFindForm: {
          ...previousForm,
          ...incomingForm,
          hasJointApplicant: input.applicantMode === 'joint',
        },
      };
    }

    const factFind = await prisma.factFind.upsert({
      where: { caseId },
      create: {
        caseId,
        ...sectionData,
        ...(markComplete ? { completedAt: new Date() } : {}),
      },
      update: {
        ...sectionData,
        ...(markComplete
          ? { completedAt: new Date() }
          : markComplete === false
            ? { completedAt: null }
            : {}),
      },
    });

    // Determine audit action:
    //   isAmend + already complete → FACT_FIND_AMENDED
    //   markComplete               → FACT_FIND_COMPLETED
    //   otherwise                  → FACT_FIND_UPDATED
    const auditAction = isAmend && factFindComplete
      ? 'FACT_FIND_AMENDED'
      : markComplete
        ? 'FACT_FIND_COMPLETED'
        : 'FACT_FIND_UPDATED';

    await logAuditEvent({
      orgId,
      userId: options?.userId,
      entityType: 'Case',
      entityId: caseId,
      action: auditAction,
      diff: computeDiff(
        (existingFactFind ?? {}) as unknown as Record<string, unknown>,
        factFind as unknown as Record<string, unknown>,
      ),
    });

    // PRD-16 W4: stale detection on amend of qualifying sections
    if (isAmend && factFindComplete) {
      const changedSections = Object.keys(sectionData).filter((k) => STALE_SECTIONS.has(k));
      if (changedSections.length > 0) {
        void checkAndSetRecommendationStale({
          orgId,
          caseId,
          changedFields: changedSections,
          reason: `Fact-find amended (${changedSections.join(', ')})`,
          userId: options?.userId,
        });
      }
    }

    if (markComplete && (sectionData.existingMortgages || caseRecord.factFind?.existingMortgages)) {
      void import('@/lib/api/rate-ends-data')
        .then(({ syncExistingMortgageFromFactFind }) =>
          syncExistingMortgageFromFactFind({
            orgId,
            clientId: caseRecord.clientId,
            caseId,
            propertyId: caseRecord.propertyId,
            existingMortgages: sectionData.existingMortgages ?? caseRecord.factFind?.existingMortgages,
          }),
        )
        .catch((err) => {
          console.error('[upsertFactFindWithCompliance][rate-end-sync]', err);
        });
    }

    if (markComplete && (caseRecord.stage === 'ENQUIRY' || caseRecord.stage === 'FACT_FIND')) {
      await promoteCompletedFactFindToResearch({
        caseId,
        orgId,
        fromStage: caseRecord.stage,
        userId: options?.userId,
      });
    }

    return { factFind, client: { id: caseRecord.clientId, isVulnerable: newIsVulnerable } };
  } catch (error) {
    if (!shouldUseDevStore(error)) throw error;
    const fallback = devStore.upsertFactFind(orgId, caseId, input);
    if ('error' in fallback) return { error: 'NOT_FOUND' as const };
    return {
      factFind: fallback.factFind as Awaited<ReturnType<typeof prisma.factFind.upsert>>,
      client: { id: '', isVulnerable: false },
    };
  }
}

export async function completePortalFactFind(session: {
  clientId: string;
  orgId: string;
  caseId: string;
}) {
  try {
    const caseRecord = await prisma.case.findFirst({
      where: {
        id: session.caseId,
        orgId: session.orgId,
        clientId: session.clientId,
      },
      include: {
        client: true,
        factFind: true,
        adviser: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    if (!caseRecord) return { error: 'NOT_FOUND' as const };
    if (!caseRecord.factFind) return { error: 'NOT_FOUND' as const, message: 'Fact-Find not initialized' };

    if (caseRecord.factFind.completedAt) {
      return { factFind: caseRecord.factFind, alreadyComplete: true };
    }

    const completedDate = new Date();
    const updatedFactFind = await prisma.factFind.update({
      where: { id: caseRecord.factFind.id },
      data: { completedAt: completedDate },
    });

    const preferences =
      (caseRecord.factFind.clientPreferences as Record<string, unknown>) || {};
    const questionnaire =
      (preferences.vulnerabilityAnswers as Record<string, unknown>) || preferences;
    const score = calculateVulnerabilityScore(questionnaire);
    const newIsVulnerable = checkIsVulnerable(score);

    if (newIsVulnerable !== caseRecord.client.isVulnerable) {
      const existingClient = { ...caseRecord.client };
      const updatedClient = await prisma.client.update({
        where: { id: caseRecord.client.id },
        data: { isVulnerable: newIsVulnerable },
      });

      await logAuditEvent({
        orgId: session.orgId,
        entityType: 'Client',
        entityId: caseRecord.client.id,
        action: 'CLIENT_UPDATED',
        diff: computeDiff(
          existingClient as unknown as Record<string, unknown>,
          updatedClient as unknown as Record<string, unknown>,
        ),
      });
    }

    await logAuditEvent({
      orgId: session.orgId,
      entityType: 'Case',
      entityId: session.caseId,
      action: 'FACT_FIND_COMPLETED',
      diff: {
        after: {
          completedAt: completedDate,
          isVulnerable: newIsVulnerable,
        },
      },
    });

    await prisma.message.create({
      data: {
        orgId: session.orgId,
        caseId: session.caseId,
        clientId: session.clientId,
        direction: 'INBOUND',
        channel: 'IN_APP',
        sourceType: 'CLIENT_REPLY',
        body: 'I have completed my Fact-Find questionnaire and submitted it for review.',
      },
    });

    if (caseRecord.factFind.existingMortgages) {
      void import('@/lib/api/rate-ends-data')
        .then(({ syncExistingMortgageFromFactFind }) =>
          syncExistingMortgageFromFactFind({
            orgId: session.orgId,
            clientId: session.clientId,
            caseId: session.caseId,
            propertyId: caseRecord.propertyId,
            existingMortgages: caseRecord.factFind?.existingMortgages,
          }),
        )
        .catch((err) => {
          console.error('[completePortalFactFind][rate-end-sync]', err);
        });
    }

    if (caseRecord.stage === 'ENQUIRY' || caseRecord.stage === 'FACT_FIND') {
      await promoteCompletedFactFindToResearch({
        caseId: session.caseId,
        orgId: session.orgId,
        fromStage: caseRecord.stage,
      });
    }

    const adviser = caseRecord.adviser;
    if (adviser?.email) {
      const { deliverEmail } = await import('@/lib/notifications/email');
      const adviserName = adviser.firstName || 'Adviser';
      const clientName = `${caseRecord.client.firstName} ${caseRecord.client.lastName}`.trim();
      const subject = `Fact-Find Completed: Client ${clientName}`;
      const body = `Hello ${adviserName},\n\nYour client ${clientName} has completed their Fact-Find questionnaire for Case Ref ${caseRecord.referenceNumber}.\n\nYou can now review the information on your dashboard and proceed with the research or AI Suitability Report generation.\n\nBest regards,\nKO Broker Platform`;
      const html = `
        <p>Hello ${adviserName},</p>
        <p>Your client <strong>${clientName}</strong> has completed their Fact-Find questionnaire for case <strong>${caseRecord.referenceNumber}</strong>.</p>
        <p>You can now review the information on your dashboard and proceed with the research or AI Suitability Report generation.</p>
        <p>Best regards,<br/>KO Broker Platform</p>
      `;
      await deliverEmail({ to: adviser.email, subject, body, html }).catch((err) => {
        console.error('[NOTIFY ERROR] Failed to send complete email to adviser:', err);
      });
    }

    return { factFind: updatedFactFind, alreadyComplete: false };
  } catch (error) {
    if (!shouldUseDevStore(error)) throw error;
    const result = devStore.upsertFactFind(session.orgId, session.caseId, { markComplete: true });
    if ('error' in result) return result;
    return { factFind: result.factFind, alreadyComplete: false };
  }
}
