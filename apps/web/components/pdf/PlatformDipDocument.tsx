import React from 'react';
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import { KO_FIRM_DEFAULTS, type PlatformDipSnapshot } from '@/lib/documents/dip-content';

const styles = StyleSheet.create({
  page: {
    paddingTop: 32,
    paddingBottom: 36,
    paddingHorizontal: 38,
    fontFamily: 'Helvetica',
    fontSize: 9.5,
    color: '#1A1E2E',
    lineHeight: 1.4,
  },
  header: {
    borderBottomWidth: 2,
    borderBottomColor: '#2B4C7E',
    paddingBottom: 10,
    marginBottom: 14,
  },
  brand: {
    fontSize: 13,
    fontFamily: 'Helvetica-Bold',
    color: '#2B4C7E',
    letterSpacing: 0.8,
  },
  title: {
    fontSize: 17,
    fontFamily: 'Helvetica-Bold',
    marginTop: 6,
    color: '#111827',
  },
  subtitle: {
    fontSize: 9.5,
    color: '#4B5568',
    marginTop: 2,
  },
  noticeBox: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#D97706',
    padding: 8,
    marginBottom: 14,
  },
  noticeText: {
    fontSize: 8.8,
    color: '#78350F',
    fontFamily: 'Helvetica-Bold',
  },
  sectionHeading: {
    fontSize: 10.5,
    fontFamily: 'Helvetica-Bold',
    color: '#2B4C7E',
    marginTop: 10,
    marginBottom: 5,
    borderBottomWidth: 0.5,
    borderBottomColor: '#CBD5E1',
    paddingBottom: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2.5,
    borderBottomWidth: 0.3,
    borderBottomColor: '#E2E8F0',
  },
  rowLabel: {
    color: '#475569',
    width: '54%',
  },
  rowValue: {
    fontFamily: 'Helvetica-Bold',
    width: '44%',
    textAlign: 'right',
    color: '#0F172A',
  },
  bullet: {
    fontSize: 8.5,
    color: '#334155',
    marginBottom: 4,
  },
  signOff: {
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: 0.8,
    borderTopColor: '#CBD5E1',
  },
  footer: {
    marginTop: 14,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#94A3B8',
    fontSize: 7.8,
    color: '#475569',
    lineHeight: 1.35,
  },
  warning: {
    marginTop: 6,
    fontSize: 8.2,
    fontFamily: 'Helvetica-Bold',
    color: '#1E293B',
  },
});

function gbp(value: number): string {
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    maximumFractionDigits: 2,
  }).format(value);
}

export function PlatformDipDocument({ snapshot }: { snapshot: PlatformDipSnapshot }) {
  const summaryRows: Array<[string, string]> = [
    ['Applicant(s)', snapshot.applicantNames.join(' & ')],
    ['Case Reference', snapshot.referenceNumber],
    ['Date Issued', snapshot.issuedDate],
    ['Valid Until', `${snapshot.expiresDate} (${snapshot.validityDays} days)`],
    ['Assessed Firm / Adviser', `${snapshot.firmName} · ${snapshot.adviser.name}`],
  ];

  const figureRows: Array<[string, string]> = [
    ['Estimated Property Value', gbp(snapshot.inputs.propertyValue)],
    ['Requested Loan Amount', gbp(snapshot.inputs.loanAmount)],
    ['Loan-to-Value (LTV)', `${snapshot.outputs.ltvPct.toFixed(2)}%`],
    ['Mortgage Term', `${snapshot.inputs.termYears} years`],
    [
      snapshot.isJoint ? 'Assessed Combined Gross Income' : 'Assessed Gross Annual Income',
      gbp(snapshot.inputs.combinedIncome),
    ],
    ['Committed Monthly Outgoings', gbp(snapshot.inputs.monthlyCommitments)],
    ['Income Multiple Applied', `${snapshot.inputs.incomeMultiple}x`],
    ['Loan-to-Income Ratio', `${snapshot.outputs.loanToIncomeRatio.toFixed(2)}x`],
    ['Indicative Maximum Borrowing', gbp(snapshot.outputs.indicativeMaxBorrowing)],
    [
      'Assumed Rate (Indicative)',
      `${snapshot.inputs.assumedRatePct.toFixed(2)}% (${snapshot.inputs.rateSourceLabel}, as of ${snapshot.inputs.rateAsOfDate})`,
    ],
    ['Indicative Monthly Repayment', `${gbp(snapshot.outputs.indicativeMonthlyPayment)} / month`],
  ];

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.brand}>{snapshot.firmName.toUpperCase()}</Text>
          <Text style={styles.title}>Decision in Principle</Text>
          <Text style={styles.subtitle}>
            Indicative Borrowing Assessment (Platform Assessment Only)
          </Text>
        </View>

        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            Platform DIP — Not a lender Agreement in Principle (AIP). No mortgage application,
            credit search, or lender submission has been performed.
          </Text>
        </View>

        <Text style={styles.sectionHeading}>Assessment Details</Text>
        {summaryRows.map(([label, value]) => (
          <View key={label} style={styles.row}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>{value}</Text>
          </View>
        ))}

        <Text style={styles.sectionHeading}>Indicative Borrowing & Property Figures</Text>
        {figureRows.map(([label, value]) => (
          <View key={label} style={styles.row}>
            <Text style={styles.rowLabel}>{label}</Text>
            <Text style={styles.rowValue}>{value}</Text>
          </View>
        ))}

        <Text style={styles.sectionHeading}>Assumptions & Important Information</Text>
        {snapshot.disclaimers.map((line, index) => (
          <Text key={index} style={styles.bullet}>
            • {line}
          </Text>
        ))}

        <View style={styles.signOff}>
          <Text>
            For further information, please contact {snapshot.adviser.name} on{' '}
            {snapshot.adviser.email} or {snapshot.adviser.phone}.
          </Text>
          <Text style={{ marginTop: 6 }}>
            Signature: {snapshot.adviser.name}   ·   Date: {snapshot.issuedDate}
          </Text>
        </View>

        <View style={styles.footer}>
          <Text>
            {KO_FIRM_DEFAULTS.tradingAddress} · Tel: {KO_FIRM_DEFAULTS.phone} /{' '}
            {KO_FIRM_DEFAULTS.mobile} · {KO_FIRM_DEFAULTS.website}
          </Text>
          <Text>
            {KO_FIRM_DEFAULTS.firmName} is directly authorised and regulated by the Financial
            Conduct Authority (FCA) under firm reference number (FRN) {KO_FIRM_DEFAULTS.frn}.
            Incorporated in England & Wales, company registration number{' '}
            {KO_FIRM_DEFAULTS.companyNumber}. Registered address:{' '}
            {KO_FIRM_DEFAULTS.registeredAddress}.
          </Text>
          <Text style={styles.warning}>{KO_FIRM_DEFAULTS.statutoryWarning}</Text>
        </View>
      </Page>
    </Document>
  );
}
