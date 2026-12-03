/**
 * POST /api/portal/documents — PRD-19 BR-1..BR-5
 *
 * Supports JSON confirmation of presigned direct-to-R2 uploads (up to 25 MB)
 * and legacy small-file multipart/form-data uploads.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { requirePortalAuth } from '@/lib/auth/portalAuth';
import { ConfirmDocumentUploadSchema, DocumentTypeSchema } from '@ko/types';
import {
  confirmPresignedDocumentUpload,
  uploadErrorResponse,
  uploadMultipartDocument,
} from '@/lib/api/documents-upload';

export const maxDuration = 60;

export const POST = createHandler({
  method: 'POST',
  requireAuth: false,
  authErrorCode: 'UNAUTHENTICATED',
  handler: async (req: NextRequest) => {
    const client = await requirePortalAuth();
    const activeCase = client.cases[0];

    if (!activeCase) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'No active case found' } },
        { status: 404 },
      );
    }

    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

    if (contentType.includes('application/json')) {
      let raw: unknown;
      try {
        raw = await req.json();
      } catch {
        return NextResponse.json(
          { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON' } },
          { status: 422 },
        );
      }

      const parsed = ConfirmDocumentUploadSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Request validation failed',
              fields: parsed.error.flatten().fieldErrors,
            },
          },
          { status: 422 },
        );
      }

      const result = await confirmPresignedDocumentUpload({
        orgId: client.orgId,
        userId: null,
        channel: 'portal',
        storageKey: parsed.data.storageKey,
        name: parsed.data.name,
        documentType: parsed.data.documentType,
        mimeType: parsed.data.mimeType,
        sizeBytes: parsed.data.sizeBytes,
        caseId: activeCase.id,
        clientId: client.id,
      });

      if (!result.ok) {
        return uploadErrorResponse(result);
      }

      return NextResponse.json({ success: true, data: result.document }, { status: 201 });
    }

    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request must be application/json or multipart/form-data',
          },
        },
        { status: 422 },
      );
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request must be multipart/form-data' } },
        { status: 422 },
      );
    }

    const file = formData.get('file') as File | null;
    const name = (formData.get('name') as string | null)?.trim();
    const documentType = formData.get('documentType') as string | null;

    if (!name) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Document name is required' } },
        { status: 422 },
      );
    }

    const parsedType = DocumentTypeSchema.safeParse(documentType ?? 'OTHER');
    if (!parsedType.success) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid documentType' } },
        { status: 422 },
      );
    }

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'A file must be attached to the upload' } },
        { status: 422 },
      );
    }

    const result = await uploadMultipartDocument({
      orgId: client.orgId,
      userId: null,
      channel: 'portal',
      file,
      name,
      documentType: parsedType.data,
      caseId: activeCase.id,
      clientId: client.id,
    });

    if (!result.ok) {
      return uploadErrorResponse(result);
    }

    return NextResponse.json({ success: true, data: result.document }, { status: 201 });
  },
});
