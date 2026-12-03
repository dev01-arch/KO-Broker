/**
 * POST /api/portal/documents/upload-url — PRD-19 BR-1
 *
 * Issues a short-lived presigned PUT URL for client portal direct-to-R2 uploads.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { requirePortalAuth } from '@/lib/auth/portalAuth';
import { RequestDocumentUploadUrlSchema } from '@ko/types';
import { issueDocumentUploadUrl, uploadErrorResponse } from '@/lib/api/documents-upload';

export const POST = createHandler({
  method: 'POST',
  requireAuth: false,
  authErrorCode: 'UNAUTHENTICATED',
  schema: RequestDocumentUploadUrlSchema,
  handler: async (_req: NextRequest, { body }) => {
    const client = await requirePortalAuth();
    const activeCase = client.cases[0];

    if (!activeCase) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'No active case found' } },
        { status: 404 },
      );
    }

    const result = await issueDocumentUploadUrl({
      orgId: client.orgId,
      channel: 'portal',
      caseId: activeCase.id,
      clientId: client.id,
      filename: body.filename,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
    });

    if (!result.ok) {
      return uploadErrorResponse(result);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          uploadUrl: result.uploadUrl,
          storageKey: result.storageKey,
          maxFileSizeBytes: result.maxFileSizeBytes,
          expiresInSeconds: result.expiresInSeconds,
        },
      },
      { status: 200 },
    );
  },
});
