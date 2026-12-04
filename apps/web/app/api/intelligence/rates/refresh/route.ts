/**
 * POST /api/intelligence/rates/refresh — PRD-27 B27-7
 *
 * Admin-only manual refresh endpoint that executes runBoEIngest() server-side
 * without ever exposing CRON_SECRET to browser clients.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createHandler } from '@/lib/api/handler';
import { requireRole } from '@/lib/auth';
import { logAuditEvent } from '@/lib/compliance/audit';
import { runBoEIngest } from '@/lib/intelligence/boe-ingest';

export const maxDuration = 60;

export const POST = createHandler({
  method: 'POST',
  requiredFeature: 'mortgage_intelligence',
  handler: async (_req: NextRequest, { user, orgId }) => {
    await requireRole('ADMIN');

    const report = await runBoEIngest();

    await logAuditEvent({
      orgId: orgId!,
      userId: user?.id,
      entityType: 'DataFeedStatus',
      entityId: 'BOE_RATES',
      action: 'INTELLIGENCE_RATES_REFRESHED',
      diff: {
        after: {
          feedStatus: report.feedStatus,
          ranAt: report.ranAt,
          seriesCount: report.results.length,
        },
      },
    });

    const status = report.feedStatus === 'failure' ? 502 : 200;
    return NextResponse.json(
      {
        success: report.feedStatus !== 'failure',
        data: report,
      },
      { status },
    );
  },
});
