import { NextRequest, NextResponse } from 'next/server';
import type { ZodType } from 'zod';
import { createHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiError, apiFromZodError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import {
  CreateExistingMortgageSchema,
  RateEndsQuerySchema,
  type CreateExistingMortgageInput,
} from '@ko/types';
import {
  buildRateEndActor,
  createExistingMortgageForOrg,
  listRateEndsForOrg,
} from '@/lib/api/rate-ends-data';

export const GET = createHandler({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (req: NextRequest, { user, orgId }) => {
    const { searchParams } = new URL(req.url);
    const parsed = RateEndsQuerySchema.safeParse({
      window: searchParams.get('window') || undefined,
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
    const result = await listRateEndsForOrg(
      orgId!,
      parsed.data,
      buildRateEndActor(currentUser),
    );

    return NextResponse.json(
      {
        success: true,
        data: result.items,
        meta: {
          total: result.total,
          page: result.page,
          perPage: result.perPage,
        },
      },
      { status: 200 },
    );
  },
});

export const POST = createHandler<CreateExistingMortgageInput>({
  method: 'POST',
  requiredFeature: 'core_crm',
  schema: CreateExistingMortgageSchema as unknown as ZodType<CreateExistingMortgageInput>,
  handler: async (_req: NextRequest, { body, user, orgId }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const result = await createExistingMortgageForOrg(
      orgId!,
      body,
      buildRateEndActor(currentUser),
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      if (result.error === 'VALIDATION_ERROR') {
        return apiError('VALIDATION_ERROR', result.message, 422);
      }
      return apiNotFound(result.message);
    }

    return apiSuccess(result.mortgage, { status: 201 });
  },
});
