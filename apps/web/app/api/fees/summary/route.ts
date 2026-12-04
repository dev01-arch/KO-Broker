import { NextRequest } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiError, apiFromZodError, apiSuccess } from '@/lib/api/responses';
import { FeesSummaryQuerySchema } from '@ko/types';
import { getFeesSummary } from '@/lib/api/fees-data';

export const GET = createHandler({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (req: NextRequest, { user, orgId }) => {
    const { searchParams } = new URL(req.url);
    const parsed = FeesSummaryQuerySchema.safeParse({
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      adviser: searchParams.get('adviser') || undefined,
      stage: searchParams.get('stage') || undefined,
    });
    if (!parsed.success) {
      return apiFromZodError(parsed.error);
    }

    const currentUser = await getCurrentUser();
    const result = await getFeesSummary(orgId!, parsed.data, {
      userId: currentUser?.id ?? user?.id,
      role: currentUser?.role ?? user?.role,
      canViewAllClients: currentUser?.canViewAllClients,
      canViewAccountDetails: currentUser?.canViewAccountDetails,
    });

    if ('error' in result) {
      return apiError('FORBIDDEN', result.message, 403);
    }

    return apiSuccess(result.summary);
  },
});
