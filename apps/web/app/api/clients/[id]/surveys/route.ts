import { NextRequest } from 'next/server';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { isRestrictedAdviser } from '@/lib/auth/adviser-scope';
import { apiNotFound, apiSuccess } from '@/lib/api/responses';
import { listClientSurveysForOrg } from '@/lib/survey/survey-read';

/**
 * GET /api/clients/[id]/surveys
 * Returns feedback survey history, status, scores, and summary counts across all cases
 * for a client account (PRD-28 B28-4, rollover-safe on existing JSON/Document storage).
 */
export const GET = createParamHandler<unknown, { id: string }>({
  method: 'GET',
  handler: async (_req: NextRequest, { orgId, params }) => {
    const currentUser = await getCurrentUser();
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await listClientSurveysForOrg(orgId!, params.id, {
      restrictToAdviserUserId,
    });

    if ('error' in result) {
      return apiNotFound('Client not found');
    }

    return apiSuccess(result);
  },
});
