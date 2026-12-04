import { NextRequest } from 'next/server';
import { createParamHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { isRestrictedAdviser } from '@/lib/auth/adviser-scope';
import { apiError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import { UpdateProtectionPolicySchema, type UpdateProtectionPolicyInput } from '@ko/types';
import {
  deleteProtectionPolicy,
  getProtectionPolicy,
  updateProtectionPolicy,
} from '@/lib/api/protection-data';

export const GET = createParamHandler<unknown, { id: string }>({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { orgId, params }) => {
    const currentUser = await getCurrentUser();
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await getProtectionPolicy(orgId!, params.id, {
      userId: currentUser?.id,
      role: currentUser?.role,
      restrictToAdviserUserId,
    });

    if ('error' in result) {
      return apiNotFound('Protection policy not found');
    }

    return apiSuccess(result.policy);
  },
});

export const PATCH = createParamHandler<UpdateProtectionPolicyInput, { id: string }>({
  method: 'PATCH',
  requiredFeature: 'core_crm',
  schema: UpdateProtectionPolicySchema,
  handler: async (_req: NextRequest, { body, user, orgId, params }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await updateProtectionPolicy(
      orgId!,
      params.id,
      body,
      {
        userId: currentUser?.id,
        role: currentUser?.role,
        restrictToAdviserUserId,
      },
    );

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') {
        return apiError('FORBIDDEN', result.message, 403);
      }
      if (result.error === 'VALIDATION_ERROR') {
        return apiError('VALIDATION_ERROR', result.message, 422);
      }
      return apiNotFound(result.message);
    }

    return apiSuccess(result.policy);
  },
});

export const DELETE = createParamHandler<unknown, { id: string }>({
  method: 'DELETE',
  requiredFeature: 'core_crm',
  handler: async (_req: NextRequest, { user, orgId, params }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await deleteProtectionPolicy(orgId!, params.id, {
      userId: currentUser?.id,
      role: currentUser?.role,
      restrictToAdviserUserId,
    });

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') {
        return apiError('FORBIDDEN', result.message, 403);
      }
      return apiNotFound(result.message);
    }

    return apiSuccess(result);
  },
});
