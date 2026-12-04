import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { AI_AVAILABLE, MODEL_NAME } from '@/lib/ai/azureClient';
import { getBoEFeedHealth } from '@/lib/intelligence/rates-query';

/**
 * GET /api/health
 *
 * Health check endpoint. Returns the live status of core services and feed health.
 * Polled by monitoring (UptimeRobot / Vercel uptime) every 5 minutes.
 * Auth is NOT required — listed as a public route in proxy.ts.
 */
export async function GET() {
  let db = false;
  let boeFeed: {
    lastSuccessAt: string | null;
    lastAttemptAt: string | null;
    lastError: string | null;
    isStale: boolean;
  } = {
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastError: null,
    isStale: true,
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
    const status = await getBoEFeedHealth();
    boeFeed = {
      lastSuccessAt: status.lastSuccessAt,
      lastAttemptAt: status.lastAttemptAt,
      lastError: status.lastError,
      isStale: status.isStale,
    };
  } catch {
    // DB is unavailable — log but don't throw (health check must always return 200)
    console.error('[health] DB ping failed');
  }

  return NextResponse.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
      services: {
        db,
        openrouter: AI_AVAILABLE,
        openrouterModel: MODEL_NAME,
      },
      feeds: {
        boe: boeFeed,
      },
      version: process.env.npm_package_version ?? '0.1.0',
    },
    { status: 200 },
  );
}
