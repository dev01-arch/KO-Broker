import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { z } from 'zod';
import { inviteClientToPortal, mapPortalInviteError } from '@/lib/api/portal-data';

const InviteSchema = z.object({
  caseId: z.string().min(1, 'Case ID is required'),
});

/**
 * POST /api/portal/invite
 * Backend createHandler shape; delivery via inviteClientToPortal (email status + plan gate).
 */
export const POST = createHandler({
  method: 'POST',
  requiredFeature: 'client_portal',
  schema: InviteSchema,
  handler: async (_req: NextRequest, { body, user, orgId }) => {
    // === FRONTEND ADDITION: inviteClientToPortal (compatible email API + notifications meta) ===
    const result = await inviteClientToPortal(orgId!, body.caseId, user!.id);
    if ('error' in result && result.error) {
      const mapped = mapPortalInviteError(result);
      return NextResponse.json(mapped.body, { status: mapped.status });
    }

    return NextResponse.json(
      {
        success: true,
        message: 'Onboarding invitation sent successfully.',
        data: result,
      },
      { status: 201 }
    );
    // === END FRONTEND ADDITION ===
  },
});
