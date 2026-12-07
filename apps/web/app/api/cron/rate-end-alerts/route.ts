import { NextRequest, NextResponse } from 'next/server';
import { runRateEndAlerts } from '@/lib/cases/rate-end-alerts';

export function authorizeCronRequest(
  req: NextRequest,
  env: { cronSecret?: string; nodeEnv?: string } = {
    cronSecret: process.env.CRON_SECRET,
    nodeEnv: process.env.NODE_ENV,
  },
): { authorized: true } | { authorized: false; status: 401 | 503; error: string } {
  const secret = env.cronSecret?.trim();
  if (secret) {
    const auth = req.headers.get('authorization') ?? '';
    if (auth !== `Bearer ${secret}`) {
      return { authorized: false, status: 401, error: 'Unauthorized' };
    }
    return { authorized: true };
  }
  if (env.nodeEnv === 'production') {
    return { authorized: false, status: 503, error: 'CRON_SECRET is required in production' };
  }
  return { authorized: true };
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}

async function handleCron(req: NextRequest) {
  const auth = authorizeCronRequest(req);
  if (!auth.authorized) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const summary = await runRateEndAlerts();
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    console.error('[cron/rate-end-alerts]', error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Cron failed' },
      { status: 500 },
    );
  }
}
