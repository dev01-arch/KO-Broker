import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { getCurrentUser } from '@/lib/auth';
import { isRestrictedAdviser } from '@/lib/auth/adviser-scope';
import { apiError, apiFromZodError, apiNotFound, apiSuccess } from '@/lib/api/responses';
import {
  CreateProtectionPolicySchema,
  ListProtectionPoliciesQuerySchema,
} from '@ko/types';
import {
  createProtectionPolicy,
  listProtectionPolicies,
} from '@/lib/api/protection-data';

export const GET = createHandler({
  method: 'GET',
  requiredFeature: 'core_crm',
  handler: async (req: NextRequest, { orgId }) => {
    const { searchParams } = new URL(req.url);
    const parsed = ListProtectionPoliciesQuerySchema.safeParse({
      clientId: searchParams.get('clientId') || undefined,
      caseId: searchParams.get('caseId') || undefined,
      type: searchParams.get('type') || undefined,
      status: searchParams.get('status') || undefined,
      adviser: searchParams.get('adviser') || undefined,
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      page: searchParams.get('page') || undefined,
      perPage: searchParams.get('perPage') || undefined,
    });
    if (!parsed.success) {
      return apiFromZodError(parsed.error);
    }

    const currentUser = await getCurrentUser();
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await listProtectionPolicies(orgId!, parsed.data, {
      userId: currentUser?.id,
      role: currentUser?.role,
      restrictToAdviserUserId,
    });

    return NextResponse.json(
      {
        success: true,
        data: result.policies,
        meta: {
          total: result.total,
          page: parsed.data.page,
          perPage: parsed.data.perPage,
          totals: result.totals,
        },
      },
      { status: 200 },
    );
  },
});

export const POST = createHandler({
  method: 'POST',
  requiredFeature: 'core_crm',
  schema: CreateProtectionPolicySchema,
  handler: async (_req: NextRequest, { body, user, orgId }) => {
    const currentUser = (await getCurrentUser()) ?? user;
    const restrictToAdviserUserId =
      isRestrictedAdviser(currentUser) && currentUser ? currentUser.id : undefined;

    const result = await createProtectionPolicy(orgId!, body, {
      userId: currentUser?.id,
      role: currentUser?.role,
      restrictToAdviserUserId,
    });

    if ('error' in result) {
      if (result.error === 'FORBIDDEN') {
        return apiError('FORBIDDEN', result.message, 403);
      }
      if (result.error === 'VALIDATION_ERROR') {
        return apiError('VALIDATION_ERROR', result.message, 422);
      }
      return apiNotFound(result.message);
    }

    return apiSuccess(result.policy, { status: 201 });
  },
});
