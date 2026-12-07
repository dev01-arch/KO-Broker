import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiFromZodError } from '@/lib/api/responses';
import { RateEndsQuerySchema } from '@ko/types';
import {
  buildRateEndActor,
  countClientRatesEnding90d,
  listRateEndsForOrg,
} from '@/lib/api/rate-ends-data';

export const GET = createHandler({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (req: NextRequest, { user, orgId }) => {
    const { searchParams } = new URL(req.url);
    const rawWindow = searchParams.get('window');
    const parsed = RateEndsQuerySchema.safeParse({
      window: rawWindow && rawWindow !== 'all' ? rawWindow : undefined,
      adviser: searchParams.get('adviser') || undefined,
      status: searchParams.get('status') || undefined,
      clientId: searchParams.get('clientId') || undefined,
      search: searchParams.get('search') || undefined,
      page: searchParams.get('page') || undefined,
      perPage: searchParams.get('perPage') || undefined,
    });
    if (!parsed.success) {
      return apiFromZodError(parsed.error);
    }

    const currentUser = (await getCurrentUser()) ?? user;
    const actor = buildRateEndActor(currentUser);
    const [result, clientRatesEnding90d] = await Promise.all([
      listRateEndsForOrg(orgId!, parsed.data, actor),
      countClientRatesEnding90d(orgId!, actor.restrictToAdviserUserId),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: result.items,
        meta: {
          total: result.total,
          page: result.page,
          perPage: result.perPage,
          clientRatesEnding90d,
        },
      },
      { status: 200 },
    );
  },
});
