import { NextRequest } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { handleFactFindExtraction } from '@/lib/api/fact-find-extract';

export const maxDuration = 60;

export const POST = createHandler({
  method: 'POST',
  authErrorCode: 'UNAUTHENTICATED',
  handler: async (req: NextRequest, { orgId }) => {
    return handleFactFindExtraction({
      req,
      channel: 'broker',
      orgId: orgId!,
    });
  },
});
