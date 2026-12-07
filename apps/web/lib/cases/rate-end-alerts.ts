import { prisma } from '@/lib/db';
import { isPrismaMissingColumnError } from '@/lib/api/prisma-errors';
import { sendEmail } from '@/lib/notifications/email';
import type { ExistingRateType, RateEndWorkflowStatus } from '@ko/types';

export const DEFAULT_RATE_END_LEAD_DAYS = [180, 90, 30] as const;

export interface RateEndSettings {
  leadDays: number[];
  emailEnabled: boolean;
}

export interface ParsedFactFindExistingMortgage {
  lenderId?: string;
  lenderOtherName: string;
  productName?: string;
  rateType: ExistingRateType;
  currentRate?: number;
  balance?: string;
  monthlyPayment?: string;
  rateEndsAt?: Date;
  ercAmount?: string;
  ercPct?: string;
  ercEndsAt?: Date;
  termEndsAt?: Date;
  accountReference?: string;
}

/**
 * Parses a PRD-25 Case.existingProduct JSON snapshot into ExistingMortgage fields (B24-1).
 */
export function parseExistingMortgageFromCaseProduct(
  raw: unknown,
  referenceDate: Date = new Date(),
): ParsedFactFindExistingMortgage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const lenderName =
    typeof obj.lenderName === 'string' && obj.lenderName.trim()
      ? obj.lenderName.trim()
      : '';
  const lenderId =
    typeof obj.lenderId === 'string' && obj.lenderId.trim() ? obj.lenderId.trim() : undefined;
  const rateEndsAt = parseOptionalDate(obj.rateEndsAt);
  if (!lenderName && !lenderId && !rateEndsAt) return null;

  const balance = parseOptionalPositiveNumber(obj.outstandingBalance ?? obj.balance);
  const monthlyPayment = parseOptionalPositiveNumber(obj.monthlyPayment);
  const currentRate = parseOptionalPositiveNumber(obj.currentRate);
  const ercAmount = parseOptionalPositiveNumber(obj.ercAmount);
  const ercPctNum = parseOptionalPositiveNumber(obj.ercPct);
  const remainingMonths =
    typeof obj.remainingTermMonths === 'number' &&
    Number.isInteger(obj.remainingTermMonths) &&
    obj.remainingTermMonths > 0
      ? obj.remainingTermMonths
      : undefined;

  const termEndsAt =
    remainingMonths !== undefined
      ? new Date(
          Date.UTC(
            referenceDate.getUTCFullYear(),
            referenceDate.getUTCMonth() + remainingMonths,
            referenceDate.getUTCDate(),
          ),
        )
      : parseOptionalDate(obj.termEndsAt);

  return {
    lenderId,
    lenderOtherName: lenderName || 'Existing lender',
    productName:
      typeof obj.productName === 'string' ? obj.productName.trim() || undefined : undefined,
    rateType: normalizeExistingRateType(obj.rateType),
    currentRate: currentRate !== undefined && currentRate <= 50 ? currentRate : undefined,
    balance: formatMoneyString(balance),
    monthlyPayment: formatMoneyString(monthlyPayment),
    rateEndsAt,
    ercAmount: formatMoneyString(ercAmount),
    ercPct:
      ercPctNum !== undefined && ercPctNum <= 100 ? ercPctNum.toFixed(4) : undefined,
    ercEndsAt: parseOptionalDate(obj.ercEndsAt),
    termEndsAt,
    accountReference:
      typeof obj.accountReference === 'string'
        ? obj.accountReference.trim() || undefined
        : undefined,
  };
}

export interface RateEndAlertCandidate {
  id: string;
  orgId: string;
  clientId: string;
  lenderName: string | null;
  productName: string | null;
  rateType: ExistingRateType;
  rateEndsAt: Date;
  workflowStatus: RateEndWorkflowStatus;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    companyName?: string | null;
    clientType?: string;
    status: string;
    isReferred: boolean;
    assignedMember?: {
      id: string;
      userId: string | null;
      firstName: string;
      lastName: string;
      email: string;
    } | null;
    hasOpenRemortgageOrTransfer: boolean;
  };
  firedThresholds: number[];
}

export interface RateEndOrgConfig {
  id: string;
  name: string;
  settings: RateEndSettings;
  fallbackAdmin: {
    userId: string;
    email: string;
    name: string;
  } | null;
}

export interface RateEndAlertRunSummary {
  orgsScanned: number;
  mortgagesEvaluated: number;
  alertsCreated: number;
  emailsSent: number;
  skippedDuplicate: number;
  skippedSuppressed: number;
  skippedNoRecipient: number;
  skippedPreMigration?: boolean;
}

export interface RunRateEndAlertsDeps {
  listOrgs: (orgId?: string) => Promise<RateEndOrgConfig[]>;
  listCandidates: (orgId: string) => Promise<RateEndAlertCandidate[]>;
  recordAlertAndNotify: (input: {
    orgId: string;
    existingMortgageId: string;
    thresholdDays: number;
    clientId: string;
    recipientUserId: string;
    recipientMemberId?: string | null;
    body: string;
    subject: string;
  }) => Promise<{ created: boolean; messageId?: string }>;
  sendAlertEmail?: (input: { to: string; subject: string; body: string }) => Promise<void>;
}

const MS_PER_UTC_DAY = 24 * 60 * 60 * 1000;

function toUtcMidnightMs(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Returns whole UTC calendar days between `now` and `rateEndsAt`.
 * Positive means `rateEndsAt` is in the future; 0 means today.
 */
export function computeDaysRemainingUtc(rateEndsAt: Date, now: Date = new Date()): number {
  return Math.round((toUtcMidnightMs(rateEndsAt) - toUtcMidnightMs(now)) / MS_PER_UTC_DAY);
}

export function getRateEndCountdownTone(
  daysRemaining: number | null,
): 'red' | 'amber' | 'normal' | 'none' {
  if (daysRemaining === null) return 'none';
  if (daysRemaining <= 30) return 'red';
  if (daysRemaining <= 90) return 'amber';
  return 'normal';
}

export function normalizeExistingRateType(raw: unknown): ExistingRateType {
  if (typeof raw !== 'string') return 'FIXED';
  const upper = raw.trim().toUpperCase();
  if (upper.includes('TRACK')) return 'TRACKER';
  if (upper.includes('VAR')) return 'VARIABLE';
  if (upper.includes('DISC')) return 'DISCOUNT';
  if (upper.includes('FIX')) return 'FIXED';
  if (upper === 'OTHER') return 'OTHER';
  return 'FIXED';
}

/**
 * Reads org-level `rateEndAlerts` settings safely, falling back to [180, 90, 30]
 * and in-app alerts enabled without email spam unless opted in.
 */
export function parseRateEndSettings(settingsJson: unknown): RateEndSettings {
  const root =
    settingsJson && typeof settingsJson === 'object'
      ? (settingsJson as Record<string, unknown>)
      : {};
  const section =
    root.rateEndAlerts && typeof root.rateEndAlerts === 'object'
      ? (root.rateEndAlerts as Record<string, unknown>)
      : {};

  const rawLeadDays = Array.isArray(section.leadDays)
    ? section.leadDays
    : [...DEFAULT_RATE_END_LEAD_DAYS];
  const validDays = Array.from(
    new Set(
      rawLeadDays
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 365),
    ),
  ).sort((a, b) => b - a);

  return {
    leadDays: validDays.length > 0 ? validDays : [...DEFAULT_RATE_END_LEAD_DAYS],
    emailEnabled: section.emailEnabled === true,
  };
}

/**
 * Picks the tightest upcoming threshold band that `daysRemaining` currently sits inside.
 * Example: with [180, 90, 30], 85 days left resolves to 90 (not both 180 and 90 at once),
 * and later at 29 days resolves to 30 so each milestone fires once in sequence.
 */
export function pickThresholdForDaysRemaining(
  daysRemaining: number,
  leadDays: readonly number[],
): number | null {
  if (daysRemaining < 0) return null;
  const matching = leadDays.filter((t) => daysRemaining <= t);
  if (matching.length === 0) return null;
  return Math.min(...matching);
}

function parseOptionalDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return d;
    }
    return undefined;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function parseOptionalPositiveNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const cleaned =
    typeof value === 'string' ? value.replace(/[£,\s%]/g, '') : value;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function formatMoneyString(value: number | undefined): string | undefined {
  return value === undefined ? undefined : value.toFixed(2);
}

/**
 * Parses FactFind.existingMortgages JSON into a structured record suitable for upserting
 * `ExistingMortgage`. Returns null when the client has no existing mortgage or data is unusable.
 */
export function parseExistingMortgageFromFactFind(
  raw: unknown,
): ParsedFactFindExistingMortgage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.hasExistingMortgage === false) return null;

  const lenderRaw =
    typeof obj.lenderName === 'string'
      ? obj.lenderName.trim()
      : typeof obj.lender === 'string'
        ? obj.lender.trim()
        : '';
  const rateEndsAt =
    parseOptionalDate(obj.productEndDate) ??
    parseOptionalDate(obj.rateEndsAt) ??
    parseOptionalDate(obj.fixedUntil);
  const balance = parseOptionalPositiveNumber(obj.balance);
  const monthlyPayment = parseOptionalPositiveNumber(obj.monthlyPayment);
  const currentRate = parseOptionalPositiveNumber(obj.rate ?? obj.currentRate);
  const ercEndsAt = parseOptionalDate(obj.ercUntil ?? obj.ercEndsAt);
  const termEndsAt = parseOptionalDate(obj.termEndsAt);

  if (!lenderRaw && !rateEndsAt && balance === undefined) {
    return null;
  }

  return {
    lenderOtherName: lenderRaw || 'Existing lender',
    productName: typeof obj.productName === 'string' ? obj.productName.trim() || undefined : undefined,
    rateType: normalizeExistingRateType(obj.rateType),
    currentRate: currentRate !== undefined && currentRate <= 50 ? currentRate : undefined,
    balance: formatMoneyString(balance),
    monthlyPayment: formatMoneyString(monthlyPayment),
    rateEndsAt,
    ercEndsAt,
    termEndsAt,
    accountReference:
      typeof obj.accountNumber === 'string'
        ? obj.accountNumber.trim() || undefined
        : typeof obj.accountReference === 'string'
          ? obj.accountReference.trim() || undefined
          : undefined,
  };
}

function formatClientDisplayName(client: RateEndAlertCandidate['client']): string {
  if (client.clientType === 'CORPORATE' && client.companyName?.trim()) {
    return client.companyName.trim();
  }
  return `${client.firstName} ${client.lastName}`.trim() || 'Client';
}

function isP2002UniqueError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002',
  );
}

const defaultRunRateEndAlertsDeps: RunRateEndAlertsDeps = {
  async listOrgs(orgId?: string) {
    const orgs = await prisma.organisation.findMany({
      where: orgId ? { id: orgId } : undefined,
      select: {
        id: true,
        name: true,
        settings: true,
        users: {
          where: { role: 'ADMIN', isActive: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });
    return orgs.map((org) => {
      const admin = org.users[0] ?? null;
      return {
        id: org.id,
        name: org.name,
        settings: parseRateEndSettings(org.settings),
        fallbackAdmin: admin
          ? {
              userId: admin.id,
              email: admin.email,
              name: `${admin.firstName ?? ''} ${admin.lastName ?? ''}`.trim() || 'Admin',
            }
          : null,
      };
    });
  },

  async listCandidates(orgId: string) {
    const rows = await prisma.existingMortgage.findMany({
      where: {
        orgId,
        rateEndsAt: { not: null },
        workflowStatus: { not: 'DISMISSED' },
        client: {
          status: { not: 'INACTIVE' },
          isReferred: false,
        },
      },
      include: {
        lender: { select: { name: true } },
        alerts: { select: { thresholdDays: true } },
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            companyName: true,
            clientType: true,
            status: true,
            isReferred: true,
            assignedMember: {
              select: {
                id: true,
                userId: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
            cases: {
              where: {
                type: { in: ['REMORTGAGE', 'PRODUCT_TRANSFER'] },
                stage: { notIn: ['COMPLETION', 'ARCHIVED'] },
              },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });

    return rows
      .filter((row): row is typeof row & { rateEndsAt: Date } => row.rateEndsAt instanceof Date)
      .map((row) => ({
        id: row.id,
        orgId: row.orgId,
        clientId: row.clientId,
        lenderName: row.lender?.name ?? row.lenderOtherName ?? null,
        productName: row.productName,
        rateType: row.rateType,
        rateEndsAt: row.rateEndsAt,
        workflowStatus: row.workflowStatus,
        firedThresholds: row.alerts.map((a) => a.thresholdDays),
        client: {
          id: row.client.id,
          firstName: row.client.firstName,
          lastName: row.client.lastName,
          companyName: row.client.companyName,
          clientType: row.client.clientType,
          status: row.client.status,
          isReferred: row.client.isReferred,
          assignedMember: row.client.assignedMember,
          hasOpenRemortgageOrTransfer: row.client.cases.length > 0,
        },
      }));
  },

  async recordAlertAndNotify(input) {
    try {
      return await prisma.$transaction(async (tx) => {
        const msg = await tx.message.create({
          data: {
            orgId: input.orgId,
            clientId: input.clientId,
            direction: 'SYSTEM',
            channel: 'IN_APP',
            sourceType: 'SYSTEM',
            subject: input.subject,
            body: input.body,
          },
          select: { id: true },
        });
        await tx.rateEndAlert.create({
          data: {
            orgId: input.orgId,
            existingMortgageId: input.existingMortgageId,
            thresholdDays: input.thresholdDays,
            recipientUserId: input.recipientUserId,
            recipientMemberId: input.recipientMemberId ?? null,
            messageId: msg.id,
          },
        });
        return { created: true, messageId: msg.id };
      });
    } catch (error) {
      if (isP2002UniqueError(error)) {
        return { created: false };
      }
      throw error;
    }
  },

  async sendAlertEmail(input) {
    await sendEmail({
      to: input.to,
      subject: input.subject,
      body: input.body,
    });
  },
};

/**
 * Evaluates all active existing mortgages across organisations and fires idempotent
 * threshold-crossing alerts (`[180, 90, 30]` days by default).
 */
export async function runRateEndAlerts(
  options?: { now?: Date; orgId?: string },
  deps: RunRateEndAlertsDeps = defaultRunRateEndAlertsDeps,
): Promise<RateEndAlertRunSummary> {
  const now = options?.now ?? new Date();
  const summary: RateEndAlertRunSummary = {
    orgsScanned: 0,
    mortgagesEvaluated: 0,
    alertsCreated: 0,
    emailsSent: 0,
    skippedDuplicate: 0,
    skippedSuppressed: 0,
    skippedNoRecipient: 0,
  };

  let orgs: RateEndOrgConfig[];
  try {
    orgs = await deps.listOrgs(options?.orgId);
  } catch (error) {
    if (isPrismaMissingColumnError(error)) {
      return { ...summary, skippedPreMigration: true };
    }
    throw error;
  }

  for (const org of orgs) {
    summary.orgsScanned += 1;
    let candidates: RateEndAlertCandidate[];
    try {
      candidates = await deps.listCandidates(org.id);
    } catch (error) {
      if (isPrismaMissingColumnError(error)) {
        return { ...summary, skippedPreMigration: true };
      }
      throw error;
    }

    for (const candidate of candidates) {
      summary.mortgagesEvaluated += 1;

      if (
        candidate.workflowStatus === 'DISMISSED' ||
        candidate.client.status === 'INACTIVE' ||
        candidate.client.isReferred ||
        candidate.client.hasOpenRemortgageOrTransfer
      ) {
        summary.skippedSuppressed += 1;
        continue;
      }

      const daysLeft = computeDaysRemainingUtc(candidate.rateEndsAt, now);
      const threshold = pickThresholdForDaysRemaining(daysLeft, org.settings.leadDays);
      if (threshold === null) {
        continue;
      }

      if (candidate.firedThresholds.includes(threshold)) {
        summary.skippedDuplicate += 1;
        continue;
      }

      const recipientUserId =
        candidate.client.assignedMember?.userId ?? org.fallbackAdmin?.userId ?? null;
      const recipientEmail =
        candidate.client.assignedMember?.email ?? org.fallbackAdmin?.email ?? null;
      const recipientMemberId = candidate.client.assignedMember?.id ?? null;

      if (!recipientUserId) {
        summary.skippedNoRecipient += 1;
        continue;
      }

      const clientName = formatClientDisplayName(candidate.client);
      const lenderLabel = candidate.lenderName ?? 'Current lender';
      const endDateStr = candidate.rateEndsAt.toISOString().slice(0, 10);
      const subject = `Rate ending in ${daysLeft} days: ${clientName} (${lenderLabel})`;
      const body = [
        `${clientName}'s existing mortgage rate with ${lenderLabel} ends on ${endDateStr} (${daysLeft} days remaining).`,
        `Triggered ${threshold}-day renewal alert. Open Clients -> Rate Ending to start a Remortgage or Product Transfer case.`,
      ].join(' ');

      const recorded = await deps.recordAlertAndNotify({
        orgId: org.id,
        existingMortgageId: candidate.id,
        thresholdDays: threshold,
        clientId: candidate.clientId,
        recipientUserId,
        recipientMemberId,
        subject,
        body,
      });

      if (!recorded.created) {
        summary.skippedDuplicate += 1;
        continue;
      }

      summary.alertsCreated += 1;

      if (org.settings.emailEnabled && recipientEmail && deps.sendAlertEmail) {
        try {
          await deps.sendAlertEmail({ to: recipientEmail, subject, body });
          summary.emailsSent += 1;
        } catch (emailErr) {
          console.error('[rate-end-alerts][email]', emailErr);
        }
      }
    }
  }

  return summary;
}
