import { NextRequest } from 'next/server';
import type { ZodType } from 'zod';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import { UpdateCaseFeeSchema, type UpdateCaseFeeInput } from '@ko/types';
import {
  deleteFeeForCase,
  updateFeeForCase,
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

export const PATCH = createParamHandler<UpdateCaseFeeInput, { id: string; feeId: string }>({
  method: 'PATCH',
  requiredFeature: 'core_crm',
  schema: UpdateCaseFeeSchema as unknown as ZodType<UpdateCaseFeeInput>,
  handler: async (_req: NextRequest, { body, user, orgId, params }) => {
    const currentUser = await getCurrentUser();
    const result = await updateFeeForCase(
      orgId!,
      params.id,
      params.feeId,
      body,
      toActor(currentUser, user),
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      if (result.error === 'VALIDATION_ERROR') return apiError('VALIDATION_ERROR', result.message, 422);
      return apiNotFound(result.message);
    }

    return apiSuccess(result);
  },
});

export const DELETE = createParamHandler<unknown, { id: string; feeId: string }>({
  method: 'DELETE',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { user, orgId, params }) => {
    const currentUser = await getCurrentUser();
    const result = await deleteFeeForCase(
      orgId!,
      params.id,
      params.feeId,
      toActor(currentUser, user),
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      return apiNotFound(result.message);
    }

    return apiSuccess(result);
  },
});
