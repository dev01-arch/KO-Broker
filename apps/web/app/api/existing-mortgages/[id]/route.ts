import { NextRequest } from 'next/server';
import type { ZodType } from 'zod';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { apiError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import { UpdateExistingMortgageSchema, type UpdateExistingMortgageInput } from '@ko/types';
import {
  buildRateEndActor,
  deleteExistingMortgageForOrg,
  getExistingMortgageById,
  updateExistingMortgageForOrg,
} from '@/lib/api/rate-ends-data';

export const GET = createParamHandler<unknown, { id: string }>({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { user, orgId, params }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const result = await getExistingMortgageById(
      orgId!,
      params.id,
      buildRateEndActor(currentUser),
    );

    if ('error' in result) {
      return apiNotFound('Existing mortgage not found');
    }

    return apiSuccess(result.mortgage);
  },
});

export const PATCH = createParamHandler<UpdateExistingMortgageInput, { id: string }>({
  method: 'PATCH',
  requiredFeature: 'core_crm',
  schema: UpdateExistingMortgageSchema as unknown as ZodType<UpdateExistingMortgageInput>,
  handler: async (_req: NextRequest, { body, user, orgId, params }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const result = await updateExistingMortgageForOrg(
      orgId!,
      params.id,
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

    return apiSuccess(result.mortgage);
  },
});

export const DELETE = createParamHandler<unknown, { id: string }>({
  method: 'DELETE',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { user, orgId, params }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const result = await deleteExistingMortgageForOrg(
      orgId!,
      params.id,
      buildRateEndActor(currentUser),
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') return apiError('FORBIDDEN', result.message, 403);
      return apiNotFound(result.message);
    }

    return apiSuccess({ deleted: true });
  },
});
