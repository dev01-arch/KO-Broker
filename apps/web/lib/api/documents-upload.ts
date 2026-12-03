import path from 'node:path';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { logAuditEvent } from '@/lib/compliance/audit';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  MAX_DOCUMENT_FILE_SIZE_MB,
  type DocumentType,
} from '@ko/types';
import {
  createPresignedUploadUrl,
  headR2Object,
  R2StorageError,
  resolveR2StorageUrl,
  uploadToR2,
} from '@/lib/storage/r2';

export type UploadErrorCode =
  | 'VALIDATION_ERROR'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'STORAGE_UNAVAILABLE'
  | 'NOT_FOUND';

export interface UploadServiceError {
  ok: false;
  status: number;
  code: UploadErrorCode;
  message: string;
  fields?: Record<string, string[]>;
}

export interface UploadUrlResult {
  ok: true;
  uploadUrl: string;
  storageKey: string;
  maxFileSizeBytes: number;
  expiresInSeconds: number;
}

export interface DocumentUploadResult {
  ok: true;
  document: Record<string, unknown>;
}

export interface DocumentUploadDeps {
  findCase: (orgId: string, caseId: string) => Promise<{ id: string } | null>;
  findClient: (orgId: string, clientId: string) => Promise<{ id: string } | null>;
  createPresignedUrl: typeof createPresignedUploadUrl;
  headObject: typeof headR2Object;
  resolveStorageUrl: typeof resolveR2StorageUrl;
  uploadBuffer: typeof uploadToR2;
  createDocument: (data: {
    orgId: string;
    caseId: string | null;
    clientId: string | null;
    name: string;
    documentType: DocumentType;
    storageUrl: string;
    mimeType: string | null;
    sizeBytes: number | null;
    uploadedBy: string | null;
  }) => Promise<Record<string, unknown>>;
  fulfilInfoRequests: (
    orgId: string,
    caseId: string,
    documentId: string,
    documentType: DocumentType,
  ) => Promise<void>;
  writeAuditLog: typeof logAuditEvent;
}

const defaultDeps: DocumentUploadDeps = {
  findCase: (orgId, caseId) =>
    prisma.case.findFirst({ where: { id: caseId, orgId }, select: { id: true } }),
  findClient: (orgId, clientId) =>
    prisma.client.findFirst({ where: { id: clientId, orgId }, select: { id: true } }),
  createPresignedUrl: createPresignedUploadUrl,
  headObject: headR2Object,
  resolveStorageUrl: resolveR2StorageUrl,
  uploadBuffer: uploadToR2,
  createDocument: (data) =>
    prisma.document.create({ data }) as Promise<Record<string, unknown>>,
  fulfilInfoRequests: async (orgId, caseId, documentId, documentType) => {
    const { fulfilInfoRequestsForDocument } = await import('@/lib/api/info-requests-data');
    await fulfilInfoRequestsForDocument(orgId, caseId, documentId, documentType);
  },
  writeAuditLog: logAuditEvent,
};

function logUploadTelemetry(entry: {
  event: 'upload_url' | 'upload_confirm' | 'upload_multipart';
  channel: 'broker' | 'portal';
  orgId: string;
  caseId?: string;
  sizeBytes?: number;
  mimeType?: string;
  durationMs: number;
  outcome: 'ok' | 'error';
  errorCode?: string;
}) {
  // Structured non-PII log only — never log filenames or document contents.
  console.info('[DocumentUpload]', JSON.stringify(entry));
}

/** Validate MIME type and byte size against the shared PRD-19 constants. */
export function validateDocumentUploadMeta(input: {
  mimeType?: string | null;
  sizeBytes?: number | null;
}): { ok: true } | UploadServiceError {
  const mime = (input.mimeType ?? '').trim();
  if (!mime || !(ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(mime)) {
    return {
      ok: false,
      status: 422,
      code: 'UNSUPPORTED_TYPE',
      message: `File type '${mime || 'unknown'}' is not allowed. Accepted: PDF, Word, Excel, images, plain text.`,
      fields: { file: ['Unsupported file type'] },
    };
  }

  const size = input.sizeBytes ?? 0;
  if (!Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'File cannot be empty.',
      fields: { file: ['File size must be greater than 0'] },
    };
  }

  if (size > MAX_DOCUMENT_FILE_SIZE_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'FILE_TOO_LARGE',
      message: `File exceeds the maximum allowed size of ${MAX_DOCUMENT_FILE_SIZE_MB} MB.`,
      fields: { file: [`Maximum file size is ${MAX_DOCUMENT_FILE_SIZE_MB} MB`] },
    };
  }

  return { ok: true };
}

/** Strip traversal sequences (POSIX & Windows) and build an org-namespaced R2 key. */
export function buildDocumentStorageKey(params: {
  orgId: string;
  scopeKind: 'cases' | 'clients' | 'portal-cases';
  scopeId: string;
  filename: string;
  timestamp?: number;
}): string {
  const base = path.posix.basename(params.filename.replace(/\\/g, '/'));
  const safeName = base.replace(/[^a-zA-Z0-9._-]/g, '_') || 'document';
  const ts = params.timestamp ?? Date.now();
  return `documents/${params.orgId}/${params.scopeKind}/${params.scopeId}/${ts}_${safeName}`;
}

/** Verify a client-supplied storageKey stays strictly within the org/scope boundary. */
export function isOwnedStorageKey(storageKey: string, expectedPrefix: string): boolean {
  if (!storageKey || storageKey.includes('..') || storageKey.includes('\\')) {
    return false;
  }
  return storageKey.startsWith(expectedPrefix) && storageKey.length > expectedPrefix.length;
}

function mapStorageError(error: unknown, fallbackMessage: string): UploadServiceError {
  if (error instanceof R2StorageError) {
    return {
      ok: false,
      status: 503,
      code: 'STORAGE_UNAVAILABLE',
      message: error.message,
    };
  }
  return {
    ok: false,
    status: 503,
    code: 'STORAGE_UNAVAILABLE',
    message: fallbackMessage,
  };
}

async function verifyTargetOwnership(
  orgId: string,
  caseId: string | undefined,
  clientId: string | undefined,
  deps: DocumentUploadDeps,
): Promise<{ ok: true } | UploadServiceError> {
  if (!caseId && !clientId) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Either caseId or clientId is required',
      fields: { caseId: ['Provide caseId or clientId'] },
    };
  }
  if (caseId) {
    const caseRecord = await deps.findCase(orgId, caseId);
    if (!caseRecord) {
      return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Case not found' };
    }
  }
  if (clientId) {
    const clientRecord = await deps.findClient(orgId, clientId);
    if (!clientRecord) {
      return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Client not found' };
    }
  }
  return { ok: true };
}

export async function issueDocumentUploadUrl(
  params: {
    orgId: string;
    channel: 'broker' | 'portal';
    caseId?: string;
    clientId?: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  },
  deps: DocumentUploadDeps = defaultDeps,
): Promise<UploadUrlResult | UploadServiceError> {
  const start = Date.now();
  const finishErr = (err: UploadServiceError): UploadServiceError => {
    logUploadTelemetry({
      event: 'upload_url',
      channel: params.channel,
      orgId: params.orgId,
      caseId: params.caseId,
      sizeBytes: params.sizeBytes,
      mimeType: params.mimeType,
      durationMs: Date.now() - start,
      outcome: 'error',
      errorCode: err.code,
    });
    return err;
  };

  const metaCheck = validateDocumentUploadMeta({
    mimeType: params.mimeType,
    sizeBytes: params.sizeBytes,
  });
  if (!metaCheck.ok) return finishErr(metaCheck);

  const ownership = await verifyTargetOwnership(params.orgId, params.caseId, params.clientId, deps);
  if (!ownership.ok) return finishErr(ownership);

  const scopeKind =
    params.channel === 'portal' ? 'portal-cases' : params.caseId ? 'cases' : 'clients';
  const scopeId = (params.caseId ?? params.clientId)!;
  const storageKey = buildDocumentStorageKey({
    orgId: params.orgId,
    scopeKind,
    scopeId,
    filename: params.filename,
  });

  const expiresInSeconds = 900;
  try {
    const uploadUrl = await deps.createPresignedUrl(storageKey, params.mimeType, expiresInSeconds);
    logUploadTelemetry({
      event: 'upload_url',
      channel: params.channel,
      orgId: params.orgId,
      caseId: params.caseId,
      sizeBytes: params.sizeBytes,
      mimeType: params.mimeType,
      durationMs: Date.now() - start,
      outcome: 'ok',
    });
    return {
      ok: true,
      uploadUrl,
      storageKey,
      maxFileSizeBytes: MAX_DOCUMENT_FILE_SIZE_BYTES,
      expiresInSeconds,
    };
  } catch (error) {
    return finishErr(mapStorageError(error, 'Failed to issue presigned upload URL.'));
  }
}

/** Convert a typed UploadServiceError into a consistent JSON NextResponse. */
export function uploadErrorResponse(err: UploadServiceError): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.fields ? { fields: err.fields } : {}),
      },
    },
    { status: err.status },
  );
}

async function persistDocumentRecord(
  params: {
    event: 'upload_confirm' | 'upload_multipart';
    channel: 'broker' | 'portal';
    orgId: string;
    userId: string | null;
    caseId?: string;
    clientId?: string;
    name: string;
    documentType: DocumentType;
    storageUrl: string;
    mimeType: string;
    sizeBytes: number;
    startMs: number;
  },
  deps: DocumentUploadDeps,
): Promise<DocumentUploadResult> {
  const document = await deps.createDocument({
    orgId: params.orgId,
    caseId: params.caseId ?? null,
    clientId: params.clientId ?? null,
    name: params.name,
    documentType: params.documentType,
    storageUrl: params.storageUrl,
    mimeType: params.mimeType || null,
    sizeBytes: params.sizeBytes || null,
    uploadedBy: params.userId,
  });

  if (params.caseId && params.channel === 'broker' && typeof document.id === 'string') {
    void deps.fulfilInfoRequests(params.orgId, params.caseId, document.id, params.documentType);
  }

  await deps.writeAuditLog({
    orgId: params.orgId,
    userId: params.userId ?? undefined,
    entityType: 'Document',
    entityId: params.caseId ?? params.clientId ?? String(document.id),
    action: 'DOCUMENT_UPLOADED',
    diff: {
      after: {
        documentId: document.id,
        name: params.name,
        documentType: params.documentType,
        mimeType: params.mimeType,
        sizeBytes: params.sizeBytes,
      },
    },
  });

  logUploadTelemetry({
    event: params.event,
    channel: params.channel,
    orgId: params.orgId,
    caseId: params.caseId,
    sizeBytes: params.sizeBytes,
    mimeType: params.mimeType,
    durationMs: Date.now() - params.startMs,
    outcome: 'ok',
  });

  return { ok: true, document };
}

export async function confirmPresignedDocumentUpload(
  params: {
    orgId: string;
    userId: string | null;
    channel: 'broker' | 'portal';
    storageKey: string;
    name: string;
    documentType: DocumentType;
    mimeType?: string;
    sizeBytes?: number;
    caseId?: string;
    clientId?: string;
  },
  deps: DocumentUploadDeps = defaultDeps,
): Promise<DocumentUploadResult | UploadServiceError> {
  const start = Date.now();
  const finishErr = (err: UploadServiceError): UploadServiceError => {
    logUploadTelemetry({
      event: 'upload_confirm',
      channel: params.channel,
      orgId: params.orgId,
      caseId: params.caseId,
      sizeBytes: params.sizeBytes,
      mimeType: params.mimeType,
      durationMs: Date.now() - start,
      outcome: 'error',
      errorCode: err.code,
    });
    return err;
  };

  const ownership = await verifyTargetOwnership(params.orgId, params.caseId, params.clientId, deps);
  if (!ownership.ok) return finishErr(ownership);

  const expectedPrefix =
    params.channel === 'portal'
      ? `documents/${params.orgId}/portal-cases/${params.caseId}/`
      : params.caseId
        ? `documents/${params.orgId}/cases/${params.caseId}/`
        : `documents/${params.orgId}/clients/${params.clientId}/`;

  if (!isOwnedStorageKey(params.storageKey, expectedPrefix)) {
    return finishErr({
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid storageKey for this organisation or record.',
      fields: { storageKey: ['Invalid storageKey'] },
    });
  }

  let head: Awaited<ReturnType<typeof headR2Object>>;
  try {
    head = await deps.headObject(params.storageKey);
  } catch (error) {
    return finishErr(mapStorageError(error, 'Failed to verify uploaded object in storage.'));
  }

  if (!head.exists) {
    return finishErr({
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Uploaded file was not found in storage. Please retry.',
      fields: { storageKey: ['Uploaded file not found in storage'] },
    });
  }

  const verifiedSize = head.contentLength ?? params.sizeBytes ?? 0;
  const verifiedMime = params.mimeType || head.contentType || '';
  const metaCheck = validateDocumentUploadMeta({
    mimeType: verifiedMime,
    sizeBytes: verifiedSize,
  });
  if (!metaCheck.ok) return finishErr(metaCheck);

  if (
    params.sizeBytes !== undefined &&
    head.contentLength !== undefined &&
    head.contentLength !== params.sizeBytes
  ) {
    return finishErr({
      ok: false,
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Uploaded file size does not match declared size.',
      fields: { sizeBytes: ['Uploaded file size mismatch'] },
    });
  }

  let storageUrl: string;
  try {
    storageUrl = await deps.resolveStorageUrl(params.storageKey);
  } catch (error) {
    return finishErr(mapStorageError(error, 'Failed to resolve document storage URL.'));
  }

  return await persistDocumentRecord(
    {
      event: 'upload_confirm',
      channel: params.channel,
      orgId: params.orgId,
      userId: params.userId,
      caseId: params.caseId,
      clientId: params.clientId,
      name: params.name,
      documentType: params.documentType,
      storageUrl,
      mimeType: verifiedMime,
      sizeBytes: verifiedSize,
      startMs: start,
    },
    deps,
  );
}

export async function uploadMultipartDocument(
  params: {
    orgId: string;
    userId: string | null;
    channel: 'broker' | 'portal';
    file: File;
    name: string;
    documentType: DocumentType;
    caseId?: string;
    clientId?: string;
  },
  deps: DocumentUploadDeps = defaultDeps,
): Promise<DocumentUploadResult | UploadServiceError> {
  const start = Date.now();
  const finishErr = (err: UploadServiceError): UploadServiceError => {
    logUploadTelemetry({
      event: 'upload_multipart',
      channel: params.channel,
      orgId: params.orgId,
      caseId: params.caseId,
      sizeBytes: params.file.size,
      mimeType: params.file.type,
      durationMs: Date.now() - start,
      outcome: 'error',
      errorCode: err.code,
    });
    return err;
  };

  const metaCheck = validateDocumentUploadMeta({
    mimeType: params.file.type,
    sizeBytes: params.file.size,
  });
  if (!metaCheck.ok) return finishErr(metaCheck);

  const ownership = await verifyTargetOwnership(params.orgId, params.caseId, params.clientId, deps);
  if (!ownership.ok) return finishErr(ownership);

  const scopeKind =
    params.channel === 'portal' ? 'portal-cases' : params.caseId ? 'cases' : 'clients';
  const scopeId = (params.caseId ?? params.clientId)!;
  const r2Key = buildDocumentStorageKey({
    orgId: params.orgId,
    scopeKind,
    scopeId,
    filename: params.name,
  });

  let storageUrl: string;
  try {
    const arrayBuffer = await params.file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    storageUrl = await deps.uploadBuffer(buffer, r2Key, params.file.type);
  } catch (error) {
    return finishErr(mapStorageError(error, 'Failed to upload document to storage.'));
  }

  return await persistDocumentRecord(
    {
      event: 'upload_multipart',
      channel: params.channel,
      orgId: params.orgId,
      userId: params.userId,
      caseId: params.caseId,
      clientId: params.clientId,
      name: params.name,
      documentType: params.documentType,
      storageUrl,
      mimeType: params.file.type,
      sizeBytes: params.file.size,
      startMs: start,
    },
    deps,
  );
}
