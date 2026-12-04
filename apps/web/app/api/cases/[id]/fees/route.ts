import { NextRequest } from 'next/server';
import type { ZodType } from 'zod';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import {
  CreateCaseFeeForCaseSchema,
  type CreateCaseFeeForCaseInput,
} from '@ko/types';
import {
  createFeeForCase,
  listFeesForCase,
  type FeeActorContext,
} from '@/lib/api/fees-data';

function toActor(user: Awaited<ReturnType<typeof getCurrentUser>>, fallbackUser?: { id?: string; role?: string }): FeeActorContext {
  return {
    userId: user?.id ?? fallbackUser?.id,
    role: user?.role ?? fallbackUser?.role,
    canViewAllClients: user?.canViewAllClients,
    canViewAccountDetails: user?.canViewAccountDetails,
  };
}

export const GET = createParamHandler<unknown, { id: string }>({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { user, orgId, params }) => {
    const currentUser = await getCurrentUser();
    const result = await listFeesForCase(orgId!, params.id, toActor(currentUser, user));

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      return apiNotFound(result.message);
    }

    return apiSuccess(result);
  },
});

export const POST = createParamHandler<Partial<CreateCaseFeeForCaseInput>, { id: string }>({
  method: 'POST',
  requiredFeature: 'core_crm',
  schema: CreateCaseFeeForCaseSchema as unknown as ZodType<Partial<CreateCaseFeeForCaseInput>>,
  handler: async (_req: NextRequest, { body, user, orgId, params }) => {
    const currentUser = await getCurrentUser();
    const result = await createFeeForCase(
      orgId!,
      params.id,
      body as Omit<CreateCaseFeeForCaseInput, 'caseId' | 'basis' | 'status'>,
      toActor(currentUser, user),
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      if (result.error === 'VALIDATION_ERROR') return apiError('VALIDATION_ERROR', result.message, 422);
      return apiNotFound(result.message);
    }

    return apiSuccess(result, { status: 201 });
  },
});
