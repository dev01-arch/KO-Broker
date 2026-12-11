/**
 * Shared TypeScript types & Zod schemas — PRD-05
 *
 * Base validation schemas for all entities.
 * Used by API route handlers and frontend forms.
 */

import { z } from 'zod';

// ── Enums (mirroring Prisma enums for runtime validation) ──

export const PlanSchema = z.enum(['STARTER', 'PROFESSIONAL', 'ENTERPRISE']);
export type Plan = z.infer<typeof PlanSchema>;

export const RoleSchema = z.enum(['ADMIN', 'ADVISER', 'COMPLIANCE', 'VIEWER']);
export type Role = z.infer<typeof RoleSchema>;

export const EmploymentStatusSchema = z.enum([
  'EMPLOYED',
  'SELF_EMPLOYED',
  'CONTRACTOR',
  'RETIRED',
  'UNEMPLOYED',
]);
export type EmploymentStatus = z.infer<typeof EmploymentStatusSchema>;

export const ClientTypeSchema = z.enum(['INDIVIDUAL', 'COMPANY']);
export type ClientType = z.infer<typeof ClientTypeSchema>;

export const ClientStatusSchema = z.enum(['PROSPECT', 'ACTIVE', 'INACTIVE']);
export type ClientStatus = z.infer<typeof ClientStatusSchema>;

export const ClientCategoryFilterSchema = z.enum(['REFERRAL', 'INDIVIDUAL', 'COMPANY']);
export type ClientCategoryFilter = z.infer<typeof ClientCategoryFilterSchema>;

export const CaseTypeSchema = z.enum(
  [
    'PURCHASE',
    'REMORTGAGE',
    'BTL',
    'FURTHER_ADVANCE',
    'PRODUCT_TRANSFER',
  ],
  {
    errorMap: () => ({
      message:
        'Unsupported case type. Supported values: PURCHASE, REMORTGAGE, BTL, FURTHER_ADVANCE, PRODUCT_TRANSFER.',
    }),
  },
);
export type CaseType = z.infer<typeof CaseTypeSchema>;

export const CaseStageSchema = z.enum([
  'ENQUIRY',
  'FACT_FIND',
  'RESEARCH',
  'DIP',
  'OFFER',
  'COMPLETION',
  'ARCHIVED',
]);
export type CaseStage = z.infer<typeof CaseStageSchema>;

export const ReportTemplateSchema = z.enum([
  'BTL',
  'FTB',
  'REMORTGAGE',
  'HOME_MOVER',
  'PRODUCT_TRANSFER',
  'DIVORCE',
  'SELF_EMPLOYED',
  'VULNERABLE_OVERLAY',
]);
export type ReportTemplate = z.infer<typeof ReportTemplateSchema>;

export const ReportStatusSchema = z.enum(['DRAFT', 'ADVISER_REVIEW', 'APPROVED', 'FINALISED']);
export type ReportStatus = z.infer<typeof ReportStatusSchema>;

export const MessageDirectionSchema = z.enum(['INBOUND', 'OUTBOUND', 'SYSTEM']);
export type MessageDirection = z.infer<typeof MessageDirectionSchema>;

export const MessageChannelSchema = z.enum(['EMAIL', 'SMS', 'IN_APP']);
export type MessageChannel = z.infer<typeof MessageChannelSchema>;

export const MessageSourceSchema = z.enum([
  'CASE_UPDATE',
  'COMPLIANCE',
  'AI_REPORT',
  'CLIENT_REPLY',
  'SYSTEM',
]);
export type MessageSource = z.infer<typeof MessageSourceSchema>;

export const DocumentTypeSchema = z.enum([
  'ID',
  'INCOME',
  'FINANCIAL',
  'LENDER',
  'COMPLIANCE',
  'OTHER',
]);
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

/**
 * Shared document upload limits & MIME allow-list (PRD-19 B19-2, HoE D3).
 * Used by both broker and portal upload routes as well as client-side preflight checks.
 */
export const MAX_DOCUMENT_FILE_SIZE_MB = 25;
export const MAX_FILE_SIZE_BYTES = MAX_DOCUMENT_FILE_SIZE_MB * 1024 * 1024;
export const MAX_DOCUMENT_FILE_SIZE_BYTES = MAX_FILE_SIZE_BYTES;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
] as const;

export const RequestDocumentUploadUrlSchema = z.object({
  filename: z.string().trim().min(1, 'Filename is required').max(255),
  mimeType: z.string().trim().min(1, 'MIME type is required'),
  sizeBytes: z.number().int().positive('File size must be positive'),
  caseId: z.string().optional(),
  clientId: z.string().optional(),
});
export type RequestDocumentUploadUrlInput = z.infer<typeof RequestDocumentUploadUrlSchema>;

export const ConfirmDocumentUploadSchema = z.object({
  storageKey: z.string().trim().min(1, 'storageKey is required'),
  name: z.string().trim().min(1, 'Document name is required').max(255),
  documentType: DocumentTypeSchema.default('OTHER'),
  mimeType: z.string().trim().optional(),
  sizeBytes: z.number().int().positive().optional(),
  caseId: z.string().optional(),
  clientId: z.string().optional(),
});
export type ConfirmDocumentUploadInput = z.infer<typeof ConfirmDocumentUploadSchema>;

export const ExtractApplicantTargetSchema = z.enum(['CLIENT1', 'CLIENT2', 'JOINT']);
export type ExtractApplicantTarget = z.infer<typeof ExtractApplicantTargetSchema>;

export const ExtractFactFindJsonSchema = z.object({
  storageKey: z.string().min(1, 'storageKey is required'),
  caseId: z.string().min(1).optional(),
  documentCategory: z.string().trim().max(100).optional(),
  applicant: ExtractApplicantTargetSchema.default('CLIENT1'),
});
export type ExtractFactFindJsonInput = z.infer<typeof ExtractFactFindJsonSchema>;

// ── Request body schemas ──

export const UploadDocumentSchema = z.object({
  name: z.string().min(1, 'Document name is required'),
  documentType: DocumentTypeSchema,
  caseId: z.string().optional(),
  clientId: z.string().optional(),
  storageUrl: z.string().url('A valid storage URL is required'),
  mimeType: z.string().optional(),
  sizeBytes: z.number().int().positive().optional(),
});
export type UploadDocumentInput = z.infer<typeof UploadDocumentSchema>;

export const SendMessageSchema = z.object({
  subject: z.string().optional(),
  body: z.string().min(1, 'Message body is required'),
  channel: MessageChannelSchema.default('IN_APP'),
  sourceType: MessageSourceSchema.default('CASE_UPDATE'),
  caseId: z.string().optional(),
  clientId: z.string().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageSchema>;

/** Backend alias — same shape as SendMessageSchema */
export const CreateMessageSchema = SendMessageSchema;
export type CreateMessageInput = SendMessageInput;

export const MarkMessageReadSchema = z.object({
  isRead: z.boolean(),
});
export type MarkMessageReadInput = z.infer<typeof MarkMessageReadSchema>;

/** Backend alias */
export const PatchMessageSchema = MarkMessageReadSchema;
export type PatchMessageInput = MarkMessageReadInput;

export const GenerateReportSchema = z.object({
  caseId: z.string().min(1, 'Case ID is required'),
  templateType: ReportTemplateSchema.optional(),
});
export type GenerateReportInput = z.infer<typeof GenerateReportSchema>;

export const RegenerateSectionSchema = z
  .object({
    reportId: z.string().min(1, 'Report ID is required'),
    sectionId: z.string().optional(),
    sectionKey: z.string().optional(),
    adviserContext: z.string().optional(),
    context: z.record(z.string(), z.unknown()).optional(),
  })
  .transform((data) => ({
    reportId: data.reportId,
    sectionId: data.sectionId ?? data.sectionKey ?? '',
    adviserContext: data.adviserContext,
    context: data.context,
  }))
  .refine((data) => data.sectionId.length > 0, {
    message: 'sectionId is required',
    path: ['sectionId'],
  });
export type RegenerateSectionInput = z.infer<typeof RegenerateSectionSchema>;

export const AdvanceStageSchema = z
  .object({
    caseId: z.string().min(1, 'Case ID is required'),
    targetStage: CaseStageSchema.optional(),
    toStage: CaseStageSchema.optional(),
    notes: z.string().optional(),
  })
  .transform((data) => ({
    caseId: data.caseId,
    targetStage: (data.targetStage ?? data.toStage)!,
    notes: data.notes,
  }))
  .refine((data) => Boolean(data.targetStage), {
    message: 'targetStage is required',
    path: ['targetStage'],
  });
export type AdvanceStageInput = z.infer<typeof AdvanceStageSchema>;

/** Backend compliance advance schema (subset; notes supported via AdvanceStageSchema) */
export const AdvanceComplianceStageSchema = z.object({
  caseId: z.string().min(1, 'Case ID is required'),
  targetStage: z.enum(['FACT_FIND', 'RESEARCH', 'ESIS', 'SUITABILITY_REPORT', 'COMPLETION']),
});
export type AdvanceComplianceStageInput = z.infer<typeof AdvanceComplianceStageSchema>;

export const CompleteComplianceItemSchema = z.object({
  caseId: z.string().min(1, 'Case ID is required'),
  itemId: z.string().min(1, 'Checklist item ID is required'),
});
export type CompleteComplianceItemInput = z.infer<typeof CompleteComplianceItemSchema>;

export const CheckoutSchema = z.object({
  plan: z.enum(['STARTER', 'PROFESSIONAL', 'ENTERPRISE']),
  interval: z.enum(['monthly', 'yearly']).optional(),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});
export type CheckoutInput = z.infer<typeof CheckoutSchema>;

// ── Client Portal Schemas (backend) ──
export const VerifyPortalTokenSchema = z.object({
  token: z.string().min(1, 'Token is required'),
});
export type VerifyPortalTokenInput = z.infer<typeof VerifyPortalTokenSchema>;

export const SetupClientPortalSchema = z.object({
  token: z.string().min(1, 'Token is required'),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
});
export type SetupClientPortalInput = z.infer<typeof SetupClientPortalSchema>;

export const LoginClientPortalSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginClientPortalInput = z.infer<typeof LoginClientPortalSchema>;

// ── Adviser Access Schemas (backend) ──
export const InviteAdviserSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  email: z.string().email('Valid email is required'),
  canViewAllClients: z.boolean().default(false),
  canViewAccountDetails: z.boolean().default(false),
  canViewAiSummaries: z.boolean().default(false),
});
export type InviteAdviserInput = z.infer<typeof InviteAdviserSchema>;

export const UpdateAdviserVisibilitySchema = z.object({
  isActive: z.boolean().optional(),
  canViewAllClients: z.boolean().optional(),
  canViewAccountDetails: z.boolean().optional(),
  canViewAiSummaries: z.boolean().optional(),
});
export type UpdateAdviserVisibilityInput = z.infer<typeof UpdateAdviserVisibilitySchema>;

export const AcceptAdviserInviteSchema = z.object({
  token: z.string().min(1, 'Invite token is required'),
});
export type AcceptAdviserInviteInput = z.infer<typeof AcceptAdviserInviteSchema>;

/** Backend bulk products sync schema */
export const SaveProductsSchema = z.object({
  products: z
    .array(
      z.object({
        lenderName: z.string().optional(),
        productName: z.string().min(1, 'Product name is required'),
        rate: z.number().nonnegative().nullable().optional(),
        fee: z.number().nonnegative().nullable().optional(),
        isSelected: z.boolean().default(false),
        // PRD-16
        lenderId: z.string().optional(),
        lenderOtherName: z.string().optional(),
        productType: z.string().optional(),
        initialTermMonths: z.number().int().positive().optional(),
        ercSummary: z.string().optional(),
      }),
    )
    .min(1, 'At least one product must be recorded'),
});
export type SaveProductsInput = z.infer<typeof SaveProductsSchema>;

export const CreateDocumentSchema = z.object({
  name: z.string().min(1, 'Document name is required'),
  documentType: DocumentTypeSchema.default('OTHER'),
  storageUrl: z.string().url('A valid storage URL is required'),
  mimeType: z.string().optional(),
  sizeBytes: z.number().int().positive().optional(),
  caseId: z.string().optional(),
  clientId: z.string().optional(),
});
export type CreateDocumentInput = z.infer<typeof CreateDocumentSchema>;

export const EquifaxIntegrationSchema = z.object({
  apiKey: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type EquifaxIntegration = z.infer<typeof EquifaxIntegrationSchema>;

export const TwilioIntegrationSchema = z.object({
  accountSid: z.string().optional(),
  authToken: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type TwilioIntegration = z.infer<typeof TwilioIntegrationSchema>;

export const OrgIntegrationsSchema = z.object({
  equifax: EquifaxIntegrationSchema.extend({ enabled: z.boolean() }).optional(),
  twilio: TwilioIntegrationSchema.extend({ enabled: z.boolean() }).optional(),
});
export type OrgIntegrations = z.infer<typeof OrgIntegrationsSchema>;

export const UpdateIntegrationsSchema = z.object({
  equifax: EquifaxIntegrationSchema.optional(),
  twilio: TwilioIntegrationSchema.optional(),
});
export type UpdateIntegrationsInput = z.infer<typeof UpdateIntegrationsSchema>;

export const OrgMessagingSettingsSchema = z.object({
  inApp: z.object({ enabled: z.boolean() }).optional(),
  email: z.object({ enabled: z.boolean() }).optional(),
  sms: z.object({ enabled: z.boolean() }).optional(),
});
export type OrgMessagingSettings = z.infer<typeof OrgMessagingSettingsSchema>;

export const UpdateMessagingSettingsSchema = OrgMessagingSettingsSchema;
export type UpdateMessagingSettingsInput = z.infer<typeof UpdateMessagingSettingsSchema>;

/**
 * Single source of truth for optional client email (PRD-17).
 * Trims whitespace, accepts '' or a valid email, and rejects malformed non-empty values.
 */
export const clientEmailRule = z
  .string()
  .trim()
  .max(320)
  .refine((value) => value === '' || z.string().email().safeParse(value).success, {
    message: 'Enter a valid email, or leave it blank',
  });

export const CreateClientSchema = z
  .object({
    clientType: ClientTypeSchema.default('INDIVIDUAL'),
    title: z.string().optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    companyName: z.string().optional(),
    companyNumber: z.string().optional(),
    email: clientEmailRule.optional().transform((value) => value ?? ''),
    phone: z.string().optional(),
    dateOfBirth: z.string().optional(),
    employmentStatus: EmploymentStatusSchema.optional(),
    annualIncome: z.number().positive().optional(),
    isReferred: z.boolean().optional(),
    referredToCompany: z.string().optional(),
    assignedMemberId: z.string().optional(),
    insurerName: z.string().optional(),
    status: ClientStatusSchema.optional().default('PROSPECT'),
  })
  .superRefine((data, ctx) => {
    if (data.clientType === 'COMPANY') {
      if (!data.companyName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Company name is required',
          path: ['companyName'],
        });
      }
      if (!data.companyNumber?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Company registration number is required',
          path: ['companyNumber'],
        });
      }
      return;
    }

    if (data.isReferred === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Please indicate whether this client is being referred',
        path: ['isReferred'],
      });
    }
    if (data.isReferred && !data.referredToCompany?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Referred company is required',
        path: ['referredToCompany'],
      });
    }

    if (!data.employmentStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Employment status is required',
        path: ['employmentStatus'],
      });
    }
    if (!data.firstName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'First name is required',
        path: ['firstName'],
      });
    }
    if (!data.lastName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Last name is required',
        path: ['lastName'],
      });
    }
  });
export type CreateClientInput = z.infer<typeof CreateClientSchema>;

/** Canonical CSV headers for the KO client import template (PRD-17). */
export const CLIENT_IMPORT_TEMPLATE_HEADERS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'title',
  'dateOfBirth',
  'employmentStatus',
  'annualIncome',
  'clientType',
  'companyName',
  'companyNumber',
  'insurerName',
  'assignedAdviserEmail',
] as const;

export type ClientImportField = (typeof CLIENT_IMPORT_TEMPLATE_HEADERS)[number];

export const CLIENT_IMPORT_TEMPLATE_EXAMPLE_ROW = [
  'Jane',
  'Adeyemi',
  'jane.adeyemi@example.com',
  '07700900000',
  'Ms',
  '14/03/1988',
  'EMPLOYED',
  '65000',
  'INDIVIDUAL',
  '',
  '',
  '',
  '',
] as const;

/** Frontend warns and blocks confirm above this. */
export const CLIENT_IMPORT_GUIDED_MAX_ROWS = 500;
/** Server rejects the commit above this. */
export const CLIENT_IMPORT_HARD_MAX_ROWS = 1000;

const optionalImportString = z
  .string()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  });

export const ImportClientRowSchema = z.object({
  rowNumber: z.number().int().positive(),
  firstName: optionalImportString,
  lastName: optionalImportString,
  email: z.string().transform((value) => value.trim()),
  phone: optionalImportString,
  title: optionalImportString,
  dateOfBirth: optionalImportString,
  employmentStatus: optionalImportString,
  annualIncome: z.union([z.number(), z.string()]).optional(),
  clientType: optionalImportString,
  companyName: optionalImportString,
  companyNumber: optionalImportString,
  insurerName: optionalImportString,
  assignedAdviserEmail: optionalImportString,
  /** CRM exports (Clienttree) often store the adviser as a name, not an email. */
  assignedAdviserName: optionalImportString,
  addressLine1: optionalImportString,
  postcode: optionalImportString,
});
export type ImportClientRow = z.infer<typeof ImportClientRowSchema>;

export const ImportClientsSchema = z.object({
  fileName: z.string().optional(),
  sendWelcomeEmails: z.boolean().optional().default(false),
  duplicateEmail: z.literal('skip').optional().default('skip'),
  rows: z.array(ImportClientRowSchema).min(1, 'At least one row is required'),
});
export type ImportClientsInput = z.infer<typeof ImportClientsSchema>;

export const ImportClientResultStatusSchema = z.enum(['CREATED', 'SKIPPED', 'FAILED']);
export type ImportClientResultStatus = z.infer<typeof ImportClientResultStatusSchema>;

export const ImportClientRowResultSchema = z.object({
  rowNumber: z.number().int().positive(),
  status: ImportClientResultStatusSchema,
  clientId: z.string().optional(),
  referenceNumber: z.string().optional(),
  fields: z.record(z.string()).optional(),
  assignedMember: z
    .object({
      id: z.string(),
      firstName: z.string(),
      lastName: z.string(),
    })
    .optional(),
});
export type ImportClientRowResult = z.infer<typeof ImportClientRowResultSchema>;

export const ImportClientsResultSchema = z.object({
  created: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  results: z.array(ImportClientRowResultSchema),
});
export type ImportClientsResult = z.infer<typeof ImportClientsResultSchema>;

export const UpdateClientSchema = z.object({
  title: z.string().optional(),
  firstName: z.string().min(1).optional(),
  lastName: z.string().min(1).optional(),
  companyName: z.string().optional(),
  companyNumber: z.string().optional(),
  email: clientEmailRule.optional(),
  phone: z.string().optional(),
  dateOfBirth: z.string().optional(),
  employmentStatus: EmploymentStatusSchema.optional(),
  annualIncome: z.number().positive().optional(),
  isVulnerable: z.boolean().optional(),
  vulnerabilityNotes: z.string().optional(),
  portalEnabled: z.boolean().optional(),
  assignedMemberId: z.string().nullable().optional(),
  status: ClientStatusSchema.optional(),
  isReferred: z.boolean().optional(),
  referredToCompany: z.string().optional(),
  insurerName: z.string().optional(),
});
export type UpdateClientInput = z.infer<typeof UpdateClientSchema>;

export const CreateCaseSchema = z
  .object({
    clientId: z.string().min(1, 'Client is required'),
    type: CaseTypeSchema,
    propertyValue: z.number().positive().optional(),
    loanAmount: z.number().positive().optional(),
    termYears: z.number().int().positive().optional(),
    // PRD-16 W3: postcode auto-creates a Property; propertyId links an existing one
    postcode: z.string().min(2).max(10).transform((v) => v.trim().toUpperCase()).optional(),
    propertyId: z.string().optional(),
    // PRD-25 (BR-1, BR-2): Existing mortgage product snapshot for Product Transfers
    existingProduct: z.lazy(() => ExistingProductSchema).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'PRODUCT_TRANSFER' && data.existingProduct && !data.existingProduct.rateEndsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['existingProduct', 'rateEndsAt'],
        message: 'Rate end date (rateEndsAt) is required for a product transfer.',
      });
    }
  });
export type CreateCaseInput = z.infer<typeof CreateCaseSchema>;

export const UpdateCaseStageSchema = z.object({
  stage: CaseStageSchema,
});
export type UpdateCaseStageInput = z.infer<typeof UpdateCaseStageSchema>;

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Normalise a YYYY-MM-DD date string or ISO datetime to UTC ISO string (PRD-18 BR-2).
 * Returns null when the date string is malformed or not a valid calendar date.
 */
export function normaliseCaseDateInput(raw: string): string | null {
  const trimmed = raw.trim();
  const dateMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const utc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    if (
      utc.getUTCFullYear() !== year ||
      utc.getUTCMonth() !== month - 1 ||
      utc.getUTCDate() !== day
    ) {
      return null;
    }
    return utc.toISOString();
  }
  const isoParsed = z.string().datetime({ offset: true }).safeParse(trimmed);
  if (isoParsed.success) {
    return new Date(isoParsed.data).toISOString();
  }
  return null;
}

function caseDateField(options: { maxFutureYears?: number } = {}) {
  return z
    .string()
    .nullable()
    .optional()
    .superRefine((value, ctx) => {
      if (value === undefined || value === null) return;
      const iso = normaliseCaseDateInput(value);
      if (!iso) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Enter a valid date (YYYY-MM-DD or ISO datetime)',
        });
        return;
      }
      const parsed = new Date(iso);
      const year = parsed.getUTCFullYear();
      if (year < 2000) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Year must be 2000 or later',
        });
        return;
      }
      if (year > 2100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Year must be 2100 or earlier',
        });
        return;
      }
      if (options.maxFutureYears !== undefined) {
        const now = new Date();
        const maxAllowed = Date.UTC(
          now.getUTCFullYear() + options.maxFutureYears,
          now.getUTCMonth(),
          now.getUTCDate(),
          23,
          59,
          59,
          999,
        );
        if (parsed.getTime() > maxAllowed) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Date cannot be more than ${options.maxFutureYears} year in the future`,
          });
        }
      }
    })
    .transform((value) => {
      if (value === undefined || value === null) return value;
      return normaliseCaseDateInput(value) ?? value;
    });
}

export const UpdateCaseSchema = z.object({
  stage: CaseStageSchema.optional(),
  propertyValue: z.number().positive().optional(),
  loanAmount: z.number().positive().optional(),
  termYears: z.number().int().positive().optional(),
  selectedLender: z.string().optional(),
  selectedProduct: z.string().optional(),
  selectedRate: z.number().optional(),
  selectedFee: z.number().optional(),
  adviserNotes: z.string().optional(),
  assignedAdviserId: z.string().nullable().optional(),
  // PRD-20 / PRD-25: Flexible comparison note & existing product snapshot
  comparisonNote: z.string().trim().max(2000).nullable().optional(),
  existingProduct: z.lazy(() => ExistingProductSchema).nullable().optional(),
  // PRD-16: Property + Lender FK
  propertyId: z.string().nullable().optional(),
  lenderId: z.string().nullable().optional(),
  lenderOtherName: z.string().nullable().optional(),
  // PRD-16 / PRD-18: Date spine
  aipAt: caseDateField({ maxFutureYears: 1 }),
  submittedAt: caseDateField({ maxFutureYears: 1 }),
  offerIssuedAt: caseDateField({ maxFutureYears: 1 }),
  offerExpiresAt: caseDateField(),
  exchangeAt: caseDateField(),
  completionAt: caseDateField(),
  // PRD-16 / PRD-18: Account strip
  rateType: z.string().nullable().optional(),
  monthlyPayment: z.number().nullable().optional(),
  initialRateEndsAt: caseDateField(),
  chargeType: z.string().nullable().optional(),
  isOffset: z.boolean().nullable().optional(),
});
export type UpdateCaseInput = z.infer<typeof UpdateCaseSchema>;

/** Product considered during RESEARCH stage (compliance: ≥3 + one selected).
 *
 * PRD-16 W1: lenderId (FK) replaces free-text lenderName for new products.
 * Backward compat: lenderName is still accepted so existing callers keep working.
 * When lenderId is supplied the data layer derives lenderName from the Lender row.
 * When lenderId refers to the "Other" sentinel, lenderOtherName is required.
 */
export const CreateProductConsideredSchema = z.object({
  // Legacy free-text — accepted for backward compat; ignored when lenderId is present
  lenderName: z.string().optional(),
  productName: z.string().min(1, 'Product name is required'),
  rate: z.number().optional(),
  fee: z.number().optional(),
  isSelected: z.boolean().optional(),
  reasonNotSelected: z.string().optional(),
  // PRD-16: structured lender FK
  lenderId: z.string().optional(),
  lenderOtherName: z.string().optional(),
  productType: z.string().optional(),
  initialTermMonths: z.number().int().positive().optional(),
  ercSummary: z.string().optional(),
}).superRefine((data, ctx) => {
  // Must have at least one of lenderId or lenderName
  if (!data.lenderId && !data.lenderName?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Either lenderId or lenderName is required',
      path: ['lenderId'],
    });
  }
});
export type CreateProductConsideredInput = z.infer<typeof CreateProductConsideredSchema>;

export const UpdateProductConsideredSchema = z.object({
  lenderName: z.string().min(1).optional(),
  productName: z.string().min(1).optional(),
  rate: z.number().nullable().optional(),
  fee: z.number().nullable().optional(),
  isSelected: z.boolean().optional(),
  reasonNotSelected: z.string().nullable().optional(),
  // PRD-16: structured lender FK
  lenderId: z.string().nullable().optional(),
  lenderOtherName: z.string().nullable().optional(),
  productType: z.string().nullable().optional(),
  initialTermMonths: z.number().int().positive().nullable().optional(),
  ercSummary: z.string().nullable().optional(),
});
export type UpdateProductConsideredInput = z.infer<typeof UpdateProductConsideredSchema>;

const factFindSectionSchema = z.record(z.string(), z.unknown());

export const UpsertFactFindSchema = z.object({
  personalDetails: factFindSectionSchema.optional(),
  employmentDetails: factFindSectionSchema.optional(),
  incomeDetails: factFindSectionSchema.optional(),
  expenditureDetails: factFindSectionSchema.optional(),
  propertyDetails: factFindSectionSchema.optional(),
  existingMortgages: factFindSectionSchema.optional(),
  clientPreferences: factFindSectionSchema.optional(),
  markComplete: z.boolean().optional(),
  /** Keeps this case as one file for a single or joint application. */
  applicantMode: z.enum(['single', 'joint']).optional(),
  // PRD-16 W4: explicit amend mode — bypasses the completed guard and writes
  // FACT_FIND_AMENDED audit event instead of FACT_FIND_UPDATED.
  isAmend: z.boolean().optional(),
});
export type UpsertFactFindInput = z.infer<typeof UpsertFactFindSchema>;

/** Alias used by portal/adviser fact-find endpoints in the backend spec. */
export const FactFindUpdateSchema = UpsertFactFindSchema;
export type FactFindUpdateInput = UpsertFactFindInput;

// ── API response envelope types ──

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    total?: number;
    page?: number;
    perPage?: number;
    delivery?: unknown;
    broadcastCount?: number;
  };
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    fields?: Record<string, string[]>;
    details?: string[];
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

// ── Plan feature gating ──

export const PLAN_FEATURES: Record<Plan, string[]> = {
  STARTER: ['core_crm', 'compliance_engine', 'calculators', 'mortgage_intelligence'],
  PROFESSIONAL: [
    'core_crm',
    'compliance_engine',
    'calculators',
    'mortgage_intelligence',
    'messages',
    'ai_reports',
    'client_portal',
  ],
  ENTERPRISE: [
    'core_crm',
    'compliance_engine',
    'calculators',
    'mortgage_intelligence',
    'messages',
    'ai_reports',
    'client_portal',
    'lender_api_submissions',
    'custom_domain',
  ],
};

export function canAccessFeature(plan: Plan, feature: string): boolean {
  return PLAN_FEATURES[plan]?.includes(feature) ?? false;
}

// ── PRD-15: Mortgage Intelligence schemas ─────────────────────────────────────

export const IntelligenceSourceSchema = z.enum(['MANUAL', 'CONFIRMED_FROM_CASE']);
export type IntelligenceSource = z.infer<typeof IntelligenceSourceSchema>;

export const MarketSignalSchema = z.enum(['IMPROVING', 'STABLE', 'WORSENING']);
export type MarketSignal = z.infer<typeof MarketSignalSchema>;

// ── POST /api/intelligence/snapshots — request body ──────────────────────────

export const CreateSnapshotSchema = z
  .object({
    postcode: z
      .string()
      .min(2, 'Postcode is required')
      .max(10)
      .transform((v) => v.trim().toUpperCase()),
    propertyValue: z.number().positive('Property value must be positive'),
    mortgageAmount: z.number().positive('Mortgage amount must be positive'),
    termYears: z.number().int().min(1).max(40),
    deposit: z.number().nonnegative().optional(),
    grossIncome: z.number().nonnegative().optional(),
    secondIncome: z.number().nonnegative().optional(),
    monthlyCommitments: z.number().nonnegative().optional(),
    caseId: z.string().optional(),
    source: IntelligenceSourceSchema,
    confirmedAt: z.string().datetime().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.source === 'CONFIRMED_FROM_CASE') {
      if (!data.caseId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'caseId is required when source is CONFIRMED_FROM_CASE',
          path: ['caseId'],
        });
      }
      if (!data.confirmedAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'confirmedAt is required when source is CONFIRMED_FROM_CASE',
          path: ['confirmedAt'],
        });
      }
    }
  });
export type CreateSnapshotInput = z.infer<typeof CreateSnapshotSchema>;

// ── Snapshot response shape — fully rendered, no client-side maths needed ─────

export interface SnapshotGeography {
  region: string | null;
  adminDistrict: string | null;
  constituency: string | null;
}

/**
 * Everything the result panels render — no client-side maths required.
 * Declared as a type alias (not an interface) so it satisfies Prisma's
 * InputJsonValue, which requires an implicit index signature.
 */
export type SnapshotOutputs = {
  ltvPct: number | null;
  ltvBandLabel: 'HIGH' | 'STANDARD' | null;
  ltiRatio: number | null;
  dtiPct: number | null;
  dtiBandLabel: 'WATCH' | 'OK' | null;
  monthlyPayment: number | null;
  marketSignal: MarketSignal | null;
  benchmarkRate2yr: number | null;
  benchmarkRate5yr: number | null;
  benchmarkRateVariable75: number | null;
  effectiveNewRate: number | null;
  /** Property value against the local median, as a percentage difference. */
  vsMedianPct: number | null;
};

export type SnapshotSources = {
  rates: { source: string; seriesId: string; value: number; asAt: string } | null;
  localPrices: {
    source: string;
    outwardCode: string;
    medianPrice: number;
    change12mPct: number | null;
    txnCount12m: number;
    asOf: string;
  } | null;
  geography: { source: string; region: string | null; adminDistrict: string | null } | null;
};

export interface SnapshotResponse {
  id: string;
  orgId: string;
  caseId: string | null;
  source: IntelligenceSource;
  confirmedAt: string | null;
  generatedAt: string;
  postcode: string;
  outwardCode: string;
  propertyValue: number;
  deposit: number | null;
  mortgageAmount: number;
  termYears: number;
  grossIncome: number | null;
  secondIncome: number | null;
  monthlyCommitments: number | null;
  ltv: number | null;
  lti: number | null;
  dti: number | null;
  dtiBand: string | null;
  monthlyPayment: number | null;
  marketSignal: MarketSignal | null;
  insightText: string;
  watchText: string | null;
  outputsJson: SnapshotOutputs;
  sourcesJson: SnapshotSources;
  geography: SnapshotGeography;
}

// ── GET /api/intelligence/cases/:caseId/preview — response ───────────────────

export interface PresenceField<T> {
  value: T | null;
  present: boolean;
}

export interface CasePreviewResponse {
  caseLabel: string;
  postcode: PresenceField<string>;
  propertyValue: PresenceField<number>;
  deposit: PresenceField<number>;
  mortgageAmount: PresenceField<number>;
  termYears: PresenceField<number>;
  grossIncome: PresenceField<number>;
  monthlyCommitments: PresenceField<number>;
}

// ── GET /api/intelligence/overview — response ─────────────────────────────────

export interface RateCard {
  seriesId: string;
  label: string;
  value: number;
  change12mBps: number | null;
  asAt: string;
  retrievedAt?: string;
}

export interface FeedStatusCard {
  feedId: string;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  isStale: boolean;
}

export interface OverviewResponse {
  rates: RateCard[];
  marketSignal: MarketSignal | null;
  feedStatuses: FeedStatusCard[];
}

// ── GET /api/intelligence/rates/current — response ───────────────────────────

export interface CurrentRatePoint {
  value: number;
  asAt: string;
  retrievedAt?: string;
}

export interface CurrentRatesResponse {
  fixed2yr: CurrentRatePoint | null;
  fixed5yr: CurrentRatePoint | null;
  variable75: CurrentRatePoint | null;
  bankRate?: CurrentRatePoint | null;
}

// ── PRD-16: Lender directory, Property, CaseNote, ClientInfoRequest schemas ───

// Enums
export const LenderStatusSchema = z.enum(['ACTIVE', 'INACTIVE', 'LEGACY']);
export type LenderStatus = z.infer<typeof LenderStatusSchema>;

export const LenderSourceSchema = z.enum(['SEED', 'FCA', 'OTHER']);
export type LenderSource = z.infer<typeof LenderSourceSchema>;

export const PropertyTypeSchema = z.enum(['RESIDENTIAL', 'BTL', 'OTHER']);
export type PropertyType = z.infer<typeof PropertyTypeSchema>;

export const CaseNoteSourceSchema = z.enum(['ADVISER', 'INTEL', 'SYSTEM']);
export type CaseNoteSource = z.infer<typeof CaseNoteSourceSchema>;

export const InfoRequestStatusSchema = z.enum(['OUTSTANDING', 'FULFILLED', 'CANCELLED']);
export type InfoRequestStatus = z.infer<typeof InfoRequestStatusSchema>;

// ── GET /api/lenders?q= ───────────────────────────────────────────────────────

export const LenderSearchQuerySchema = z.object({
  q: z.string().optional(),
});
export type LenderSearchQuery = z.infer<typeof LenderSearchQuerySchema>;

/** Shape of a single lender row returned by GET /api/lenders */
export interface LenderRow {
  id: string;
  name: string;
  normalizedName: string;
  status: LenderStatus;
  source: LenderSource;
}

// ── POST /api/cases/:id/notes ─────────────────────────────────────────────────

export const CreateCaseNoteSchema = z.object({
  body: z.string().min(1, 'Note body is required'),
  tag: z.string().optional(),
});
export type CreateCaseNoteInput = z.infer<typeof CreateCaseNoteSchema>;

// ── POST /api/clients/:id/properties ─────────────────────────────────────────

export const CreatePropertySchema = z.object({
  postcode: z
    .string()
    .min(2, 'Postcode is required')
    .max(10)
    .transform((v) => v.trim().toUpperCase()),
  address: z.record(z.string(), z.unknown()).optional(),
  tenure: z.string().optional(),
  type: PropertyTypeSchema.optional(),
  currentValue: z.number().positive().optional(),
  monthlyRent: z.number().nonnegative().optional(),
});
export type CreatePropertyInput = z.infer<typeof CreatePropertySchema>;

// ── PATCH /api/cases/:id — date spine + account strip ────────────────────────

export const UpdateCaseDateSpineSchema = z.object({
  aipAt: z.string().datetime().nullable().optional(),
  submittedAt: z.string().datetime().nullable().optional(),
  offerIssuedAt: z.string().datetime().nullable().optional(),
  offerExpiresAt: z.string().datetime().nullable().optional(),
  exchangeAt: z.string().datetime().nullable().optional(),
  completionAt: z.string().datetime().nullable().optional(),
  rateType: z.string().nullable().optional(),
  monthlyPayment: z.number().nullable().optional(),
  initialRateEndsAt: z.string().datetime().nullable().optional(),
  chargeType: z.string().nullable().optional(),
  isOffset: z.boolean().nullable().optional(),
});
export type UpdateCaseDateSpineInput = z.infer<typeof UpdateCaseDateSpineSchema>;

// ── POST /api/cases/:id/info-requests ────────────────────────────────────────

export const CreateInfoRequestSchema = z.object({
  checklistItemId: z.string().optional(),
  documentType: DocumentTypeSchema.optional(),
  body: z.string().optional(),
  channel: MessageChannelSchema.optional(),
}).refine(
  (data) => data.checklistItemId !== undefined || data.documentType !== undefined,
  { message: 'Either checklistItemId or documentType is required' },
);
export type CreateInfoRequestInput = z.infer<typeof CreateInfoRequestSchema>;

// ── PRD-25: Existing Product Snapshot (Case.existingProduct) ──────────────────

export const ExistingProductSchema = z.object({
  lenderId: z.string().min(1).optional(),
  lenderName: z.string().trim().min(1, 'Existing lender name is required'),
  productName: z.string().trim().max(200).optional(),
  rateType: z.string().trim().max(60).optional(),
  currentRate: z.number().min(0).max(50).optional(),
  rateEndsAt: caseDateField(),
  monthlyPayment: z.number().nonnegative().optional(),
  outstandingBalance: z.number().nonnegative().optional(),
  remainingTermMonths: z.number().int().positive().optional(),
  ercAmount: z.number().nonnegative().optional(),
  ercPct: z.number().min(0).max(100).optional(),
  ercEndsAt: caseDateField(),
  accountReference: z.string().trim().max(64).optional(),
});
export type ExistingProductInput = z.infer<typeof ExistingProductSchema>;

// ── PRD-21: ProtectionPolicy Schemas ──────────────────────────────────────────

export const ProtectionTypeSchema = z.enum([
  'LIFE',
  'INCOME_PROTECTION',
  'CRITICAL_ILLNESS',
  'LIFE_AND_CI',
  'OTHER',
]);
export type ProtectionType = z.infer<typeof ProtectionTypeSchema>;

export const ProtectionStatusSchema = z.enum([
  'QUOTED',
  'APPLIED',
  'IN_FORCE',
  'DECLINED',
  'CANCELLED',
]);
export type ProtectionStatus = z.infer<typeof ProtectionStatusSchema>;

export const CreateProtectionPolicySchema = z
  .object({
    clientId: z.string().min(1, 'Client is required'),
    caseId: z.string().min(1).nullable().optional(),
    type: ProtectionTypeSchema,
    otherTypeName: z.string().trim().max(120).nullable().optional(),
    provider: z.string().trim().max(120).nullable().optional(),
    policyNumber: z.string().trim().max(80).nullable().optional(),
    coverAmount: z.number().nonnegative('Cover amount must be 0 or greater').nullable().optional(),
    monthlyPremium: z
      .number()
      .nonnegative('Monthly premium must be 0 or greater')
      .nullable()
      .optional(),
    termYears: z.number().int().positive('Term years must be positive').nullable().optional(),
    status: ProtectionStatusSchema.default('QUOTED'),
    businessDoneAt: caseDateField(),
    assignedMemberId: z.string().min(1).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'OTHER' && !data.otherTypeName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otherTypeName'],
        message: 'Specify the protection type when Other is selected',
      });
    }
  });
export type CreateProtectionPolicyInput = z.infer<typeof CreateProtectionPolicySchema>;

export const UpdateProtectionPolicySchema = z
  .object({
    caseId: z.string().min(1).nullable().optional(),
    type: ProtectionTypeSchema.optional(),
    otherTypeName: z.string().trim().max(120).nullable().optional(),
    provider: z.string().trim().max(120).nullable().optional(),
    policyNumber: z.string().trim().max(80).nullable().optional(),
    coverAmount: z.number().nonnegative('Cover amount must be 0 or greater').nullable().optional(),
    monthlyPremium: z
      .number()
      .nonnegative('Monthly premium must be 0 or greater')
      .nullable()
      .optional(),
    termYears: z.number().int().positive('Term years must be positive').nullable().optional(),
    status: ProtectionStatusSchema.optional(),
    businessDoneAt: caseDateField(),
    assignedMemberId: z.string().min(1).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'OTHER' && !data.otherTypeName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otherTypeName'],
        message: 'Specify the protection type when Other is selected',
      });
    }
  });
export type UpdateProtectionPolicyInput = z.infer<typeof UpdateProtectionPolicySchema>;

export const ListProtectionPoliciesQuerySchema = z.object({
  clientId: z.string().min(1).optional(),
  caseId: z.string().min(1).optional(),
  type: ProtectionTypeSchema.optional(),
  status: ProtectionStatusSchema.optional(),
  adviser: z.string().min(1).optional(),
  from: caseDateField(),
  to: caseDateField(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListProtectionPoliciesQuery = z.infer<typeof ListProtectionPoliciesQuerySchema>;

// ── PRD-22: CaseFee (Broker Commission & Fee Tracking) Schemas ────────────────

export const FeeKindSchema = z.enum(['BROKER_FEE', 'PROC_FEE']);
export type FeeKind = z.infer<typeof FeeKindSchema>;

export const FeePayerSchema = z.enum(['CLIENT', 'LENDER']);
export type FeePayer = z.infer<typeof FeePayerSchema>;

export const FeeBasisSchema = z.enum(['FIXED', 'PERCENT_OF_LOAN']);
export type FeeBasis = z.infer<typeof FeeBasisSchema>;

export const FeeStatusSchema = z.enum([
  'NOT_RECEIVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'WRITTEN_OFF',
]);
export type FeeStatus = z.infer<typeof FeeStatusSchema>;

const MONEY_DECIMAL_STRING_RE = /^\d+(?:\.\d{1,2})?$/;

const nonNegativeMoneyInput = z
  .union([
    z.number().nonnegative().finite(),
    z
      .string()
      .trim()
      .refine((v) => MONEY_DECIMAL_STRING_RE.test(v), 'Enter a valid non-negative GBP amount (up to 2 decimal places)'),
  ])
  .transform((v) => (typeof v === 'number' ? v.toFixed(2) : Number(v).toFixed(2)));

const nonNegativePercentInput = z
  .union([
    z.number().min(0).max(100).finite(),
    z
      .string()
      .trim()
      .refine((v) => /^\d+(?:\.\d{1,4})?$/.test(v) && Number(v) <= 100, 'Enter a percentage between 0 and 100'),
  ])
  .transform((v) => String(v));

const CaseFeeBaseShape = {
  caseId: z.string().min(1).nullable().optional(),
  protectionPolicyId: z.string().min(1).nullable().optional(),
  productConsideredId: z.string().min(1).nullable().optional(),
  feeKind: FeeKindSchema,
  payer: FeePayerSchema.optional(),
  basis: FeeBasisSchema.default('FIXED'),
  amountExpected: nonNegativeMoneyInput.optional(),
  percent: nonNegativePercentInput.nullable().optional(),
  status: FeeStatusSchema.default('NOT_RECEIVED'),
  amountReceived: nonNegativeMoneyInput.optional(),
  receivedAt: caseDateField(),
  dueAt: caseDateField(),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
};

function refineCaseFeeBasis(
  data: { basis?: FeeBasis; amountExpected?: string; percent?: string | null },
  ctx: z.RefinementCtx,
) {
  if (data.basis === 'FIXED' && data.amountExpected === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['amountExpected'],
      message: 'Expected amount is required for fixed fees',
    });
  }
  if (data.basis === 'PERCENT_OF_LOAN' && (data.percent === undefined || data.percent === null)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['percent'],
      message: 'Percentage is required for percent-of-loan fees',
    });
  }
}

export const CreateCaseFeeSchema = z
  .object(CaseFeeBaseShape)
  .superRefine((data, ctx) => {
    if (!data.caseId && !data.protectionPolicyId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['caseId'],
        message: 'Either caseId or protectionPolicyId is required',
      });
    }
    refineCaseFeeBasis(data, ctx);
  });
export type CreateCaseFeeInput = z.infer<typeof CreateCaseFeeSchema>;

/** Route-scoped fee schema for POST /api/cases/[id]/fees where `caseId` comes from the path. */
export const CreateCaseFeeForCaseSchema = z
  .object(CaseFeeBaseShape)
  .superRefine(refineCaseFeeBasis);
export type CreateCaseFeeForCaseInput = z.infer<typeof CreateCaseFeeForCaseSchema>;

export const UpdateCaseFeeSchema = z.object({
  productConsideredId: z.string().min(1).nullable().optional(),
  feeKind: FeeKindSchema.optional(),
  payer: FeePayerSchema.optional(),
  basis: FeeBasisSchema.optional(),
  amountExpected: nonNegativeMoneyInput.optional(),
  percent: nonNegativePercentInput.nullable().optional(),
  status: FeeStatusSchema.optional(),
  amountReceived: nonNegativeMoneyInput.optional(),
  receivedAt: caseDateField(),
  dueAt: caseDateField(),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type UpdateCaseFeeInput = z.infer<typeof UpdateCaseFeeSchema>;

export const FeesSummaryQuerySchema = z.object({
  from: caseDateField(),
  to: caseDateField(),
  adviser: z.string().min(1).optional(),
  stage: CaseStageSchema.optional(),
});
export type FeesSummaryQuery = z.infer<typeof FeesSummaryQuerySchema>;

// ── PRD-24: ExistingMortgage & Rate-End Alerts Schemas ────────────────────────

export const ExistingRateTypeSchema = z.enum([
  'FIXED',
  'TRACKER',
  'VARIABLE',
  'DISCOUNT',
  'OTHER',
]);
export type ExistingRateType = z.infer<typeof ExistingRateTypeSchema>;

export const ExistingMortgageSourceSchema = z.enum([
  'FACT_FIND',
  'MANUAL',
  'CASE_COMPLETION',
]);
export type ExistingMortgageSource = z.infer<typeof ExistingMortgageSourceSchema>;

export const RateEndWorkflowStatusSchema = z.enum([
  'NOT_CONTACTED',
  'CONTACTED',
  'CASE_OPENED',
  'DISMISSED',
]);
export type RateEndWorkflowStatus = z.infer<typeof RateEndWorkflowStatusSchema>;

const ExistingMortgageBaseShape = {
  clientId: z.string().min(1, 'Client is required'),
  propertyId: z.string().min(1).nullable().optional(),
  sourceCaseId: z.string().min(1).nullable().optional(),
  lenderId: z.string().min(1).nullable().optional(),
  lenderOtherName: z.string().trim().max(120).nullable().optional(),
  productName: z.string().trim().max(200).nullable().optional(),
  rateType: ExistingRateTypeSchema.default('FIXED'),
  currentRate: z.number().min(0).max(50).nullable().optional(),
  balance: nonNegativeMoneyInput.nullable().optional(),
  monthlyPayment: nonNegativeMoneyInput.nullable().optional(),
  rateEndsAt: caseDateField(),
  ercAmount: nonNegativeMoneyInput.nullable().optional(),
  ercPct: nonNegativePercentInput.nullable().optional(),
  ercEndsAt: caseDateField(),
  termEndsAt: caseDateField(),
  accountReference: z.string().trim().max(64).nullable().optional(),
  source: ExistingMortgageSourceSchema.default('MANUAL'),
  workflowStatus: RateEndWorkflowStatusSchema.default('NOT_CONTACTED'),
  notes: z.string().trim().max(2000).nullable().optional(),
};

export const CreateExistingMortgageSchema = z
  .object(ExistingMortgageBaseShape)
  .superRefine((data, ctx) => {
    if (!data.lenderId && !data.lenderOtherName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lenderOtherName'],
        message: 'Select a lender or enter a lender name',
      });
    }
  });
export type CreateExistingMortgageInput = z.infer<typeof CreateExistingMortgageSchema>;

export const UpdateExistingMortgageSchema = z.object({
  propertyId: z.string().min(1).nullable().optional(),
  lenderId: z.string().min(1).nullable().optional(),
  lenderOtherName: z.string().trim().max(120).nullable().optional(),
  productName: z.string().trim().max(200).nullable().optional(),
  rateType: ExistingRateTypeSchema.optional(),
  currentRate: z.number().min(0).max(50).nullable().optional(),
  balance: nonNegativeMoneyInput.nullable().optional(),
  monthlyPayment: nonNegativeMoneyInput.nullable().optional(),
  rateEndsAt: caseDateField(),
  ercAmount: nonNegativeMoneyInput.nullable().optional(),
  ercPct: nonNegativePercentInput.nullable().optional(),
  ercEndsAt: caseDateField(),
  termEndsAt: caseDateField(),
  accountReference: z.string().trim().max(64).nullable().optional(),
  workflowStatus: RateEndWorkflowStatusSchema.optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type UpdateExistingMortgageInput = z.infer<typeof UpdateExistingMortgageSchema>;

export const RateEndsQuerySchema = z.object({
  window: z.coerce.number().int().min(1).max(730).optional(),
  adviser: z.string().min(1).optional(),
  status: RateEndWorkflowStatusSchema.optional(),
  clientId: z.string().min(1).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25),
});
export type RateEndsQuery = z.infer<typeof RateEndsQuerySchema>;

export const RateEndNotificationSettingsSchema = z.object({
  leadDays: z
    .array(z.number().int().min(1).max(365))
    .min(1, 'Select at least one alert lead time')
    .max(6)
    .optional(),
  emailEnabled: z.boolean().optional(),
});
export type RateEndNotificationSettingsInput = z.infer<typeof RateEndNotificationSettingsSchema>;
