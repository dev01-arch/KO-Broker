import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import {
  ExtractApplicantTargetSchema,
  ExtractFactFindJsonSchema,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  MAX_DOCUMENT_FILE_SIZE_MB,
  type ExtractApplicantTarget,
} from '@ko/types';
import { isOwnedStorageKey } from '@/lib/api/documents-upload';
import {
  extractFactFindFromDocument,
  resolveExtractMimeType,
  type CaseApplicantNames,
} from '@/lib/ai/extractFactFindFromDocument';
import { isOpenRouterConfigured } from '@/lib/ai/openRouterClient';
import { getR2ObjectBuffer, R2StorageError } from '@/lib/storage/r2';
import { apiError } from '@/lib/api/responses';

const ALLOWED_EXTRACT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
]);

export interface FactFindExtractDeps {
  isAiConfigured: () => boolean;
  getR2Object: typeof getR2ObjectBuffer;
  findCaseApplicants: (orgId: string, caseId: string) => Promise<{
    found: boolean;
    applicants?: CaseApplicantNames;
  }>;
  extract: typeof extractFactFindFromDocument;
  logTelemetry: (entry: Record<string, unknown>) => void;
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function joinName(first?: unknown, last?: unknown): string | null {
  const f = typeof first === 'string' ? first.trim() : '';
  const l = typeof last === 'string' ? last.trim() : '';
  const full = `${f} ${l}`.trim();
  return full || null;
}

const defaultExtractDeps: FactFindExtractDeps = {
  isAiConfigured: isOpenRouterConfigured,
  getR2Object: getR2ObjectBuffer,
  findCaseApplicants: async (orgId, caseId) => {
    const row = await prisma.case.findFirst({
      where: { id: caseId, orgId },
      select: {
        client: { select: { firstName: true, lastName: true } },
        factFind: { select: { personalDetails: true } },
      },
    });
    if (!row) return { found: false };
    const pd = asRecord(row.factFind?.personalDetails);
    const form = asRecord(pd.portalFactFindForm);
    const c1Form = asRecord(form.client1Personal);
    const c2Form = asRecord(form.client2Personal);
    const c1Pd = asRecord(pd.client1);
    const c2Pd = asRecord(pd.client2);

    const client1Name =
      joinName(c1Form.firstName ?? c1Pd.firstName ?? pd.firstName, c1Form.lastName ?? c1Pd.lastName ?? pd.lastName) ??
      joinName(row.client.firstName, row.client.lastName);
    const client2Name = joinName(
      c2Form.firstName ?? c2Pd.firstName,
      c2Form.lastName ?? c2Pd.lastName,
    );

    return {
      found: true,
      applicants: { client1Name, client2Name },
    };
  },
  extract: extractFactFindFromDocument,
  logTelemetry: (entry) => {
    // Non-PII counts only — never log filenames, extracted values, or applicant names.
    console.info('[FactFindExtract]', JSON.stringify(entry));
  },
};

export async function handleFactFindExtraction(
  params: {
    req: NextRequest;
    channel: 'broker' | 'portal';
    orgId: string;
    fixedCaseId?: string;
    defaultApplicant?: ExtractApplicantTarget;
  },
  deps: FactFindExtractDeps = defaultExtractDeps,
): Promise<NextResponse> {
  const start = Date.now();
  const { req, channel, orgId } = params;

  if (!deps.isAiConfigured()) {
    return apiError(
      'SERVICE_UNAVAILABLE',
      'AI document extraction is not configured. Set OPENROUTER_API_KEY in your environment.',
      503,
    );
  }

  const contentType = req.headers.get('content-type') ?? '';
  let buffer: Buffer;
  let filename = 'document.pdf';
  let resolvedMime = 'application/pdf';
  let documentCategory: string | undefined;
  let applicant: ExtractApplicantTarget = params.defaultApplicant ?? 'CLIENT1';
  let caseId = params.fixedCaseId;

  if (contentType.includes('application/json')) {
    let rawJson: unknown;
    try {
      rawJson = await req.json();
    } catch {
      return apiError('VALIDATION_ERROR', 'Invalid JSON request body', 422);
    }

    const parsed = ExtractFactFindJsonSchema.safeParse(rawJson);
    if (!parsed.success) {
      return apiError(
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid extraction request',
        422,
      );
    }

    caseId = params.fixedCaseId ?? parsed.data.caseId;
    documentCategory = parsed.data.documentCategory;
    applicant = parsed.data.applicant;

    const expectedPrefix =
      channel === 'portal' && caseId
        ? `documents/${orgId}/portal-cases/${caseId}/`
        : caseId
          ? `documents/${orgId}/cases/${caseId}/`
          : `documents/${orgId}/`;

    if (!isOwnedStorageKey(parsed.data.storageKey, expectedPrefix)) {
      return apiError(
        'VALIDATION_ERROR',
        'Invalid storageKey for this organisation or case.',
        422,
      );
    }

    let obj: { buffer: Buffer; contentType?: string; contentLength?: number } | null;
    try {
      obj = await deps.getR2Object(parsed.data.storageKey);
    } catch (err) {
      if (err instanceof R2StorageError) {
        return apiError('STORAGE_UNAVAILABLE', err.message, 503);
      }
      return apiError('STORAGE_UNAVAILABLE', 'Failed to read uploaded file from storage.', 503);
    }

    if (!obj) {
      return apiError('VALIDATION_ERROR', 'Uploaded object was not found in storage.', 422);
    }

    if (obj.buffer.byteLength > MAX_DOCUMENT_FILE_SIZE_BYTES) {
      return apiError(
        'FILE_TOO_LARGE',
        `File exceeds the maximum allowed size of ${MAX_DOCUMENT_FILE_SIZE_MB} MB.`,
        413,
      );
    }

    buffer = obj.buffer;
    filename = path.posix.basename(parsed.data.storageKey) || 'document.pdf';
    resolvedMime = resolveExtractMimeType(obj.contentType, filename);
  } else if (contentType.includes('multipart/form-data')) {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return apiError('VALIDATION_ERROR', 'Failed to parse form data', 422);
    }

    const file = formData.get('file') as File | null;
    const catRaw = formData.get('documentCategory');
    documentCategory = typeof catRaw === 'string' && catRaw.trim() ? catRaw.trim() : undefined;
    const rawCaseId = formData.get('caseId');
    if (!caseId && typeof rawCaseId === 'string' && rawCaseId.trim()) {
      caseId = rawCaseId.trim();
    }

    const rawApplicant = formData.get('applicant');
    if (typeof rawApplicant === 'string' && rawApplicant.trim()) {
      const appParsed = ExtractApplicantTargetSchema.safeParse(rawApplicant.trim().toUpperCase());
      if (!appParsed.success) {
        return apiError(
          'VALIDATION_ERROR',
          'applicant must be one of CLIENT1, CLIENT2, or JOINT',
          422,
        );
      }
      applicant = appParsed.data;
    }

    if (!file || typeof file.arrayBuffer !== 'function') {
      return apiError('VALIDATION_ERROR', 'A file must be attached to the upload', 422);
    }

    if (file.size > MAX_DOCUMENT_FILE_SIZE_BYTES) {
      return apiError(
        'FILE_TOO_LARGE',
        `File exceeds the maximum allowed size of ${MAX_DOCUMENT_FILE_SIZE_MB} MB.`,
        413,
      );
    }

    resolvedMime = resolveExtractMimeType(file.type, file.name);
    filename = file.name;
    const arrayBuffer = await file.arrayBuffer();
    buffer = Buffer.from(arrayBuffer);
  } else {
    return apiError(
      'VALIDATION_ERROR',
      'Request must be application/json (storageKey) or multipart/form-data',
      422,
    );
  }

  if (!ALLOWED_EXTRACT_MIME_TYPES.has(resolvedMime)) {
    return apiError(
      'UNSUPPORTED_TYPE',
      `File type '${resolvedMime}' is not allowed. Accepted: PDF, PNG, JPEG.`,
      422,
    );
  }

  let caseApplicants: CaseApplicantNames | undefined;
  if (caseId) {
    const lookedUp = await deps.findCaseApplicants(orgId, caseId);
    if (!lookedUp.found) {
      return apiError('NOT_FOUND', 'Case not found', 404);
    }
    caseApplicants = lookedUp.applicants;
  }

  try {
    const result = await deps.extract({
      buffer,
      filename,
      mimeType: resolvedMime,
      documentCategory,
      applicant,
      caseApplicants,
    });

    deps.logTelemetry({
      channel,
      orgId,
      caseId: caseId ?? null,
      category: result.documentCategory,
      applicant: result.applicant,
      fieldsFound: result.fieldsFound,
      nameMatchApplicant: result.nameMatch?.applicant ?? null,
      durationMs: Date.now() - start,
    });

    if (result.fieldsFound === 0) {
      return apiError(
        'EXTRACTION_EMPTY',
        'No fact-find fields could be extracted from this document. Try a clearer PDF or image, or enter details manually.',
        422,
      );
    }

    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'An unexpected error occurred during extraction';
    deps.logTelemetry({
      channel,
      orgId,
      caseId: caseId ?? null,
      category: documentCategory ?? 'Other / general',
      applicant,
      fieldsFound: 0,
      outcome: 'error',
      errorMessage: message.slice(0, 240),
      durationMs: Date.now() - start,
    });
    console.error('[FactFindExtract] EXTRACTION_FAILED', message);
    return apiError('EXTRACTION_FAILED', message, 500);
  }
}
