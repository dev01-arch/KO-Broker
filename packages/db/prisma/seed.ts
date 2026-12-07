/**
 * Database seed script — PRD-03 & Day-3 combined fixtures (B-DB-4)
 *
 * Idempotent upsert seed for local/staging development & reconciliation tests:
 * - 1 Organisation: KO Financials (PROFESSIONAL plan)
 * - 3 Users + OrganisationMembers: Admin (Sarah Davies), Adviser (James Osei), Compliance Officer
 * - 6 Clients across employment types
 * - 6 Cases across pipeline stages (including a PRODUCT_TRANSFER case and a <3-product comparisonNote case)
 * - 5 ProtectionPolicy fixtures (LIFE, INCOME_PROTECTION, CRITICAL_ILLNESS, LIFE_AND_CI, OTHER)
 * - CaseFee fixtures across 6 cases including BROKER_FEE, PROC_FEE, PERCENT_OF_LOAN,
 *   NOT_RECEIVED, PARTIALLY_RECEIVED, RECEIVED, and WRITTEN_OFF
 *
 * Note: Lender directory is seeded separately via `pnpm --filter @ko/db seed:lenders`.
 */

import { PrismaClient, Prisma } from '@prisma/client';

const rawUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '';
const databaseUrl =
  rawUrl && !rawUrl.includes('connection_limit')
    ? `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}connection_limit=1&pool_timeout=60`
    : rawUrl;

const prisma = new PrismaClient({
  datasources: databaseUrl ? { db: { url: databaseUrl } } : undefined,
});

async function main() {
  console.log('🌱 Seeding KO Broker database (idempotent)...');

  const org = await prisma.organisation.upsert({
    where: { slug: 'ko-financials-demo' },
    update: { name: 'KO Financials', plan: 'PROFESSIONAL' },
    create: {
      id: 'seed_org_ko_financials',
      name: 'KO Financials',
      slug: 'ko-financials-demo',
      plan: 'PROFESSIONAL',
      accessGrant: 'COMPLIMENTARY',
    },
  });

  const adminUser = await prisma.user.upsert({
    where: { clerkId: 'seed_clerk_sarah_davies' },
    update: { orgId: org.id, role: 'ADMIN', isActive: true },
    create: {
      id: 'seed_user_sarah_davies',
      clerkId: 'seed_clerk_sarah_davies',
      email: 'sarah.davies@kofinancials.demo',
      firstName: 'Sarah',
      lastName: 'Davies',
      role: 'ADMIN',
      orgId: org.id,
      canViewAllClients: true,
      canViewAccountDetails: true,
      canViewAiSummaries: true,
    },
  });

  const adviserUser = await prisma.user.upsert({
    where: { clerkId: 'seed_clerk_james_osei' },
    update: { orgId: org.id, role: 'ADVISER', isActive: true },
    create: {
      id: 'seed_user_james_osei',
      clerkId: 'seed_clerk_james_osei',
      email: 'james.osei@kofinancials.demo',
      firstName: 'James',
      lastName: 'Osei',
      role: 'ADVISER',
      orgId: org.id,
      canViewAccountDetails: true,
      canViewAiSummaries: true,
    },
  });

  await prisma.user.upsert({
    where: { clerkId: 'seed_clerk_aisha_khan' },
    update: { orgId: org.id, role: 'COMPLIANCE', isActive: true },
    create: {
      id: 'seed_user_aisha_khan',
      clerkId: 'seed_clerk_aisha_khan',
      email: 'aisha.khan@kofinancials.demo',
      firstName: 'Aisha',
      lastName: 'Khan',
      role: 'COMPLIANCE',
      orgId: org.id,
      canViewAllClients: true,
      canViewAiSummaries: true,
    },
  });

  const adviserMember = await prisma.organisationMember.upsert({
    where: { orgId_email: { orgId: org.id, email: 'james.osei@kofinancials.demo' } },
    update: { userId: adviserUser.id, isActive: true },
    create: {
      id: 'seed_member_james_osei',
      orgId: org.id,
      firstName: 'James',
      lastName: 'Osei',
      email: 'james.osei@kofinancials.demo',
      role: 'ADVISER',
      userId: adviserUser.id,
    },
  });

  await prisma.organisationMember.upsert({
    where: { orgId_email: { orgId: org.id, email: 'sarah.davies@kofinancials.demo' } },
    update: { userId: adminUser.id, isActive: true },
    create: {
      id: 'seed_member_sarah_davies',
      orgId: org.id,
      firstName: 'Sarah',
      lastName: 'Davies',
      email: 'sarah.davies@kofinancials.demo',
      role: 'ADMIN',
      userId: adminUser.id,
    },
  });

  const clientsSeed = [
    {
      id: 'seed_client_1',
      referenceNumber: 'KO-CL-9001',
      firstName: 'Oliver',
      lastName: 'Thompson',
      email: 'oliver.thompson@example.com',
      employmentStatus: 'EMPLOYED' as const,
      annualIncome: 82000,
      status: 'ACTIVE' as const,
    },
    {
      id: 'seed_client_2',
      referenceNumber: 'KO-CL-9002',
      firstName: 'Priya',
      lastName: 'Patel',
      email: 'priya.patel@example.com',
      employmentStatus: 'SELF_EMPLOYED' as const,
      annualIncome: 115000,
      status: 'ACTIVE' as const,
    },
    {
      id: 'seed_client_3',
      referenceNumber: 'KO-CL-9003',
      firstName: 'Marcus',
      lastName: 'Evans',
      email: 'marcus.evans@example.com',
      employmentStatus: 'CONTRACTOR' as const,
      annualIncome: 96000,
      status: 'ACTIVE' as const,
    },
    {
      id: 'seed_client_4',
      referenceNumber: 'KO-CL-9004',
      firstName: 'Hannah',
      lastName: 'Wright',
      email: 'hannah.wright@example.com',
      employmentStatus: 'EMPLOYED' as const,
      annualIncome: 64000,
      status: 'ACTIVE' as const,
    },
    {
      id: 'seed_client_5',
      referenceNumber: 'KO-CL-9005',
      firstName: 'David',
      lastName: 'Clarke',
      email: '', // PRD-17 blank-email fixture
      employmentStatus: 'RETIRED' as const,
      annualIncome: 42000,
      status: 'PROSPECT' as const,
    },
    {
      id: 'seed_client_6',
      referenceNumber: 'KO-CL-9006',
      firstName: 'Elena',
      lastName: 'Rostova',
      email: 'elena.rostova@example.com',
      employmentStatus: 'EMPLOYED' as const,
      annualIncome: 140000,
      status: 'ACTIVE' as const,
    },
  ];

  for (const c of clientsSeed) {
    await prisma.client.upsert({
      where: { orgId_referenceNumber: { orgId: org.id, referenceNumber: c.referenceNumber } },
      update: {
        firstName: c.firstName,
        lastName: c.lastName,
        email: c.email,
        status: c.status,
        assignedMemberId: adviserMember.id,
      },
      create: {
        ...c,
        orgId: org.id,
        assignedMemberId: adviserMember.id,
      },
    });
  }

  const casesSeed = [
    {
      id: 'seed_case_1',
      referenceNumber: 'KO-CASE-9001',
      clientId: 'seed_client_1',
      type: 'PURCHASE' as const,
      stage: 'OFFER' as const,
      propertyValue: 420000,
      loanAmount: 315000,
      ltv: 75,
      termYears: 25,
      selectedLender: 'Nationwide',
      selectedProduct: '2 Yr Fixed 75% LTV',
      selectedRate: 4.39,
      selectedFee: 999,
      offerIssuedAt: new Date('2026-11-15T00:00:00.000Z'),
      offerExpiresAt: new Date('2027-05-15T00:00:00.000Z'),
      initialRateEndsAt: new Date('2028-11-30T00:00:00.000Z'),
    },
    {
      id: 'seed_case_2',
      referenceNumber: 'KO-CASE-9002',
      clientId: 'seed_client_2',
      type: 'REMORTGAGE' as const,
      stage: 'DIP' as const,
      propertyValue: 550000,
      loanAmount: 330000,
      ltv: 60,
      termYears: 20,
      selectedLender: 'Halifax',
      selectedProduct: '5 Yr Fixed Remortgage',
      selectedRate: 4.19,
      selectedFee: 1495,
      aipAt: new Date('2026-11-10T00:00:00.000Z'),
      submittedAt: new Date('2026-11-18T00:00:00.000Z'),
    },
    {
      id: 'seed_case_3',
      referenceNumber: 'KO-CASE-9003',
      clientId: 'seed_client_3',
      type: 'BTL' as const,
      stage: 'RESEARCH' as const,
      propertyValue: 300000,
      loanAmount: 210000,
      ltv: 70,
      termYears: 25,
      selectedLender: 'BM Solutions',
      selectedProduct: 'BTL 5 Yr Fixed',
      selectedRate: 4.85,
      selectedFee: 1995,
      comparisonNote:
        'Single specialist BTL lender suitable given day-rate contractor history under 12 months.',
    },
    {
      id: 'seed_case_4',
      referenceNumber: 'seed_client_4',
      clientId: 'seed_client_4',
      type: 'PRODUCT_TRANSFER' as const,
      stage: 'COMPLETION' as const,
      propertyValue: 360000,
      loanAmount: 270000,
      ltv: 75,
      termYears: 22,
      selectedLender: 'Barclays Bank',
      selectedProduct: 'Existing Customer 2 Yr Reward Fixed',
      selectedRate: 4.12,
      selectedFee: 0,
      existingProduct: {
        lenderName: 'Barclays Bank',
        productName: '2 Yr Fixed 2024',
        rateType: 'Fixed',
        currentRate: 5.29,
        rateEndsAt: '2026-12-31T00:00:00.000Z',
        monthlyPayment: 1624,
        outstandingBalance: 270000,
        remainingTermMonths: 264,
      },
      completionAt: new Date('2026-11-28T00:00:00.000Z'),
    },
    {
      id: 'seed_case_5',
      referenceNumber: 'KO-CASE-9005',
      clientId: 'seed_client_5',
      type: 'FURTHER_ADVANCE' as const,
      stage: 'FACT_FIND' as const,
      propertyValue: 390000,
      loanAmount: 150000,
      ltv: 38.5,
      termYears: 15,
    },
    {
      id: 'seed_case_6',
      referenceNumber: 'KO-CASE-9006',
      clientId: 'seed_client_6',
      type: 'PURCHASE' as const,
      stage: 'ENQUIRY' as const,
      propertyValue: 680000,
      loanAmount: 510000,
      ltv: 75,
      termYears: 30,
    },
  ];

  for (const c of casesSeed) {
    await prisma.case.upsert({
      where: { orgId_referenceNumber: { orgId: org.id, referenceNumber: c.referenceNumber } },
      update: {
        stage: c.stage,
        selectedLender: c.selectedLender ?? null,
        selectedProduct: c.selectedProduct ?? null,
        comparisonNote: c.comparisonNote ?? null,
        existingProduct: c.existingProduct ?? Prisma.JsonNull,
        assignedAdviserId: adviserUser.id,
      },
      create: {
        ...c,
        orgId: org.id,
        assignedAdviserId: adviserUser.id,
      },
    });
  }

  // ── ProtectionPolicy fixtures (PRD-21 B-DB-4) ─────────────────────────────
  const protectionSeed = [
    {
      id: 'seed_prot_1',
      clientId: 'seed_client_1',
      caseId: 'seed_case_1',
      type: 'LIFE' as const,
      provider: 'Legal & General',
      policyNumber: 'LG-991042',
      coverAmount: 250000,
      monthlyPremium: 32,
      termYears: 25,
      status: 'IN_FORCE' as const,
      businessDoneAt: new Date('2026-11-16T00:00:00.000Z'),
      notes: 'Decreasing term life matching mortgage balance.',
    },
    {
      id: 'seed_prot_2',
      clientId: 'seed_client_2',
      caseId: 'seed_case_2',
      type: 'INCOME_PROTECTION' as const,
      provider: 'Aviva',
      policyNumber: 'AV-442190',
      coverAmount: 3500,
      monthlyPremium: 58.5,
      termYears: 20,
      status: 'APPLIED' as const,
      notes: '13-week deferred period.',
    },
    {
      id: 'seed_prot_3',
      clientId: 'seed_client_3',
      caseId: 'seed_case_3',
      type: 'CRITICAL_ILLNESS' as const,
      provider: 'Royal London',
      coverAmount: 100000,
      monthlyPremium: 44,
      termYears: 20,
      status: 'QUOTED' as const,
    },
    {
      id: 'seed_prot_4',
      clientId: 'seed_client_4',
      caseId: 'seed_case_4',
      type: 'LIFE_AND_CI' as const,
      provider: 'Zurich',
      policyNumber: 'ZU-778201',
      coverAmount: 270000,
      monthlyPremium: 79.25,
      termYears: 22,
      status: 'IN_FORCE' as const,
      businessDoneAt: new Date('2026-11-28T00:00:00.000Z'),
    },
    {
      id: 'seed_prot_5',
      clientId: 'seed_client_6',
      caseId: 'seed_case_6',
      type: 'OTHER' as const,
      otherTypeName: 'Family Income Benefit',
      provider: 'Vitality',
      coverAmount: 30000,
      monthlyPremium: 27.5,
      termYears: 18,
      status: 'DECLINED' as const,
      notes: 'Client declined personal cover quote; revisit prior to DIP.',
    },
  ];

  for (const p of protectionSeed) {
    await prisma.protectionPolicy.upsert({
      where: { id: p.id },
      update: {
        status: p.status,
        coverAmount: p.coverAmount,
        monthlyPremium: p.monthlyPremium,
        assignedMemberId: adviserMember.id,
      },
      create: {
        ...p,
        orgId: org.id,
        assignedMemberId: adviserMember.id,
      },
    });
  }

  // ── CaseFee fixtures across >= 5 cases (PRD-22 B-DB-4) ────────────────────
  // Covers BROKER_FEE & PROC_FEE, FIXED & PERCENT_OF_LOAN, and all 4 FeeStatus values.
  const feesSeed = [
    {
      id: 'seed_fee_1',
      caseId: 'seed_case_1',
      feeKind: 'BROKER_FEE' as const,
      payer: 'CLIENT' as const,
      basis: 'FIXED' as const,
      amountExpected: new Prisma.Decimal('495.00'),
      status: 'RECEIVED' as const,
      amountReceived: new Prisma.Decimal('495.00'),
      receivedAt: new Date('2026-11-05T00:00:00.000Z'),
      dueAt: new Date('2026-11-05T00:00:00.000Z'),
      reference: 'INV-9001-BF',
      notes: 'Paid upfront at application.',
    },
    {
      id: 'seed_fee_2',
      caseId: 'seed_case_1',
      feeKind: 'PROC_FEE' as const,
      payer: 'LENDER' as const,
      basis: 'PERCENT_OF_LOAN' as const,
      percent: new Prisma.Decimal('0.3500'),
      amountExpected: new Prisma.Decimal('1102.50'), // 0.35% of 315,000
      status: 'NOT_RECEIVED' as const,
      amountReceived: new Prisma.Decimal('0.00'),
      dueAt: new Date('2026-12-20T00:00:00.000Z'),
      reference: 'PROC-NW-9001',
    },
    {
      id: 'seed_fee_3',
      caseId: 'seed_case_2',
      feeKind: 'BROKER_FEE' as const,
      payer: 'CLIENT' as const,
      basis: 'FIXED' as const,
      amountExpected: new Prisma.Decimal('695.00'),
      status: 'PARTIALLY_RECEIVED' as const,
      amountReceived: new Prisma.Decimal('350.00'),
      receivedAt: new Date('2026-11-12T00:00:00.000Z'),
      dueAt: new Date('2026-12-10T00:00:00.000Z'),
      reference: 'INV-9002-BF',
      notes: '50% deposit received; remainder due on offer.',
    },
    {
      id: 'seed_fee_4',
      caseId: 'seed_case_3',
      feeKind: 'BROKER_FEE' as const,
      payer: 'CLIENT' as const,
      basis: 'FIXED' as const,
      amountExpected: new Prisma.Decimal('595.00'),
      status: 'WRITTEN_OFF' as const,
      amountReceived: new Prisma.Decimal('0.00'),
      dueAt: new Date('2026-10-20T00:00:00.000Z'),
      reference: 'INV-9003-WO',
      notes: 'Fee waived as repeat portfolio landlord goodwill.',
    },
    {
      id: 'seed_fee_5',
      caseId: 'seed_case_4',
      feeKind: 'PROC_FEE' as const,
      payer: 'LENDER' as const,
      basis: 'PERCENT_OF_LOAN' as const,
      percent: new Prisma.Decimal('0.3500'),
      amountExpected: new Prisma.Decimal('945.00'), // 0.35% of 270,000 (PRD-22 AC-4)
      status: 'RECEIVED' as const,
      amountReceived: new Prisma.Decimal('945.00'),
      receivedAt: new Date('2026-11-28T00:00:00.000Z'),
      dueAt: new Date('2026-11-28T00:00:00.000Z'),
      reference: 'PROC-BAR-9004',
    },
    {
      id: 'seed_fee_6',
      caseId: 'seed_case_5',
      feeKind: 'BROKER_FEE' as const,
      payer: 'CLIENT' as const,
      basis: 'FIXED' as const,
      amountExpected: new Prisma.Decimal('395.00'),
      status: 'NOT_RECEIVED' as const,
      amountReceived: new Prisma.Decimal('0.00'),
      dueAt: new Date('2026-11-25T00:00:00.000Z'), // Intentionally overdue fixture
      reference: 'INV-9005-BF',
    },
    {
      id: 'seed_fee_7',
      caseId: 'seed_case_6',
      feeKind: 'BROKER_FEE' as const,
      payer: 'CLIENT' as const,
      basis: 'FIXED' as const,
      amountExpected: new Prisma.Decimal('795.00'),
      status: 'PARTIALLY_RECEIVED' as const,
      amountReceived: new Prisma.Decimal('200.00'),
      receivedAt: new Date('2026-11-20T00:00:00.000Z'),
      dueAt: new Date('2027-01-15T00:00:00.000Z'),
      reference: 'INV-9006-BF',
    },
  ];

  for (const fee of feesSeed) {
    await prisma.caseFee.upsert({
      where: { id: fee.id },
      update: {
        amountExpected: fee.amountExpected,
        amountReceived: fee.amountReceived,
        status: fee.status,
      },
      create: {
        ...fee,
        orgId: org.id,
        createdBy: adviserUser.id,
      },
    });
  }

  // ── ExistingMortgage fixtures at 0 / 30 / 90 / 180 / 365 days (PRD-24 B24-7) ──
  const now = new Date();
  const utcPlusDays = (days: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));

  const existingMortgagesSeed = [
    {
      id: 'seed_em_0d',
      clientId: 'seed_client_1',
      lenderOtherName: 'Nationwide',
      productName: '2 Yr Fix 4.89%',
      rateType: 'FIXED' as const,
      currentRate: 4.89,
      balance: new Prisma.Decimal('290000.00'),
      monthlyPayment: new Prisma.Decimal('1540.00'),
      rateEndsAt: utcPlusDays(0),
      source: 'MANUAL' as const,
      workflowStatus: 'NOT_CONTACTED' as const,
    },
    {
      id: 'seed_em_30d',
      clientId: 'seed_client_2',
      lenderOtherName: 'Halifax',
      productName: '5 Yr Fix 4.25%',
      rateType: 'FIXED' as const,
      currentRate: 4.25,
      balance: new Prisma.Decimal('325000.00'),
      monthlyPayment: new Prisma.Decimal('1710.00'),
      rateEndsAt: utcPlusDays(30),
      source: 'FACT_FIND' as const,
      workflowStatus: 'NOT_CONTACTED' as const,
    },
    {
      id: 'seed_em_90d',
      clientId: 'seed_client_3',
      lenderOtherName: 'Barclays',
      productName: '2 Yr Tracker',
      rateType: 'TRACKER' as const,
      currentRate: 5.15,
      balance: new Prisma.Decimal('210000.00'),
      monthlyPayment: new Prisma.Decimal('1195.00'),
      rateEndsAt: utcPlusDays(90),
      source: 'MANUAL' as const,
      workflowStatus: 'CONTACTED' as const,
    },
    {
      id: 'seed_em_180d',
      clientId: 'seed_client_4',
      lenderOtherName: 'Santander',
      productName: '3 Yr Fix 4.65%',
      rateType: 'FIXED' as const,
      currentRate: 4.65,
      balance: new Prisma.Decimal('185000.00'),
      monthlyPayment: new Prisma.Decimal('990.00'),
      rateEndsAt: utcPlusDays(180),
      source: 'CASE_COMPLETION' as const,
      sourceCaseId: 'seed_case_4',
      workflowStatus: 'NOT_CONTACTED' as const,
    },
    {
      id: 'seed_em_365d',
      clientId: 'seed_client_6',
      lenderOtherName: 'HSBC',
      productName: '5 Yr Fix 3.99%',
      rateType: 'FIXED' as const,
      currentRate: 3.99,
      balance: new Prisma.Decimal('410000.00'),
      monthlyPayment: new Prisma.Decimal('2120.00'),
      rateEndsAt: utcPlusDays(365),
      source: 'MANUAL' as const,
      workflowStatus: 'NOT_CONTACTED' as const,
    },
  ];

  for (const em of existingMortgagesSeed) {
    await prisma.existingMortgage.upsert({
      where: { id: em.id },
      update: {
        rateEndsAt: em.rateEndsAt,
        currentRate: em.currentRate,
        balance: em.balance,
        monthlyPayment: em.monthlyPayment,
        workflowStatus: em.workflowStatus,
      },
      create: {
        ...em,
        orgId: org.id,
      },
    });
  }

  console.log('✅ Seed complete (KO Financials org, 6 clients, 6 cases, 5 protection policies, 7 case fees, 5 existing mortgages).');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
