/**
 * POST /api/cases/:id/illustrations
 * Builds the ESIS, research pack, or platform DIP assessment from the case and files the PDF.
 * Sending is a separate action.
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/api/require-api-auth';
import { apiError, apiFromZodError, apiSuccess } from '@/lib/api/responses';
import { generateCasePlatformDip } from '@/lib/documents/generate-dip';
import { generateCaseIllustration, type IllustrationKind } from '@/lib/documents/generate-illustration';

const IllustrationRequestSchema = z.object({
  kind: z.enum(['esis', 'research', 'dip']),
  assumedRatePct: z.number().min(0).max(50).optional(),
  validityDays: z.number().int().min(1).max(180).optional(),
  incomeMultiple: z.number().min(1).max(10).optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, context: RouteContext) {
  try {
    const authResult = await requireApiAuth();
    if ('response' in authResult) return authResult.response;
    const { orgId, user } = authResult;
    const { id } = await context.params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return apiError('VALIDATION_ERROR', 'Request body must be JSON', 422);
    }

    const parsed = IllustrationRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiFromZodError(parsed.error);
    }

    const { kind, assumedRatePct, validityDays, incomeMultiple } = parsed.data;

    if (kind === 'dip') {
      const dip = await generateCasePlatformDip({
        orgId,
        caseId: id,
        userId: user?.id,
        deliver: false,
        assumedRatePct,
        validityDays,
        incomeMultiple,
      });
      if (!dip.ok) {
        const status = dip.code === 'NOT_FOUND' ? 404 : 422;
        return apiError(
          dip.code,
          dip.message,
          status,
          dip.missingFields ? { details: dip.missingFields } : undefined,
        );
      }
      return apiSuccess({
        kind: 'dip',
        documentName: dip.documentName,
        storageUrl: dip.storageUrl,
        sent: false,
        snapshot: dip.snapshot,
      });
    }

    const result = await generateCaseIllustration({
      orgId,
      caseId: id,
      kind: kind as IllustrationKind,
      userId: user?.id,
      deliver: false,
    });
    if (!result.ok) {
      const status = result.code === 'NOT_FOUND' ? 404 : 422;
      return apiError(result.code, result.message, status);
    }
    return apiSuccess({ kind, documentName: result.documentName, sent: false });
  } catch (error) {
    console.error('[POST /api/cases/:id/illustrations]', error);
    return apiError('INTERNAL_ERROR', 'An unexpected error occurred', 500);
  }
}
