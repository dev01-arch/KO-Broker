/**
 * PRD-19 document upload reliability, presigned URL, confirmation, auth, and orphan cleanup tests.
 * Run: pnpm --filter @ko/db exec tsx --tsconfig ../../apps/web/tsconfig.json --test ../../apps/web/lib/api/prd19-documents-upload.test.ts
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  ConfirmDocumentUploadSchema,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  MAX_DOCUMENT_FILE_SIZE_MB,
  MAX_FILE_SIZE_BYTES,
  RequestDocumentUploadUrlSchema,
} from '@ko/types';
import {
  buildDocumentStorageKey,
  confirmPresignedDocumentUpload,
  isOwnedStorageKey,
  issueDocumentUploadUrl,
  uploadMultipartDocument,
  validateDocumentUploadMeta,
  type DocumentUploadDeps,
} from './documents-upload.ts';
import { createHandler } from './handler.ts';
import { AuthError } from '../auth/index.ts';
import {
  cleanupOrphanedR2Uploads,
  R2StorageError,
  type CleanupOrphanUploadsDeps,
} from '../storage/r2.ts';

function createBaseDeps(overrides: Partial<DocumentUploadDeps> = {}): {
  deps: DocumentUploadDeps;
  createdDocs: Array<Record<string, unknown>>;
  audits: Array<Record<string, unknown>>;
  fulfilled: Array<{ orgId: string; caseId: string; documentId: string; documentType: string }>;
  uploadedObjects: Array<{ key: string; size: number; mimeType: string }>;
} {
  const createdDocs: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const fulfilled: Array<{ orgId: string; caseId: string; documentId: string; documentType: string }> = [];
  const uploadedObjects: Array<{ key: string; size: number; mimeType: string }> = [];

  const deps: DocumentUploadDeps = {
    findCase: async (orgId, caseId) => (orgId === 'org-1' && caseId === 'case-1' ? { id: 'case-1' } : null),
    findClient: async (orgId, clientId) =>
      orgId === 'org-1' && clientId === 'client-1' ? { id: 'client-1' } : null,
    createPresignedUrl: async (key, mimeType) =>
      `https://r2.example.test/presigned?key=${encodeURIComponent(key)}&ct=${encodeURIComponent(mimeType)}`,
    headObject: async () => ({
      exists: true,
      contentLength: 1024,
      contentType: 'application/pdf',
    }),
    resolveStorageUrl: async (key) => `https://storage.example.test/${key}`,
    uploadBuffer: async (buffer, key, mimeType = 'application/pdf') => {
      uploadedObjects.push({
        key,
        size: buffer.byteLength,
        mimeType,
      });
      return `https://storage.example.test/${key}`;
    },
    createDocument: async (input) => {
      const record = {
        id: 'doc-1',
        createdAt: new Date('2026-12-03T12:00:00.000Z'),
        ...input,
      };
      createdDocs.push(record);
      return record;
    },
    writeAuditLog: async (event) => {
      audits.push(event as unknown as Record<string, unknown>);
    },
    fulfilInfoRequests: async (orgId, caseId, documentId, documentType) => {
      fulfilled.push({ orgId, caseId, documentId, documentType });
    },
    ...overrides,
  };

  return { deps, createdDocs, audits, fulfilled, uploadedObjects };
}

describe('PRD-19 limits, schemas & metadata validation', () => {
  it('enforces the 25 MB document ceiling and retains all 9 existing MIME types', () => {
    assert.equal(MAX_DOCUMENT_FILE_SIZE_MB, 25);
    assert.equal(MAX_DOCUMENT_FILE_SIZE_BYTES, 25 * 1024 * 1024);
    assert.equal(MAX_FILE_SIZE_BYTES, 25 * 1024 * 1024);
    assert.equal(ALLOWED_DOCUMENT_MIME_TYPES.length, 9);

    const exactBoundary = validateDocumentUploadMeta({
      mimeType: 'application/pdf',
      sizeBytes: MAX_DOCUMENT_FILE_SIZE_BYTES,
    });
    assert.equal(exactBoundary.ok, true);

    const overLimit = validateDocumentUploadMeta({
      mimeType: 'application/pdf',
      sizeBytes: MAX_DOCUMENT_FILE_SIZE_BYTES + 1,
    });
    assert.equal(overLimit.ok, false);
    if (!overLimit.ok) {
      assert.equal(overLimit.status, 413);
      assert.equal(overLimit.code, 'FILE_TOO_LARGE');
    }

    const zeroBytes = validateDocumentUploadMeta({
      mimeType: 'application/pdf',
      sizeBytes: 0,
    });
    assert.equal(zeroBytes.ok, false);
    if (!zeroBytes.ok) {
      assert.equal(zeroBytes.status, 422);
    }

    const badMime = validateDocumentUploadMeta({
      mimeType: 'application/x-msdownload',
      sizeBytes: 512,
    });
    assert.equal(badMime.ok, false);
    if (!badMime.ok) {
      assert.equal(badMime.status, 422);
      assert.equal(badMime.code, 'UNSUPPORTED_TYPE');
    }
  });

  it('validates RequestDocumentUploadUrlSchema and ConfirmDocumentUploadSchema', () => {
    const validReq = RequestDocumentUploadUrlSchema.safeParse({
      filename: 'ESIS.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      caseId: 'case-1',
    });
    assert.equal(validReq.success, true);

    const missingNameConfirm = ConfirmDocumentUploadSchema.safeParse({
      storageKey: 'documents/org-1/cases/case-1/1700_file.pdf',
      name: '   ',
      documentType: 'COMPLIANCE',
      caseId: 'case-1',
    });
    assert.equal(missingNameConfirm.success, false);
  });
});

describe('PRD-19 storage keys & path traversal prevention', () => {
  it('strips POSIX and Windows directory traversal segments from filenames', () => {
    const posixKey = buildDocumentStorageKey({
      orgId: 'org-1',
      scopeKind: 'cases',
      scopeId: 'case-1',
      filename: '../../../etc/passwd',
      timestamp: 1700000000000,
    });
    assert.equal(posixKey, 'documents/org-1/cases/case-1/1700000000000_passwd');

    const winKey = buildDocumentStorageKey({
      orgId: 'org-1',
      scopeKind: 'portal-cases',
      scopeId: 'case-1',
      filename: '..\\..\\Windows\\System32\\id scan.pdf',
      timestamp: 1700000000000,
    });
    assert.equal(winKey, 'documents/org-1/portal-cases/case-1/1700000000000_id_scan.pdf');
  });

  it('enforces org/scope prefix ownership and rejects traversal in storageKey', () => {
    assert.equal(
      isOwnedStorageKey(
        'documents/org-1/cases/case-1/1700_file.pdf',
        'documents/org-1/cases/case-1/',
      ),
      true,
    );
    assert.equal(
      isOwnedStorageKey(
        'documents/org-2/cases/case-1/1700_file.pdf',
        'documents/org-1/cases/case-1/',
      ),
      false,
    );
    assert.equal(
      isOwnedStorageKey(
        'documents/org-1/cases/case-1/../case-2/1700_file.pdf',
        'documents/org-1/cases/case-1/',
      ),
      false,
    );
    assert.equal(
      isOwnedStorageKey(
        'documents/org-1/portal-cases/case-1/1700_file.pdf',
        'documents/org-1/cases/case-1/',
      ),
      false,
    );
  });
});

describe('PRD-19 presigned URL issuance', () => {
  it('issues org/case and portal-scoped presigned URLs', async () => {
    const { deps } = createBaseDeps();
    const brokerRes = await issueDocumentUploadUrl(
      {
        orgId: 'org-1',
        channel: 'broker',
        caseId: 'case-1',
        filename: 'payslip.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      },
      deps,
    );
    assert.equal(brokerRes.ok, true);
    if (brokerRes.ok) {
      assert.match(brokerRes.storageKey, /^documents\/org-1\/cases\/case-1\/\d+_payslip\.pdf$/);
      assert.equal(brokerRes.expiresInSeconds, 900);
    }

    const portalRes = await issueDocumentUploadUrl(
      {
        orgId: 'org-1',
        channel: 'portal',
        caseId: 'case-1',
        clientId: 'client-1',
        filename: 'passport.png',
        mimeType: 'image/png',
        sizeBytes: 4096,
      },
      deps,
    );
    assert.equal(portalRes.ok, true);
    if (portalRes.ok) {
      assert.match(
        portalRes.storageKey,
        /^documents\/org-1\/portal-cases\/case-1\/\d+_passport\.png$/,
      );
    }
  });

  it('returns 404 NOT_FOUND for cross-org targets and 503 STORAGE_UNAVAILABLE on R2 failure', async () => {
    const { deps: wrongOrgDeps } = createBaseDeps();
    const wrongOrgRes = await issueDocumentUploadUrl(
      {
        orgId: 'org-other',
        channel: 'broker',
        caseId: 'case-1',
        filename: 'payslip.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      },
      wrongOrgDeps,
    );
    assert.equal(wrongOrgRes.ok, false);
    if (!wrongOrgRes.ok) {
      assert.equal(wrongOrgRes.status, 404);
      assert.equal(wrongOrgRes.code, 'NOT_FOUND');
    }

    const { deps: r2DownDeps } = createBaseDeps({
      createPresignedUrl: async () => {
        throw new R2StorageError('R2 env vars missing');
      },
    });
    const r2DownRes = await issueDocumentUploadUrl(
      {
        orgId: 'org-1',
        channel: 'broker',
        caseId: 'case-1',
        filename: 'payslip.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      },
      r2DownDeps,
    );
    assert.equal(r2DownRes.ok, false);
    if (!r2DownRes.ok) {
      assert.equal(r2DownRes.status, 503);
      assert.equal(r2DownRes.code, 'STORAGE_UNAVAILABLE');
    }
  });
});

describe('PRD-19 presigned confirm & multipart fallback', () => {
  it('confirms a presigned upload, audits DOCUMENT_UPLOADED, and fulfils broker info requests', async () => {
    const { deps, createdDocs, audits, fulfilled } = createBaseDeps();

    const result = await confirmPresignedDocumentUpload(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        storageKey: 'documents/org-1/cases/case-1/1700000000000_id_card.pdf',
        name: 'Passport ID',
        documentType: 'ID',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        caseId: 'case-1',
      },
      deps,
    );

    assert.equal(result.ok, true);
    assert.equal(createdDocs.length, 1);
    assert.equal(createdDocs[0]?.documentType, 'ID');
    assert.equal(createdDocs[0]?.sizeBytes, 1024);
    assert.equal(audits.length, 1);
    assert.equal(audits[0]?.action, 'DOCUMENT_UPLOADED');
    assert.equal(fulfilled.length, 1);
    assert.equal(fulfilled[0]?.documentType, 'ID');
  });

  it('rejects confirm when HEAD reports missing object, size mismatch, >25MB, or cross-org key', async () => {
    const { deps: missingDeps } = createBaseDeps({
      headObject: async () => ({ exists: false }),
    });
    const missingRes = await confirmPresignedDocumentUpload(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        storageKey: 'documents/org-1/cases/case-1/1700_file.pdf',
        name: 'Missing.pdf',
        documentType: 'OTHER',
        caseId: 'case-1',
      },
      missingDeps,
    );
    assert.equal(missingRes.ok, false);
    if (!missingRes.ok) {
      assert.equal(missingRes.status, 422);
    }

    const { deps: mismatchDeps } = createBaseDeps({
      headObject: async () => ({
        exists: true,
        contentLength: 2048,
        contentType: 'application/pdf',
      }),
    });
    const mismatchRes = await confirmPresignedDocumentUpload(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        storageKey: 'documents/org-1/cases/case-1/1700_file.pdf',
        name: 'Mismatch.pdf',
        documentType: 'OTHER',
        sizeBytes: 1024,
        caseId: 'case-1',
      },
      mismatchDeps,
    );
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) {
      assert.equal(mismatchRes.status, 422);
    }

    const { deps: hugeDeps } = createBaseDeps({
      headObject: async () => ({
        exists: true,
        contentLength: MAX_DOCUMENT_FILE_SIZE_BYTES + 10,
        contentType: 'application/pdf',
      }),
    });
    const hugeRes = await confirmPresignedDocumentUpload(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        storageKey: 'documents/org-1/cases/case-1/1700_file.pdf',
        name: 'TooBig.pdf',
        documentType: 'OTHER',
        caseId: 'case-1',
      },
      hugeDeps,
    );
    assert.equal(hugeRes.ok, false);
    if (!hugeRes.ok) {
      assert.equal(hugeRes.status, 413);
      assert.equal(hugeRes.code, 'FILE_TOO_LARGE');
    }

    const { deps: crossOrgDeps } = createBaseDeps();
    const crossOrgRes = await confirmPresignedDocumentUpload(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        storageKey: 'documents/org-999/cases/case-1/1700_file.pdf',
        name: 'Stolen.pdf',
        documentType: 'OTHER',
        caseId: 'case-1',
      },
      crossOrgDeps,
    );
    assert.equal(crossOrgRes.ok, false);
    if (!crossOrgRes.ok) {
      assert.equal(crossOrgRes.status, 422);
    }
  });

  it('returns 503 STORAGE_UNAVAILABLE when multipart R2 upload fails', async () => {
    const { deps } = createBaseDeps({
      uploadBuffer: async () => {
        throw new R2StorageError('R2 network outage');
      },
    });
    const fakeFile = new File([Buffer.from('hello')], 'hello.pdf', {
      type: 'application/pdf',
    });

    const result = await uploadMultipartDocument(
      {
        orgId: 'org-1',
        userId: 'user-1',
        channel: 'broker',
        file: fakeFile,
        name: 'hello.pdf',
        documentType: 'OTHER',
        caseId: 'case-1',
      },
      deps,
    );

    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 503);
      assert.equal(result.code, 'STORAGE_UNAVAILABLE');
    }
  });
});

describe('PRD-19 orphan R2 cleanup & JSON error responses', () => {
  it('deletes unreferenced R2 objects older than 24h while keeping referenced and recent keys', async () => {
    const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0);
    const oldDate = new Date(nowMs - 26 * 60 * 60 * 1000);
    const recentDate = new Date(nowMs - 2 * 60 * 60 * 1000);
    const deletedKeys: string[] = [];

    const deps: CleanupOrphanUploadsDeps = {
      listObjects: async () => [
        { key: 'documents/org-1/cases/c1/orphan-old.pdf', lastModified: oldDate },
        { key: 'documents/org-1/cases/c1/referenced-old.pdf', lastModified: oldDate },
        { key: 'documents/org-1/cases/c1/unconfirmed-recent.pdf', lastModified: recentDate },
      ],
      findReferencedKeys: async () =>
        new Set(['documents/org-1/cases/c1/referenced-old.pdf']),
      deleteKeys: async (keys) => {
        deletedKeys.push(...keys);
      },
    };

    const summary = await cleanupOrphanedR2Uploads({ olderThanHours: 24, nowMs }, deps);
    assert.equal(summary.scanned, 3);
    assert.equal(summary.deleted, 1);
    assert.deepEqual(deletedKeys, ['documents/org-1/cases/c1/orphan-old.pdf']);
  });

  it('serialises unauthenticated errors and invalid JSON bodies as JSON (never HTML)', async () => {
    const guardedHandler = createHandler({
      method: 'POST',
      requireAuth: false,
      authErrorCode: 'UNAUTHENTICATED',
      schema: RequestDocumentUploadUrlSchema,
      handler: async () => {
        throw new AuthError('UNAUTHORIZED', 'Portal authentication required');
      },
    });

    const malformedReq = new NextRequest('http://localhost/api/portal/documents/upload-url', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    const malformedRes = await guardedHandler(malformedReq);
    assert.equal(malformedRes.status, 422);
    assert.match(malformedRes.headers.get('content-type') ?? '', /application\/json/);
    const malformedBody = await malformedRes.json();
    assert.equal(malformedBody.success, false);
    assert.equal(malformedBody.error.code, 'VALIDATION_ERROR');

    const validJsonUnauthReq = new NextRequest('http://localhost/api/portal/documents/upload-url', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        filename: 'id.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1234,
        caseId: 'case-1',
      }),
    });
    const handlerUnauthRes = await guardedHandler(validJsonUnauthReq);
    assert.equal(handlerUnauthRes.status, 401);
    assert.match(handlerUnauthRes.headers.get('content-type') ?? '', /application\/json/);
    const handlerUnauthBody = await handlerUnauthRes.json();
    assert.equal(handlerUnauthBody.error.code, 'UNAUTHENTICATED');
  });
});
