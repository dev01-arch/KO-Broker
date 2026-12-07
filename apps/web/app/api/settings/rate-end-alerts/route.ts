import { NextRequest } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { apiSuccess } from '@/lib/api/responses';
import { getOrgRateEndSettings, updateOrgRateEndSettings } from '@/lib/api/settings-data';
import { RateEndNotificationSettingsSchema } from '@ko/types';

export const GET = createHandler({
  method: 'GET',
  handler: async (_req: NextRequest, { orgId }) => {
    const settings = await getOrgRateEndSettings(orgId!);
    return apiSuccess(settings);
  },
});

export const PATCH = createHandler({
  method: 'PATCH',
  requiredRole: 'ADMIN',
  schema: RateEndNotificationSettingsSchema,
  handler: async (_req: NextRequest, { body, orgId }) => {
    const settings = await updateOrgRateEndSettings(orgId!, body);
    return apiSuccess(settings);
  },
});
