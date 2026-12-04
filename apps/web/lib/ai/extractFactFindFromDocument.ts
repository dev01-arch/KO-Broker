import { openRouterChatCompletion, type OpenRouterMessageContent } from '@/lib/ai/openRouterClient';
import type { ExtractApplicantTarget } from '@ko/types';

/** Partial portal fact-find form fields returned by AI extraction. */
export type ExtractedFactFindForm = Record<string, unknown>;

export interface ApplicantNameMatch {
  applicant: 'CLIENT1' | 'CLIENT2';
  confidence: 'high' | 'medium';
}

export interface CaseApplicantNames {
  client1Name?: string | null;
  client2Name?: string | null;
}

export interface ExtractFactFindInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  documentCategory?: string;
  applicant?: ExtractApplicantTarget;
  caseApplicants?: CaseApplicantNames;
}

export interface ExtractFactFindResult {
  extracted: ExtractedFactFindForm;
  fieldsFound: number;
  documentCategory?: string;
  applicant: ExtractApplicantTarget;
  nameMatch?: ApplicantNameMatch | null;
}

export interface ExtractFactFindDeps {
  chatCompletion: typeof openRouterChatCompletion;
  extractPdfTextImpl: (buffer: Buffer) => Promise<string | undefined>;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
]);

const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

/** Infer MIME from filename when the browser/OS leaves `file.type` empty. */
export function inferMimeTypeFromFilename(filename: string): string | undefined {
  const ext = filename.split('.').pop()?.toLowerCase().trim();
  if (!ext) return undefined;
  return EXT_TO_MIME[ext];
}

export function resolveExtractMimeType(mimeType: string | undefined, filename: string): string {
  const raw = (mimeType || '').trim().toLowerCase();
  if (raw && raw !== 'application/octet-stream' && ALLOWED_MIME_TYPES.has(raw)) {
    return raw === 'image/jpg' ? 'image/jpeg' : raw;
  }
  const inferred = inferMimeTypeFromFilename(filename);
  if (inferred) return inferred;
  return raw || 'application/octet-stream';
}

function normalizeCategory(category?: string): string {
  return (category || 'Other / general').trim();
}

export function categoryKey(category: string): string {
  return category.trim().toLowerCase();
}

type ApplicantPrefix = 'client1' | 'client2';

function applicantPrefix(applicant: ExtractApplicantTarget): ApplicantPrefix {
  return applicant === 'CLIENT2' ? 'client2' : 'client1';
}

export interface CategoryFieldSpec {
  key: string;
  summary: string;
  fieldsForApplicant: (applicant: ExtractApplicantTarget) => string[];
  guidanceForApplicant: (applicant: ExtractApplicantTarget) => string;
}

/**
 * Single iterable category -> expected fields table (PRD-26 BR-2).
 * Parameterised by applicant (`CLIENT1` | `CLIENT2` | `JOINT`) so tests can
 * iterate every category × applicant combination cleanly.
 */
export const FACT_FIND_CATEGORY_FIELDS: Record<string, CategoryFieldSpec> = {
  'personal details': {
    key: 'personal details',
    summary: 'Identity / personal documents (passport, driving licence, utility bill, proof of address)',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? ['client1Personal', 'client2Personal']
        : [`${applicantPrefix(applicant)}Personal`],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `Focus on identity / proof-of-address documents for both applicants.
Populate client1Personal and/or client2Personal where each person's name, DOB, nationality, contact details, or addresses appear.
Do not invent employment, income, credit cards, loans, or property figures.`;
      }
      const prefix = applicantPrefix(applicant);
      return `Focus on identity / personal documents (passport, driving licence, utility bill, proof of address, photo ID).
Populate ${prefix}Personal only: name, DOB, nationality, contact details, marital status, dependants, current/previous addresses.
Do not populate the other applicant and do not invent employment, income, credit cards, loans, or property figures.`;
    },
  },
  employment: {
    key: 'employment',
    summary: 'Employment contract, offer letter, P60 cover, employer confirmation letter',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? ['client1Employment', 'client2Employment']
        : [`${applicantPrefix(applicant)}Employment`],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `Focus on employment evidence. Populate client1Employment and/or client2Employment only when clearly labelled for each applicant.
Map status to one of: EMPLOYED_FT, EMPLOYED_PT, SELF_EMPLOYED_SOLE, SELF_EMPLOYED_LTD, PARTNERSHIP, CONTRACTOR, RETIRED, UNEMPLOYED.
Do not invent income amounts unless clearly printed on the document.`;
      }
      const prefix = applicantPrefix(applicant);
      return `Focus on employment evidence (contract, offer letter, P60 cover, employer confirmation letter, or photo of those).
Populate ${prefix}Employment only: employmentStatus, employerName, employerAddress, employerTel, startDate, contractType, payslipFrequency.
Map status to one of: EMPLOYED_FT, EMPLOYED_PT, SELF_EMPLOYED_SOLE, SELF_EMPLOYED_LTD, PARTNERSHIP, CONTRACTOR, RETIRED, UNEMPLOYED.
Do not invent income amounts unless clearly printed on the document.`;
    },
  },
  income: {
    key: 'income',
    summary: 'Payslip, SA302, tax computation, P60, dividend voucher',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? ['client1Income', 'client2Income']
        : [`${applicantPrefix(applicant)}Income`, `${applicantPrefix(applicant)}Employment`],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `Focus on joint/shared income or bank income evidence.
Populate client1Income and/or client2Income only when attributed to an individual; populate shared rental/household figures if clearly shown.
Do not invent credit commitments or adverse markers.`;
      }
      const prefix = applicantPrefix(applicant);
      return `Focus on income evidence (payslip, SA302, tax computation, P60, dividend voucher, or photo of those).
Populate ${prefix}Income (and ${prefix}Employment employerName if shown): grossSalary, niNumber, bonusAmount, bonusFrequency, rentalIncome.
If the document is a monthly payslip, annualise only when the annual figure is explicitly stated; otherwise leave grossSalary as the stated period amount only if labelled as annual.
Do not invent credit commitments or adverse markers.`;
    },
  },
  'financial commitments': {
    key: 'financial commitments',
    summary: 'Loan agreements, credit card statements, mortgage statements, HP agreements',
    fieldsForApplicant: () => [
      'creditCards',
      'loans',
      'hasExistingMortgage',
      'existingMortgageLender',
      'existingMortgageBalance',
      'existingMortgageMonthly',
      'existingMortgageRate',
    ],
    guidanceForApplicant: (applicant) => {
      const jointNote =
        applicant === 'JOINT'
          ? 'Treat as shared household commitments / existing mortgage for the couple (PRD-26 Q1).'
          : `Attribute commitments cleanly without inventing ${applicantPrefix(applicant)} personal identity details beyond what is shown.`;
      return `Focus on commitments (loan agreements, credit card statements, mortgage statements, HP agreements, or photos).
Populate creditCards[], loans[], and existing mortgage fields when present. ${jointNote}`;
    },
  },
  'credit report': {
    key: 'credit report',
    summary: 'Experian, Equifax, TransUnion credit reports',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? [
            'client1Personal',
            'client1Employment',
            'client1Income',
            'client1MissedPayments',
            'client1MissedPaymentsDetail',
            'client1CCJ',
            'client1CCJDetail',
            'client2Personal',
            'client2Employment',
            'client2Income',
            'client2MissedPayments',
            'client2MissedPaymentsDetail',
            'client2CCJ',
            'client2CCJDetail',
            'creditCards',
            'loans',
            'existingMortgageLender',
            'existingMortgageBalance',
            'existingMortgageMonthly',
            'existingMortgageRate',
            'caseType',
            'hasExistingMortgage',
          ]
        : [
            `${applicantPrefix(applicant)}Personal`,
            `${applicantPrefix(applicant)}Employment`,
            `${applicantPrefix(applicant)}Income`,
            `${applicantPrefix(applicant)}MissedPayments`,
            `${applicantPrefix(applicant)}MissedPaymentsDetail`,
            `${applicantPrefix(applicant)}CCJ`,
            `${applicantPrefix(applicant)}CCJDetail`,
            'creditCards',
            'loans',
            'existingMortgageLender',
            'existingMortgageBalance',
            'existingMortgageMonthly',
            'existingMortgageRate',
            'caseType',
            'hasExistingMortgage',
          ],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `Joint credit reports (Experian, Equifax, TransUnion) — PDF or screenshot/photo:
Populate BOTH client1Personal/client1Employment/client1Income/client1MissedPayments/client1CCJ and client2Personal/client2Employment/client2Income/client2MissedPayments/client2CCJ blocks where each partner's details appear, plus shared creditCards[], loans[], and existing mortgage fields.
If the document indicates remortgage intent, set caseType to "REMORTGAGE" and hasExistingMortgage to true.`;
      }
      const prefix = applicantPrefix(applicant);
      return `Credit reports (Experian, Equifax, TransUnion) — PDF or screenshot/photo:
Map personal details into ${prefix}Personal, employment into ${prefix}Employment, income into ${prefix}Income, and adverse markers into ${prefix}MissedPayments/Detail and ${prefix}CCJ/Detail, plus existing mortgage accounts, creditCards, loans, and broker notes.
If the document indicates remortgage intent, set caseType to "REMORTGAGE" and hasExistingMortgage to true.`;
    },
  },
  'property details': {
    key: 'property details',
    summary: 'Property valuations, ESIS, mortgage offer, particulars',
    fieldsForApplicant: () => [
      'propertyValue',
      'mortgageRequired',
      'depositSource',
      'termRequired',
      'caseType',
    ],
    guidanceForApplicant: () => `Focus on property / mortgage illustrations (valuation, ESIS, offer, particulars, or photos).
Populate propertyValue, mortgageRequired, depositSource, termRequired, caseType hints, intended use if stated.
Do not invent personal or employment history.`,
  },
  'adverse credit': {
    key: 'adverse credit',
    summary: 'Defaults, CCJ certificates, IVA docs, arrears letters',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? [
            'client1MissedPayments',
            'client1MissedPaymentsDetail',
            'client1CCJ',
            'client1CCJDetail',
            'client2MissedPayments',
            'client2MissedPaymentsDetail',
            'client2CCJ',
            'client2CCJDetail',
            'creditCards',
            'loans',
          ]
        : [
            `${applicantPrefix(applicant)}MissedPayments`,
            `${applicantPrefix(applicant)}MissedPaymentsDetail`,
            `${applicantPrefix(applicant)}CCJ`,
            `${applicantPrefix(applicant)}CCJDetail`,
            'creditCards',
            'loans',
          ],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `Focus on adverse credit evidence (defaults, CCJ certificates, IVA docs, arrears letters).
Populate client1MissedPayments/client1CCJ and/or client2MissedPayments/client2CCJ with Yes/No and concise detail matching the named applicant(s), plus creditCards/loans if clearly listed.`;
      }
      const prefix = applicantPrefix(applicant);
      return `Focus on adverse credit evidence (defaults, CCJ certificates, IVA docs, arrears letters, or photos).
Populate ${prefix}MissedPayments / ${prefix}MissedPaymentsDetail and ${prefix}CCJ / ${prefix}CCJDetail with Yes/No and concise detail from the document.
Also capture creditCards/loans if clearly listed. Do not invent clean credit where markers are shown.`;
    },
  },
  'goals & preferences': {
    key: 'goals & preferences',
    summary: 'Advice notes, client emails, preference summaries',
    fieldsForApplicant: () => ['goals', 'whatMatters', 'adviserNotes'],
    guidanceForApplicant: () => `Focus on advice notes, client emails, or preference summaries.
Populate goals, whatMatters, and adviserNotes only when explicitly present. Do not invent scores or personal data.`,
  },
  'vulnerability assessment': {
    key: 'vulnerability assessment',
    summary: 'Explicit Consumer Duty / vulnerability questionnaire notes',
    fieldsForApplicant: () => [],
    guidanceForApplicant: () => `Focus only on explicitly stated vulnerability / Consumer Duty notes.
If the document does not contain vulnerability questionnaire answers, return {} (empty object).
Never invent vulnerabilityScores.`,
  },
  other: {
    key: 'other',
    summary: 'General / uncategorised mortgage document',
    fieldsForApplicant: (applicant) =>
      applicant === 'JOINT'
        ? [
            'client1Personal',
            'client1Employment',
            'client1Income',
            'client2Personal',
            'client2Employment',
            'client2Income',
            'creditCards',
            'loans',
            'propertyValue',
            'mortgageRequired',
            'hasExistingMortgage',
            'existingMortgageLender',
            'existingMortgageBalance',
            'existingMortgageMonthly',
            'existingMortgageRate',
          ]
        : [
            `${applicantPrefix(applicant)}Personal`,
            `${applicantPrefix(applicant)}Employment`,
            `${applicantPrefix(applicant)}Income`,
            `${applicantPrefix(applicant)}MissedPayments`,
            `${applicantPrefix(applicant)}MissedPaymentsDetail`,
            `${applicantPrefix(applicant)}CCJ`,
            `${applicantPrefix(applicant)}CCJDetail`,
            'creditCards',
            'loans',
            'propertyValue',
            'mortgageRequired',
          ],
    guidanceForApplicant: (applicant) => {
      if (applicant === 'JOINT') {
        return `General joint document: extract shared household/property/mortgage/commitment fields, plus client1 and/or client2 fields only where clearly attributed. Omit uncertain fields.`;
      }
      const prefix = applicantPrefix(applicant);
      return `General / unknown document for ${applicant}: extract any clearly stated fact-find fields under ${prefix}Personal, ${prefix}Employment, ${prefix}Income, ${prefix}MissedPayments, ${prefix}CCJ, commitments, or property.
Prefer omitting uncertain fields. For photos of documents, read printed text carefully and ignore background clutter.`;
    },
  },
};

export function categoryGuidance(
  category: string,
  applicant: ExtractApplicantTarget = 'CLIENT1',
): string {
  const spec = FACT_FIND_CATEGORY_FIELDS[categoryKey(category)] ?? FACT_FIND_CATEGORY_FIELDS.other!;
  return spec.guidanceForApplicant(applicant);
}

const PERSON_PERSONAL_SHAPE = {
  title: '',
  firstName: '',
  middleName: '',
  lastName: '',
  dob: '',
  nationality: '',
  contactNumber: '',
  email: '',
  maritalStatus: '',
  financialDependantsCount: '',
  currentAddress: { line1: '', line2: '', city: '', postcode: '' },
  previousAddress: { line1: '', line2: '', city: '', postcode: '', dateFrom: '' },
};

const PERSON_EMPLOYMENT_SHAPE = {
  employmentStatus: '',
  employerName: '',
  employerAddress: '',
  employerTel: '',
  startDate: '',
  contractType: '',
  payslipFrequency: '',
};

const PERSON_INCOME_SHAPE = {
  grossSalary: '',
  niNumber: '',
  bonusAmount: '',
  bonusFrequency: '',
  rentalIncome: '',
};

export function buildExtractionJsonShape(
  applicant: ExtractApplicantTarget = 'CLIENT1',
): Record<string, unknown> {
  const includeClient1 = applicant === 'CLIENT1' || applicant === 'JOINT';
  const includeClient2 = applicant === 'CLIENT2' || applicant === 'JOINT';

  return {
    caseType: '',
    hasExistingMortgage: false,
    ...(includeClient1
      ? {
          client1Personal: PERSON_PERSONAL_SHAPE,
          client1Employment: PERSON_EMPLOYMENT_SHAPE,
          client1Income: PERSON_INCOME_SHAPE,
        }
      : {}),
    ...(includeClient2
      ? {
          client2Personal: PERSON_PERSONAL_SHAPE,
          client2Employment: PERSON_EMPLOYMENT_SHAPE,
          client2Income: PERSON_INCOME_SHAPE,
        }
      : {}),
    creditCards: [{ id: 'cc1', limit: '', balance: '', monthlyPayment: '' }],
    loans: [{ id: 'l1', type: '', balance: '', monthlyPayment: '' }],
    existingMortgageLender: '',
    existingMortgageBalance: '',
    existingMortgageMonthly: '',
    existingMortgageRate: '',
    propertyValue: '',
    mortgageRequired: '',
    depositSource: '',
    termRequired: '',
    ...(includeClient1
      ? {
          client1MissedPayments: '',
          client1MissedPaymentsDetail: '',
          client1CCJ: '',
          client1CCJDetail: '',
        }
      : {}),
    ...(includeClient2
      ? {
          client2MissedPayments: '',
          client2MissedPaymentsDetail: '',
          client2CCJ: '',
          client2CCJDetail: '',
        }
      : {}),
    goals: '',
    whatMatters: '',
    adviserNotes: '',
  };
}

/**
 * Enforce applicant namespace boundaries deterministically after AI parsing:
 * `CLIENT2` must never emit any `client1*` keys, and `CLIENT1` must never emit
 * any `client2*` keys (PRD-26 BR-2 / BR-6).
 */
export function scopeExtractedToApplicant(
  extracted: ExtractedFactFindForm,
  applicant: ExtractApplicantTarget,
): ExtractedFactFindForm {
  if (applicant === 'JOINT') return extracted;
  const forbiddenPrefix = applicant === 'CLIENT2' ? 'client1' : 'client2';
  const filteredEntries = Object.entries(extracted).filter(
    ([key]) => !key.startsWith(forbiddenPrefix),
  );
  return Object.fromEntries(filteredEntries);
}

// ── Post-extraction name matching (PRD-26 BR-3) ───────────────────────────────

function normaliseName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(mr|mrs|ms|miss|dr|prof)\.?\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readExtractedName(extracted: ExtractedFactFindForm): string | null {
  for (const key of ['client1Personal', 'client2Personal'] as const) {
    const block = extracted[key];
    if (block && typeof block === 'object' && !Array.isArray(block)) {
      const rec = block as Record<string, unknown>;
      const first = typeof rec.firstName === 'string' ? rec.firstName.trim() : '';
      const last = typeof rec.lastName === 'string' ? rec.lastName.trim() : '';
      if (first && last) return `${first} ${last}`;
      if (last) return last;
      if (first) return first;
    }
  }
  return null;
}

function scoreNameMatch(extractedNorm: string, candidateNorm: string): 'high' | 'medium' | null {
  if (!extractedNorm || !candidateNorm) return null;
  if (extractedNorm === candidateNorm) return 'high';

  const extTokens = extractedNorm.split(' ').filter(Boolean);
  const candTokens = candidateNorm.split(' ').filter(Boolean);
  if (extTokens.length >= 2 && candTokens.length >= 2) {
    const extFirst = extTokens[0]!;
    const extLast = extTokens[extTokens.length - 1]!;
    const candFirst = candTokens[0]!;
    const candLast = candTokens[candTokens.length - 1]!;
    if (extFirst === candFirst && extLast === candLast) return 'high';
    if (extLast === candLast && extFirst[0] === candFirst[0]) return 'medium';
  }
  return null;
}

/**
 * Compare extracted document applicant name against Applicant 1 & Applicant 2
 * names on the case so UI can warn when the selected target looks wrong.
 */
export function matchExtractedApplicantName(
  extracted: ExtractedFactFindForm,
  applicants?: CaseApplicantNames,
): ApplicantNameMatch | null {
  if (!applicants) return null;
  const extractedRaw = readExtractedName(extracted);
  if (!extractedRaw) return null;

  const extractedNorm = normaliseName(extractedRaw);
  const c1Norm = applicants.client1Name ? normaliseName(applicants.client1Name) : '';
  const c2Norm = applicants.client2Name ? normaliseName(applicants.client2Name) : '';

  const m1 = c1Norm ? scoreNameMatch(extractedNorm, c1Norm) : null;
  const m2 = c2Norm ? scoreNameMatch(extractedNorm, c2Norm) : null;

  if (m1 === 'high' && m2 !== 'high') return { applicant: 'CLIENT1', confidence: 'high' };
  if (m2 === 'high' && m1 !== 'high') return { applicant: 'CLIENT2', confidence: 'high' };
  if (m1 && !m2) return { applicant: 'CLIENT1', confidence: m1 };
  if (m2 && !m1) return { applicant: 'CLIENT2', confidence: m2 };
  return null;
}

const SYSTEM_PROMPT = `You are an expert UK mortgage fact-find data extraction assistant.
Extract ONLY information explicitly present in the uploaded document.
Never invent, assume, or guess values. Omit fields you cannot confidently read.
Return valid JSON only — no markdown fences or commentary.

Use British English formatting for dates (DD/MM/YYYY) and currency (£).
For monetary amounts, return plain numbers without currency symbols or commas (e.g. 52000 not £52,000).
For employment status use one of: EMPLOYED_FT, EMPLOYED_PT, SELF_EMPLOYED_SOLE, SELF_EMPLOYED_LTD, PARTNERSHIP, CONTRACTOR, RETIRED, UNEMPLOYED.
For marital status use: SINGLE, MARRIED, CIVIL_PARTNERSHIP, SEPARATED, DIVORCED, WIDOWED.
For yes/no fact-find questions use exactly "Yes" or "No".

Name parsing: split full names into firstName, middleName (if present), lastName.
Address parsing: put street into line1, town/city into city, UK postcode into postcode.
National Insurance numbers: preserve spacing as shown or use standard format (e.g. CD 98 76 54 B).

When the upload is an image (PNG/JPEG photo or screenshot of a document):
- Read all visible printed text; tolerate slight blur, tilt, and glare.
- Prefer fields you can read confidently; omit illegible values.
- Ignore phone UI chrome, hands, table surfaces, and unrelated background text.`;

function buildDocumentContent(
  buffer: Buffer,
  filename: string,
  mimeType: string,
  extractedText?: string,
): OpenRouterMessageContent[] {
  if (extractedText && extractedText.trim().length >= 80) {
    return [
      {
        type: 'text',
        text: `Document filename: ${filename}\n\n--- Document text ---\n${extractedText.trim()}\n--- End document text ---`,
      },
    ];
  }

  const base64 = buffer.toString('base64');

  if (mimeType === 'application/pdf') {
    return [
      {
        type: 'file',
        file: {
          filename,
          file_data: `data:application/pdf;base64,${base64}`,
        },
      },
    ];
  }

  const imageMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
  return [
    {
      type: 'image_url',
      image_url: { url: `data:${imageMime};base64,${base64}` },
    },
  ];
}

async function extractPdfText(buffer: Buffer): Promise<string | undefined> {
  try {
    const mod = await import('pdf-parse/lib/pdf-parse.js');
    const pdfParse = (mod.default ?? mod) as (data: Buffer) => Promise<{ text?: string }>;
    const parsed = await pdfParse(buffer);
    const text = parsed.text?.replace(/\s+/g, ' ').trim();
    return text && text.length >= 80 ? text : undefined;
  } catch {
    return undefined;
  }
}

function stripEmptyValues(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return undefined;
  if (Array.isArray(value)) {
    const cleaned = value.map(stripEmptyValues).filter((v) => v !== undefined);
    return cleaned.length ? cleaned : undefined;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => [k, stripEmptyValues(v)] as const)
      .filter(([, v]) => v !== undefined);
    if (!entries.length) return undefined;
    return Object.fromEntries(entries);
  }
  return value;
}

function countLeafFields(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value !== 'object') return 1;
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + countLeafFields(item), 0);
  }
  return Object.values(value as Record<string, unknown>).reduce<number>(
    (sum, item) => sum + countLeafFields(item),
    0,
  );
}

function parseJsonResponse(raw: string): ExtractedFactFindForm {
  const trimmed = raw.trim();
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('AI response did not contain valid JSON');
  }
  const parsed = JSON.parse(jsonMatch[0]) as ExtractedFactFindForm;
  const cleaned = stripEmptyValues(parsed);
  if (!cleaned || typeof cleaned !== 'object') {
    return {};
  }
  return cleaned as ExtractedFactFindForm;
}

const defaultExtractDeps: ExtractFactFindDeps = {
  chatCompletion: openRouterChatCompletion,
  extractPdfTextImpl: extractPdfText,
};

export async function extractFactFindFromDocument(
  input: ExtractFactFindInput,
  deps: ExtractFactFindDeps = defaultExtractDeps,
): Promise<ExtractFactFindResult> {
  const mimeType = resolveExtractMimeType(input.mimeType, input.filename);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unsupported file type: ${input.mimeType || mimeType}`);
  }

  const applicant: ExtractApplicantTarget = input.applicant ?? 'CLIENT1';
  const category = normalizeCategory(input.documentCategory);
  const pdfText = mimeType === 'application/pdf' ? await deps.extractPdfTextImpl(input.buffer) : undefined;
  const documentContent = buildDocumentContent(
    input.buffer,
    input.filename,
    mimeType,
    pdfText,
  );
  const usesFilePlugin = mimeType === 'application/pdf' && !pdfText;
  const schemaShape = JSON.stringify(buildExtractionJsonShape(applicant), null, 2);
  const userPrompt = [
    'Extract mortgage fact-find fields from this document.',
    `Target applicant: ${applicant}`,
    `Document category hint: ${category}`,
    '',
    'Category-specific guidance:',
    categoryGuidance(category, applicant),
    '',
    'Return JSON with this exact shape (include only non-empty fields you found):',
    schemaShape,
  ].join('\n');

  const raw = await deps.chatCompletion({
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          ...documentContent,
          {
            type: 'text',
            text: userPrompt,
          },
        ],
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
    max_tokens: 4096,
    ...(usesFilePlugin
      ? { plugins: [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }] }
      : {}),
  });

  const rawExtracted = parseJsonResponse(raw);
  const extracted = scopeExtractedToApplicant(rawExtracted, applicant);
  const nameMatch = matchExtractedApplicantName(rawExtracted, input.caseApplicants);

  return {
    extracted,
    fieldsFound: countLeafFields(extracted),
    documentCategory: category,
    applicant,
    ...(nameMatch ? { nameMatch } : {}),
  };
}
