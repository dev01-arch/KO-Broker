/**
 * POST /api/portal/fact-find/extract — PRD-26 B26-5
 *
 * Client portal counterpart to /api/ai/extract-fact-find.
 * Accepts multipart/form-data or presigned R2 storageKey JSON, defaulting applicant
 * to CLIENT1 unless specified for joint portal cases.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { requirePortalAuth } from '@/lib/auth/portalAuth';
import { handleFactFindExtraction } from '@/lib/api/fact-find-extract';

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

    return handleFactFindExtraction({
      req,
      channel: 'portal',
      orgId: client.orgId,
      fixedCaseId: activeCase.id,
      defaultApplicant: 'CLIENT1',
    });
  },
});
