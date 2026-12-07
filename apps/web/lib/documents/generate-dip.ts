import { renderToBuffer } from '@react-pdf/renderer';
import React from 'react';
import { prisma } from '@/lib/db';
import { createDocumentForOrg } from '@/lib/api/documents-data';
import { logAuditEvent } from '@/lib/compliance/audit';
import { getCurrentRates } from '@/lib/intelligence/rates-query';
import { sendComplianceEmail } from '@/lib/notifications/email';
import { uploadToR2 } from '@/lib/storage/r2';
import { PlatformDipDocument } from '@/components/pdf/PlatformDipDocument';
import {
  computePlatformDipAssessment,
  extractDipInputsFromCase,
  type PlatformDipCaseSource,
  type PlatformDipSnapshot,
} from '@/lib/documents/dip-content';

export type GeneratePlatformDipResult =
  | {
      ok: true;
      documentName: string;
      storageUrl: string;
      sent: boolean;
      snapshot: PlatformDipSnapshot;
    }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'NO_EMAIL' | 'INCOMPLETE' | 'DELIVERY_FAILED';
      message: string;
      missingFields?: string[];
    };

export interface GeneratePlatformDipDeps {
  findCase: (orgId: string, caseId: string) => Promise<PlatformDipCaseSource | null>;
  getBoeRate: () => Promise<{ value: number; label: string; asAt: string } | null>;
  renderPdf: (snapshot: PlatformDipSnapshot) => Promise<Buffer>;
  uploadPdf: (buffer: Buffer, key: string) => Promise<string>;
  createDocument: (orgId: string, data: {
    name: string;
    documentType: 'COMPLIANCE';
    caseId: string;
    clientId: string;
    storageUrl: string;
    mimeType: string;
    sizeBytes: number;
    uploadedBy?: string;
  }) => Promise<unknown>;
  sendEmail: typeof sendComplianceEmail;
  audit: typeof logAuditEvent;
  now: () => number;
}

const defaultDeps: GeneratePlatformDipDeps = {
  async findCase(orgId, caseId) {
    return prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        id: true,
        referenceNumber: true,
        propertyValue: true,
        loanAmount: true,
        termYears: true,
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            annualIncome: true,
          },
        },
        adviser: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        organisation: {
          select: { name: true },
        },
        factFind: {
          select: {
            personalDetails: true,
            incomeDetails: true,
            expenditureDetails: true,
            propertyDetails: true,
          },
        },
      },
    });
  },

  async getBoeRate() {
    try {
      const rates = await getCurrentRates();
      if (rates.fixed2yr) {
        return {
          value: rates.fixed2yr.value,
          label: 'Bank of England 2yr Fixed (75% LTV)',
          asAt: rates.fixed2yr.asAt,
        };
      }
      if (rates.bankRate) {
        return {
          value: rates.bankRate.value,
          label: 'Bank of England Official Bank Rate',
          asAt: rates.bankRate.asAt,
        };
      }
      return null;
    } catch {
      return null;
    }
  },

  async renderPdf(snapshot) {
    const buffer = await renderToBuffer(
      React.createElement(PlatformDipDocument, {
        snapshot,
      }) as unknown as React.ReactElement<import('@react-pdf/renderer').DocumentProps>,
    );
    return Buffer.from(buffer);
  },

  async uploadPdf(buffer, key) {
    return uploadToR2(buffer, key, 'application/pdf');
  },

  async createDocument(orgId, data) {
    return createDocumentForOrg(orgId, data);
  },

  sendEmail: sendComplianceEmail,
  audit: logAuditEvent,
  now: () => Date.now(),
};

/**
 * Generates (and optionally emails) a deterministic Platform Decision in Principle PDF (PRD-23).
 * Always creates a new insert-only Document row without satisfying the lender AIP checklist item.
 */
export async function generateCasePlatformDip(
  input: {
    orgId: string;
    caseId: string;
    userId?: string;
    deliver?: boolean;
    assumedRatePct?: number;
    validityDays?: number;
    incomeMultiple?: number;
  },
  deps: GeneratePlatformDipDeps = defaultDeps,
): Promise<GeneratePlatformDipResult> {
  const caseRecord = await deps.findCase(input.orgId, input.caseId);
  if (!caseRecord) {
    return { ok: false, code: 'NOT_FOUND', message: 'Case not found' };
  }

  const email = caseRecord.client.email?.trim();
  if (input.deliver && !email) {
    return { ok: false, code: 'NO_EMAIL', message: 'This client has no email address.' };
  }

  const boeBenchmark =
    input.assumedRatePct === undefined ? await deps.getBoeRate() : null;
  const nowMs = deps.now();

  const dipInputs = extractDipInputsFromCase(caseRecord, {
    assumedRatePct: input.assumedRatePct,
    boeBenchmark,
    validityDays: input.validityDays,
    incomeMultiple: input.incomeMultiple,
    now: new Date(nowMs),
  });
  const computed = computePlatformDipAssessment(dipInputs);
  if (!computed.ok) {
    return {
      ok: false,
      code: 'INCOMPLETE',
      message: computed.message,
      missingFields: computed.missingFields,
    };
  }

  const buffer = await deps.renderPdf(computed.snapshot);

  if (input.deliver && email) {
    const applicantGreeting = computed.snapshot.applicantNames.join(' & ');
    const sent = await deps.sendEmail({
      orgId: input.orgId,
      caseId: caseRecord.id,
      clientId: caseRecord.client.id,
      to: email,
      subject: `Decision in Principle (Platform Assessment) — ${caseRecord.referenceNumber}`,
      body: [
        `Please find attached your indicative Decision in Principle prepared from platform figures (${caseRecord.referenceNumber}).`,
        'Important: this is an indicative platform assessment only and is not a lender Agreement in Principle or mortgage offer.',
      ].join(' '),
      html: [
        `<p>Dear ${applicantGreeting},</p>`,
        `<p>Please find attached your indicative <strong>Decision in Principle (Platform Assessment)</strong> for case <strong>${caseRecord.referenceNumber}</strong>.</p>`,
        `<p><em>Important: this document is an indicative platform assessment only and is not a lender Agreement in Principle or mortgage offer.</em></p>`,
      ].join(''),
      attachments: [{ filename: computed.documentName, content: buffer }],
    });
    if (!sent) {
      return {
        ok: false,
        code: 'DELIVERY_FAILED',
        message: 'The email could not be delivered.',
      };
    }
  }

  const key = `orgs/${input.orgId}/cases/${caseRecord.id}/platform-dip/dip-${nowMs}.pdf`;
  const storageUrl = await deps.uploadPdf(buffer, key);
  await deps.createDocument(input.orgId, {
    name: computed.documentName,
    documentType: 'COMPLIANCE',
    caseId: caseRecord.id,
    clientId: caseRecord.client.id,
    storageUrl,
    mimeType: 'application/pdf',
    sizeBytes: buffer.byteLength,
    uploadedBy: input.userId,
  });

  await deps.audit({
    orgId: input.orgId,
    userId: input.userId,
    entityType: 'Case',
    entityId: caseRecord.id,
    action: 'DIP_GENERATED',
    diff: {
      after: {
        kind: 'DIP',
        documentName: computed.documentName,
        storageUrl,
        snapshot: computed.snapshot,
      },
    },
  });

  if (input.deliver) {
    await deps.audit({
      orgId: input.orgId,
      userId: input.userId,
      entityType: 'Case',
      entityId: caseRecord.id,
      action: 'DIP_SENT',
      diff: {
        after: {
          kind: 'DIP',
          documentName: computed.documentName,
          storageUrl,
          snapshot: computed.snapshot,
        },
      },
      notificationSent: true,
    });
  }

  return {
    ok: true,
    documentName: computed.documentName,
    storageUrl,
    sent: Boolean(input.deliver),
    snapshot: computed.snapshot,
  };
}
