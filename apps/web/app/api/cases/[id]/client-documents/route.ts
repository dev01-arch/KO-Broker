/**
 * POST /api/cases/:id/client-documents
 * Emails one firm template to the client and files it on the case, or
 * generates/sends a deterministic Platform Decision in Principle (PRD-23).
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/api/require-api-auth';
import { apiError, apiFromZodError, apiSuccess } from '@/lib/api/responses';
import { isClientTemplateId } from '@/lib/documents/client-templates';
import { generateCasePlatformDip } from '@/lib/documents/generate-dip';
import { sendCaseClientDocument } from '@/lib/documents/send-client-document';

const PlatformDipRequestSchema = z.object({
  kind: z.enum(['DIP', 'dip']).optional(),
  template: z.string().optional(),
  action: z.enum(['generate', 'send']).optional(),
  deliver: z.boolean().optional(),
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

    const parsed = PlatformDipRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiFromZodError(parsed.error);
    }

    const { kind, template, action, deliver, assumedRatePct, validityDays, incomeMultiple } =
      parsed.data;

    // PRD-23 BR-1..BR-6: Explicit kind='DIP' or template='dip' invokes deterministic DIP generator.
    const isDipRequest =
      kind?.toUpperCase() === 'DIP' || template?.trim().toLowerCase() === 'dip';
    if (isDipRequest) {
      const shouldDeliver = deliver ?? action !== 'generate';
      const dip = await generateCasePlatformDip({
        orgId,
        caseId: id,
        userId: user?.id,
        deliver: shouldDeliver,
        assumedRatePct,
        validityDays,
        incomeMultiple,
      });

      if (!dip.ok) {
        const status =
          dip.code === 'NOT_FOUND' ? 404 : dip.code === 'DELIVERY_FAILED' ? 502 : 422;
        return apiError(
          dip.code,
          dip.message,
          status,
          dip.missingFields ? { details: dip.missingFields } : undefined,
        );
      }

      return apiSuccess({
        kind: 'DIP',
        template: 'dip',
        documentName: dip.documentName,
        storageUrl: dip.storageUrl,
        sent: dip.sent,
        snapshot: dip.snapshot,
      });
    }

    const templateId = template ? String(template) : '';
    if (!isClientTemplateId(templateId)) {
      return apiError('VALIDATION_ERROR', 'Unknown client document', 422);
    }

    const result = await sendCaseClientDocument({
      orgId,
      caseId: id,
      template: templateId,
      userId: user?.id,
      origin: req.nextUrl.origin,
    });

    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND' ? 404 : result.code === 'DELIVERY_FAILED' ? 502 : 422;
      return apiError(result.code, result.message, status);
    }

    return apiSuccess({ template: result.template, documentName: result.documentName, sent: true });
  } catch (error) {
    console.error('[POST /api/cases/:id/client-documents]', error);
    return apiError('INTERNAL_ERROR', 'An unexpected error occurred', 500);
  }
}
