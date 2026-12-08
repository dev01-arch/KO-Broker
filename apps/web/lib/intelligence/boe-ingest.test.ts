import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertExpectedBoETitle,
  parseBoEDate,
  parseBoEResponse,
  runBoEIngest,
  type BoEIngestDeps,
} from './boe-ingest.ts';
import { BOE_SERIES, buildBoEUrl } from './boe-series.ts';
import { buildCurrentPointWhere, getIntelFeedStatuses } from './rates-query.ts';
import { toIntelligenceOverview } from '../api/intelligence-adapters.ts';

describe('PRD-27 buildBoEUrl & parseBoEDate', () => {
  it('targets _iadb-fromshowcolumns.asp CSVF=TT without last.x=yes', () => {
    const url = buildBoEUrl('IUMBV34');
    assert.match(url, /_iadb-fromshowcolumns\.asp\?/);
    assert.match(url, /csv\.x=yes/);
    assert.match(url, /CSVF=TT/);
    assert.equal(url.includes('last.x=yes'), false);
  });

  it('parses DD Mon YY without mistaking day-of-month for year (31 Oct 26 / 02 Dec 26)', () => {
    const monthly = parseBoEDate('31 Oct 26');
    assert.ok(monthly);
    assert.equal(monthly.toISOString(), '2026-10-01T00:00:00.000Z');

    const bankRate = parseBoEDate('02 Dec 26', { preserveDay: true });
    assert.ok(bankRate);
    assert.equal(bankRate.toISOString(), '2026-12-02T00:00:00.000Z');
  });
});

describe('parseBoEResponse', () => {
  it('parses tab-delimited CSV/TSV data correctly', () => {
    const tsvData = `Title\tMonthly average of quoted rates on new business 5 year fixed, 75 per cent LTV
2024 Jul\t4.53
2024 Aug\t4.41
2024 Sep\t4.43
`;
    const parsed = parseBoEResponse(tsvData, 'IUMBV42');
    assert.ok(parsed);
    assert.equal(parsed.value, 4.43);
    assert.equal(parsed.validFrom.toISOString(), '2024-09-01T00:00:00.000Z');
    assert.equal(parsed.rawRef, 'IUMBV42@2024 Sep');
  });

  it('parses BoE IADB CSVF=TT metadata + data table and validates title', () => {
    const ttCsv = `SERIES,DESCRIPTION
IUMBV34,"Monthly interest rate of UK monetary financial institutions (excl. Central Bank) sterling 2 year (75% LTV) fixed rate mortgage to households (in percent) not seasonally adjusted"

DATE,IUMBV34
30 Sep 2026,5.41
31 Oct 2026,5.39
30 Nov 2026,..
`;
    const parsed = parseBoEResponse(ttCsv, 'IUMBV34', {
      now: new Date('2026-12-04T09:00:00Z'),
    });
    assert.ok(parsed);
    assert.equal(parsed.value, 5.39);
    assert.equal(parsed.validFrom.toISOString(), '2026-10-01T00:00:00.000Z');
    assert.equal(assertExpectedBoETitle(parsed.title, 'FIXED_2YR_75LTV'), null);

    const mismatch = assertExpectedBoETitle(
      '1 year fixed bond deposits from households',
      'EFFECTIVE_NEW',
    );
    assert.ok(mismatch);
    assert.match(mismatch, /Unexpected BoE title/);
  });

  it('parses comma-delimited data correctly and skips trailing empty or invalid rows', () => {
    const csvData = `"Title","Monthly average"
"2024 Jul","4.53"
"2024 Aug","4.41"
"2024 Sep",".."
`;
    const parsed = parseBoEResponse(csvData, 'IUMBV42');
    assert.ok(parsed);
    assert.equal(parsed.value, 4.41);
    assert.equal(parsed.validFrom.toISOString(), '2024-08-01T00:00:00.000Z');
  });

  it('parses HTML fallback tables with 2-digit years safely', () => {
    const htmlData = `
<!DOCTYPE html>
<html>
<body>
  <table class="data-table">
    <thead>
      <tr><th>Date</th><th>Rate (%)</th></tr>
    </thead>
    <tbody>
      <tr><td>31 Aug 26</td><td>5.48</td></tr>
      <tr><td>30 Sep 26</td><td>5.41</td></tr>
      <tr><td>31 Oct 26</td><td>5.39</td></tr>
    </tbody>
  </table>
</body>
</html>
`;
    const parsed = parseBoEResponse(htmlData, 'IUMBV34', {
      now: new Date('2026-12-04T09:00:00Z'),
    });
    assert.ok(parsed);
    assert.equal(parsed.value, 5.39);
    assert.equal(parsed.validFrom.toISOString(), '2026-10-01T00:00:00.000Z');
  });

  it('returns null when response contains no parseable data rows', () => {
    const emptyHtml = `
<!DOCTYPE html>
<html>
<body>
  <div>Please search again</div>
</body>
</html>
`;
    const parsed = parseBoEResponse(emptyHtml, 'IUMBV34');
    assert.equal(parsed, null);
  });
});

function csvFixtureForCode(code: string): string {
  const descriptions: Record<string, string> = {
    IUMBV34: 'Monthly interest rate 2 year (75% LTV) fixed rate mortgage to households',
    IUMBV42: 'Monthly interest rate 5 year (75% LTV) fixed rate mortgage to households',
    IUMBV48: 'Monthly interest rate 2 year (75% LTV) variable rate mortgage to households',
    CFMBJ78: 'Weighted average interest rate loans secured on dwellings with a fixed rate',
    CFMHSDE: 'Weighted average interest rate loans secured on dwellings to households',
    IUDBEDR: 'Official Bank Rate',
  };
  const dateLabel = code === 'IUDBEDR' ? '02 Dec 2026' : '31 Oct 2026';
  const prevDateLabel = code === 'IUDBEDR' ? '02 Dec 2025' : '31 Oct 2025';
  return [
    'SERIES,DESCRIPTION',
    `${code},"${descriptions[code] ?? code}"`,
    '',
    `DATE,${code}`,
    `${prevDateLabel},4.75`,
    `${dateLabel},4.25`,
  ].join('\n');
}

describe('PRD-27 runBoEIngest retries, isolation, idempotency & staleness alerts', () => {
  it('purges future corrupt rows, ingests missing points idempotently on re-run', async () => {
    const inserted: Array<{ seriesId: string; validFrom: string; validTo: string | null }> = [];
    const existingBySeries = new Map<string, Set<string>>();
    let deletedCutoff: Date | null = null;

    const deps: BoEIngestDeps = {
      fetchFn: async (input) => {
        const url = new URL(String(input));
        const code = url.searchParams.get('SeriesCodes') ?? '';
        return new Response(csvFixtureForCode(code), { status: 200 });
      },
      sleep: async () => {},
      now: () => new Date('2026-12-04T09:00:00Z'),
      deleteFuturePoints: async (cutoff) => {
        deletedCutoff = cutoff;
        return 9;
      },
      countCurrentMonthRows: async () => 0,
      findExistingSeriesDates: async (seriesId, dates) => {
        const set = existingBySeries.get(seriesId) ?? new Set();
        return new Set(dates.map((d) => d.toISOString()).filter((iso) => set.has(iso)));
      },
      closeOpenSeriesPoint: async () => {},
      createSeriesPoint: async (data) => {
        const set = existingBySeries.get(data.seriesId) ?? new Set();
        set.add(data.validFrom.toISOString());
        existingBySeries.set(data.seriesId, set);
        inserted.push({
          seriesId: data.seriesId,
          validFrom: data.validFrom.toISOString(),
          validTo: data.validTo ? data.validTo.toISOString() : null,
        });
      },
      getFeedStatus: async () => ({ lastSuccessAt: new Date('2026-12-04T09:00:00Z') }),
      upsertFeedStatus: async () => {},
      sendStaleAlert: async () => true,
    };

    const first = await runBoEIngest(deps);
    assert.ok(deletedCutoff);
    assert.equal(first.feedStatus, 'success');
    assert.equal(first.results.filter((r) => r.status === 'upserted').length, Object.keys(BOE_SERIES).length);
    const countAfterFirst = inserted.length;
    assert.equal(countAfterFirst, Object.keys(BOE_SERIES).length * 2);

    // Re-run with same observations: strictly idempotent (zero new inserts)
    const second = await runBoEIngest(deps);
    assert.equal(second.feedStatus, 'success');
    assert.equal(inserted.length, countAfterFirst);
    assert.equal(
      second.results.filter((r) => r.status === 'already_current').length,
      Object.keys(BOE_SERIES).length,
    );
  });

  it('retries failed series, isolates partial failures, and fires >40d staleness alert + ratesStale UI flag', async () => {
    let iumbv48Attempts = 0;
    const alerts: Array<{ staleDays: number | null }> = [];
    const oldSuccess = new Date('2026-10-01T07:00:00Z'); // > 40 days before 2026-12-04

    const deps: BoEIngestDeps = {
      fetchFn: async (input) => {
        const url = new URL(String(input));
        const code = url.searchParams.get('SeriesCodes') ?? '';
        if (code === 'IUMBV48') {
          iumbv48Attempts += 1;
          return new Response('Upstream error', { status: 503 });
        }
        return new Response(csvFixtureForCode(code), { status: 200 });
      },
      sleep: async () => {},
      now: () => new Date('2026-12-04T09:00:00Z'),
      deleteFuturePoints: async () => 0,
      countCurrentMonthRows: async () => 0,
      findExistingSeriesDates: async () => new Set(),
      closeOpenSeriesPoint: async () => {},
      createSeriesPoint: async () => {},
      getFeedStatus: async () => ({ lastSuccessAt: oldSuccess }),
      upsertFeedStatus: async () => {},
      sendStaleAlert: async (payload) => {
        alerts.push({ staleDays: payload.staleDays });
        return true;
      },
    };

    const report = await runBoEIngest(deps);
    assert.equal(iumbv48Attempts, 3);
    assert.equal(report.feedStatus, 'partial');
    assert.equal(report.staleAlertSent, true);
    assert.ok((report.staleDays ?? 0) > 40);
    assert.equal(alerts.length, 1);

    // Query + adapter check: >40-day lastSuccessAt flips ratesStale = true
    const feedStatuses = await getIntelFeedStatuses({
      findFeedRows: async () => [
        {
          feedId: 'BOE_RATES',
          lastSuccessAt: oldSuccess,
          lastAttemptAt: new Date('2026-12-04T09:00:00Z'),
          lastError: 'IUMBV48: HTTP 503',
        },
      ],
      nowMs: () => Date.parse('2026-12-04T09:00:00Z'),
    });
    const overview = toIntelligenceOverview({
      rates: [
        {
          seriesId: BOE_SERIES.FIXED_2YR_75LTV,
          label: '2yr Fixed (75% LTV)',
          value: 5.39,
          change12mBps: -20,
          asAt: '2026-10-01T00:00:00.000Z',
          retrievedAt: '2026-12-04T09:00:00.000Z',
        },
      ],
      marketSignal: 'STABLE',
      feedStatuses,
    });
    assert.equal(overview.ratesStale, true);
    assert.equal(overview.rates[0]?.retrievedAt, '4 Dec 2026');
  });

  it('allows rows whose validTo is in the future when resolving currentPoint', () => {
    const now = new Date('2026-12-08T09:00:00Z');
    const where = buildCurrentPointWhere('IUMBV42', now);
    assert.equal(where.seriesId, 'IUMBV42');
    assert.deepEqual(where.validFrom, { lte: now });
    assert.deepEqual(where.OR, [{ validTo: null }, { validTo: { gt: now } }]);
  });
});
