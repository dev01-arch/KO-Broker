/**
 * GET  /api/documents  — list documents for the org (filterable by caseId / clientId)
 * POST /api/documents  — confirm a presigned direct-to-R2 upload (JSON) or handle
 *                        legacy small-file multipart/form-data upload.
 *
 * Presigned upload flow (PRD-19 BR-1, supports up to 25 MB):
 *   1. POST /api/documents/upload-url -> { uploadUrl, storageKey }
 *   2. Browser PUTs file directly to R2
 *   3. POST /api/documents (JSON) with { storageKey, name, documentType, caseId?, clientId? }
 *   4. Server verifies object via R2 HEAD, creates Document row, fulfils info requests, audits.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { prisma } from '@/lib/db';
import { ConfirmDocumentUploadSchema, DocumentTypeSchema } from '@ko/types';
import {
  confirmPresignedDocumentUpload,
  uploadErrorResponse,
  uploadMultipartDocument,
} from '@/lib/api/documents-upload';

export const maxDuration = 60;

// ── GET /api/documents ────────────────────────────────────────────────────────

export const GET = createHandler({
  method: 'GET',
  authErrorCode: 'UNAUTHENTICATED',
  handler: async (req: NextRequest, { orgId }) => {
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const perPage = Math.min(100, Math.max(1, parseInt(searchParams.get('perPage') ?? '25', 10)));
    const caseId = searchParams.get('caseId') ?? undefined;
    const clientId = searchParams.get('clientId') ?? undefined;
    const documentType = searchParams.get('documentType') ?? undefined;

    const where = {
      orgId,
      ...(caseId ? { caseId } : {}),
      ...(clientId ? { clientId } : {}),
      ...(documentType ? { documentType: documentType as never } : {}),
    };

    const [documents, total] = await Promise.all([
      prisma.document.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { createdAt: 'desc' },
        include: {
          case: { select: { id: true, referenceNumber: true } },
          client: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      prisma.document.count({ where }),
    ]);

    return NextResponse.json(
      { success: true, data: documents, meta: { total, page, perPage } },
      { status: 200 },
    );
  },
});

// ── POST /api/documents (JSON presigned confirm OR multipart upload) ──────────

export const POST = createHandler({
  method: 'POST',
  authErrorCode: 'UNAUTHENTICATED',
  // NOTE: Dual-mode route (JSON confirm + multipart fallback); body validated below.
  handler: async (req: NextRequest, { user, orgId }) => {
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
        orgId: orgId!,
        userId: user?.id ?? null,
        channel: 'broker',
        ...parsed.data,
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
    const caseId = (formData.get('caseId') as string | null) ?? undefined;
    const clientId = (formData.get('clientId') as string | null) ?? undefined;

    if (!name) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Document name is required',
            fields: { name: ['Document name is required'] },
          },
        },
        { status: 422 },
      );
    }

    const parsedType = DocumentTypeSchema.safeParse(documentType ?? 'OTHER');
    if (!parsedType.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid documentType',
            fields: { documentType: [`Must be one of: ${DocumentTypeSchema.options.join(', ')}`] },
          },
        },
        { status: 422 },
      );
    }

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'A file must be attached to the upload',
            fields: { file: ['File is required'] },
          },
        },
        { status: 422 },
      );
    }

    const result = await uploadMultipartDocument({
      orgId: orgId!,
      userId: user?.id ?? null,
      channel: 'broker',
      file,
      name,
      documentType: parsedType.data,
      caseId,
      clientId,
    });

    if (!result.ok) {
      return uploadErrorResponse(result);
    }

    return NextResponse.json({ success: true, data: result.document }, { status: 201 });
  },
});
