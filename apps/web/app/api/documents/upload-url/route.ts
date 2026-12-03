/**
 * POST /api/documents/upload-url — PRD-19 BR-1
 *
 * Issues a short-lived presigned PUT URL for direct browser-to-R2 uploads,
 * bypassing Vercel's 4.5 MB serverless request-body limit.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { RequestDocumentUploadUrlSchema } from '@ko/types';
import { issueDocumentUploadUrl, uploadErrorResponse } from '@/lib/api/documents-upload';

export const POST = createHandler({
  method: 'POST',
  authErrorCode: 'UNAUTHENTICATED',
  schema: RequestDocumentUploadUrlSchema,
  handler: async (_req: NextRequest, { body, orgId }) => {
    const result = await issueDocumentUploadUrl({
      orgId: orgId!,
      channel: 'broker',
      caseId: body.caseId,
      clientId: body.clientId,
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
