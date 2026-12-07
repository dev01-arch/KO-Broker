/**
 * PRD-22 FE helpers — Broker commission / fee tracking (local until /api/commission).
 * Overview Fees Pipeline (FR-4 / FR-5) aggregates from these rows.
 *
 * Case pinned Commission + header fees chip (FR-1 / FR-2 / FR-3 / FR-7) live in
 * `live-demo-prototype-v2a.html` and share the same `COMMISSION_STORAGE_KEY` so
 * Overview totals update when case fees are edited. Keep seed totals aligned.
 */

export const COMMISSION_STORAGE_KEY = 'ko-prd22-commission-fees';

export const FEE_PIPELINE_STAGES = [
  'Enquiry',
  'Fact-Find',
  'Research',
  'Application',
  'Offer',
] as const;

export type FeePipelineStage = (typeof FEE_PIPELINE_STAGES)[number];

export const FEE_STATUS = {
  RECEIVED: 'RECEIVED',
  PART_PAID: 'PART_PAID',
  NOT_RECEIVED: 'NOT_RECEIVED',
  OVERDUE: 'OVERDUE',
} as const;

export type FeeStatus = (typeof FEE_STATUS)[keyof typeof FEE_STATUS];

export type CommissionFeeRow = {
  id: string;
  caseId: string;
  clientName: string;
  stage: FeePipelineStage;
  brokerFee: number;
  procFee: number;
  /** Expected total = brokerFee + procFee (stored for convenience / overrides). */
  feesExpected: number;
  receivedAmount: number;
  status: FeeStatus;
};

export type FeeStageBreakdown = {
  stage: FeePipelineStage;
  amount: number;
  pct: number;
  color: string;
};

export type FeesPipelineAggregate = {
  caseCount: number;
  grandTotal: number;
  received: number;
  partPaid: number;
  notYetReceived: number;
  pctCollected: number;
  partPaidCaseCount: number;
  overdueCount: number;
  byStage: FeeStageBreakdown[];
};

const STAGE_COLORS: Record<FeePipelineStage, string> = {
  Enquiry: '#3B82F6',
  'Fact-Find': '#F97316',
  Research: '#22C55E',
  Application: '#A855F7',
  Offer: '#F43F5E',
};

/**
 * Demo seed aligned with prd-22-broker-commission.html:
 * Grand £18,640 · Received £7,420 · Part-Paid £1,850 · Not Yet £9,370 · 3 overdue
 * Stage: Enquiry 2240 / Fact-Find 3355 / Research 4475 / Application 4845 / Offer 3725
 */
export const DEMO_FEE_ROWS: CommissionFeeRow[] = [
  {
    id: 'fee-adeyemi',
    caseId: 'adeyemi',
    clientName: 'Tunde Adeyemi',
    stage: 'Application',
    brokerFee: 495,
    procFee: 945,
    feesExpected: 1440,
    receivedAmount: 495,
    status: 'PART_PAID',
  },
  {
    id: 'fee-patel',
    caseId: 'patel',
    clientName: 'Meera Patel',
    stage: 'Offer',
    brokerFee: 395,
    procFee: 857.5,
    feesExpected: 1252.5,
    receivedAmount: 1252.5,
    status: 'RECEIVED',
  },
  {
    id: 'fee-lindqvist',
    caseId: 'lindqvist',
    clientName: 'Sasha Lindqvist',
    stage: 'Research',
    brokerFee: 595,
    procFee: 1260,
    feesExpected: 1855,
    receivedAmount: 0,
    status: 'NOT_RECEIVED',
  },
  {
    id: 'fee-okafor',
    caseId: 'okafor',
    clientName: 'Margaret Okafor',
    stage: 'Fact-Find',
    brokerFee: 450,
    procFee: 900,
    feesExpected: 1350,
    receivedAmount: 0,
    status: 'OVERDUE',
  },
  {
    id: 'fee-chen',
    caseId: 'chen',
    clientName: 'Li Chen',
    stage: 'Enquiry',
    brokerFee: 350,
    procFee: 700,
    feesExpected: 1050,
    receivedAmount: 0,
    status: 'NOT_RECEIVED',
  },
  {
    id: 'fee-wright',
    caseId: 'wright',
    clientName: 'James Wright',
    stage: 'Enquiry',
    brokerFee: 360,
    procFee: 700,
    feesExpected: 1060,
    receivedAmount: 0,
    status: 'NOT_RECEIVED',
  },
  {
    id: 'fee-taylor',
    caseId: 'taylor',
    clientName: 'Chris Taylor',
    stage: 'Enquiry',
    brokerFee: 50,
    procFee: 80,
    feesExpected: 130,
    receivedAmount: 0,
    status: 'OVERDUE',
  },
  {
    id: 'fee-khan',
    caseId: 'khan',
    clientName: 'Aisha Khan',
    stage: 'Fact-Find',
    brokerFee: 520,
    procFee: 1485,
    feesExpected: 2005,
    receivedAmount: 520,
    status: 'PART_PAID',
  },
  {
    id: 'fee-nguyen',
    caseId: 'nguyen',
    clientName: 'Minh Nguyen',
    stage: 'Research',
    brokerFee: 450,
    procFee: 1040,
    feesExpected: 1490,
    receivedAmount: 1490,
    status: 'RECEIVED',
  },
  {
    id: 'fee-brown',
    caseId: 'brown',
    clientName: 'Olivia Brown',
    stage: 'Research',
    brokerFee: 430,
    procFee: 700,
    feesExpected: 1130,
    receivedAmount: 0,
    status: 'OVERDUE',
  },
  {
    id: 'fee-singh',
    caseId: 'singh',
    clientName: 'Raj Singh',
    stage: 'Application',
    brokerFee: 550,
    procFee: 1200,
    feesExpected: 1750,
    receivedAmount: 1750,
    status: 'RECEIVED',
  },
  {
    id: 'fee-murphy',
    caseId: 'murphy',
    clientName: 'Siobhan Murphy',
    stage: 'Application',
    brokerFee: 475,
    procFee: 1180,
    feesExpected: 1655,
    receivedAmount: 1655,
    status: 'RECEIVED',
  },
  {
    id: 'fee-ali',
    caseId: 'ali',
    clientName: 'Yusuf Ali',
    stage: 'Offer',
    brokerFee: 420,
    procFee: 852.5,
    feesExpected: 1272.5,
    receivedAmount: 1272.5,
    status: 'RECEIVED',
  },
  {
    id: 'fee-garcia',
    caseId: 'garcia',
    clientName: 'Elena Garcia',
    stage: 'Offer',
    brokerFee: 380,
    procFee: 820,
    feesExpected: 1200,
    receivedAmount: 835,
    status: 'PART_PAID',
  },
];

function canUseStorage() {
  return typeof window !== 'undefined' && !!window.localStorage;
}

export function readFeeRows(): CommissionFeeRow[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(COMMISSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CommissionFeeRow[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeFeeRows(rows: CommissionFeeRow[]) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(COMMISSION_STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // Private mode / quota — in-memory UI still works for the session.
  }
}

export function seedDemoFeesIfEmpty(): CommissionFeeRow[] {
  const existing = readFeeRows();
  if (existing.length > 0) return existing;
  writeFeeRows(DEMO_FEE_ROWS);
  return DEMO_FEE_ROWS.slice();
}

export function formatFeeMoney(amount: number, decimals = true): string {
  return (
    '£' +
    Number(amount).toLocaleString('en-GB', {
      minimumFractionDigits: decimals ? 2 : 0,
      maximumFractionDigits: decimals ? 2 : 0,
    })
  );
}

export function feeStatusLabel(row: CommissionFeeRow): string {
  if (row.status === 'RECEIVED') return 'Received';
  if (row.status === 'OVERDUE') return 'Overdue';
  if (row.status === 'PART_PAID') {
    return `${formatFeeMoney(row.receivedAmount)} received`;
  }
  return 'Not received';
}

export function aggregateFeesPipeline(rows: CommissionFeeRow[]): FeesPipelineAggregate {
  const grandTotal = rows.reduce((s, r) => s + (Number(r.feesExpected) || 0), 0);
  let received = 0;
  let partPaid = 0;
  let notYetReceived = 0;
  let partPaidCaseCount = 0;
  let overdueCount = 0;

  for (const row of rows) {
    const expected = Number(row.feesExpected) || 0;
    const got = Number(row.receivedAmount) || 0;
    if (row.status === 'RECEIVED') {
      received += expected;
    } else if (row.status === 'PART_PAID') {
      partPaid += got;
      notYetReceived += Math.max(0, expected - got);
      partPaidCaseCount += 1;
    } else if (row.status === 'OVERDUE') {
      overdueCount += 1;
      notYetReceived += expected;
    } else {
      notYetReceived += expected;
    }
  }

  // Bucket received from RECEIVED rows only for "Received" hero; part-paid amounts sit in Part-Paid.
  // Reconcile: received + partPaid + notYetReceived should equal grandTotal.
  const pctCollected = grandTotal > 0 ? (received / grandTotal) * 100 : 0;

  const stageTotals = Object.fromEntries(FEE_PIPELINE_STAGES.map((s) => [s, 0])) as Record<
    FeePipelineStage,
    number
  >;
  for (const row of rows) {
    if (stageTotals[row.stage] != null) {
      stageTotals[row.stage] += Number(row.feesExpected) || 0;
    }
  }

  const byStage: FeeStageBreakdown[] = FEE_PIPELINE_STAGES.map((stage) => {
    const amount = stageTotals[stage];
    return {
      stage,
      amount,
      pct: grandTotal > 0 ? (amount / grandTotal) * 100 : 0,
      color: STAGE_COLORS[stage],
    };
  });

  return {
    caseCount: rows.length,
    grandTotal,
    received,
    partPaid,
    notYetReceived,
    pctCollected,
    partPaidCaseCount,
    overdueCount,
    byStage,
  };
}
