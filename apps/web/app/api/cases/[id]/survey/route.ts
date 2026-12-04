import { NextRequest } from 'next/server';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { isRestrictedAdviser } from '@/lib/auth/adviser-scope';
import { apiNotFound, apiSuccess } from '@/lib/api/responses';
import { getCaseSurveyForOrg } from '@/lib/survey/survey-read';

/**
 * GET /api/cases/[id]/survey
 * Returns feedback survey status (`Not sent | Sent | Submitted | Expired`) and response
 * summary for a single case (PRD-28 B28-4, rollover-safe on existing JSON/Document storage).
 */
export const GET = createParamHandler<unknown, { id: string }>({
  method: 'GET',
  handler: async (_req: NextRequest, { orgId, params }) => {
    const currentUser = await getCurrentUser();
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await getCaseSurveyForOrg(orgId!, params.id, {
      restrictToAdviserUserId,
    });

    if ('error' in result) {
      return apiNotFound('Case not found');
    }

    return apiSuccess(result);
  },
});
