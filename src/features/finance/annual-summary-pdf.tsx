import "server-only";

import * as React from "react";
import { Document, Page, View, Text, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { PdfBrandFooter, PdfBrandHeader } from "@/lib/branding/pdf-brand";
import { getOrgBranding } from "@/lib/branding/branding-queries";
import { formatMoneyMinor } from "@/lib/money";
import { MONTH_NAMES, type AnnualBlock, type AnnualSummary, type MonthTotals } from "./annual-summary-pure";

const s = StyleSheet.create({
  page: { padding: 32, fontSize: 8, fontFamily: "Helvetica", color: "#1f1d1a" },
  h1: { fontSize: 16, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  sub: { fontSize: 9, color: "#4a4a46", marginBottom: 4 },
  note: { fontSize: 7.5, color: "#7a716a", marginBottom: 12 },
  h2: { fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 4 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#ece6dc", paddingVertical: 3 },
  head: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#1f1d1a", paddingBottom: 3 },
  tot: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#1f1d1a", paddingTop: 3, fontFamily: "Helvetica-Bold" },
  c0: { width: 36 },
  c: { flex: 1, textAlign: "right" },
});

const COLS: { label: string; get: (m: MonthTotals) => bigint | number }[] = [
  { label: "Gross revenue", get: (m) => m.grossRevenueMinor },
  { label: "Fees + mgmt", get: (m) => m.feesMinor },
  { label: "Expenses", get: (m) => m.expensesMinor },
  { label: "Taxes", get: (m) => m.taxesMinor },
  { label: "Reserves", get: (m) => m.reservesMinor },
  { label: "Other", get: (m) => m.otherDeductionsMinor },
  { label: "Net to owner", get: (m) => m.netToOwnerMinor },
  { label: "Paid out", get: (m) => m.payoutsPaidMinor },
  { label: "Held (dispute)", get: (m) => m.heldDisputedMinor },
];

function Table({ block, currency }: { block: AnnualBlock; currency: string }) {
  const cell = (v: bigint | number) => (typeof v === "bigint" ? formatMoneyMinor(v, currency) : String(v));
  return (
    <View>
      <View style={s.head}>
        <Text style={s.c0}>Month</Text>
        {COLS.map((c) => (
          <Text key={c.label} style={s.c}>{c.label}</Text>
        ))}
      </View>
      {block.months.map((m) => (
        <View key={m.month} style={s.row}>
          <Text style={s.c0}>{MONTH_NAMES[m.month - 1]}</Text>
          {COLS.map((c) => (
            <Text key={c.label} style={s.c}>{m.statementCount ? cell(c.get(m)) : "-"}</Text>
          ))}
        </View>
      ))}
      <View style={s.tot}>
        <Text style={s.c0}>Total</Text>
        {COLS.map((c) => (
          <Text key={c.label} style={s.c}>{cell(c.get(block.totals))}</Text>
        ))}
      </View>
    </View>
  );
}

export async function renderAnnualSummaryPdf(input: {
  organizationName: string;
  /** Trusted org id (callers pass the org they already scoped by). */
  organizationId?: string;
  ownerName: string;
  summary: AnnualSummary;
}): Promise<Buffer> {
  const { summary } = input;
  const brand = await getOrgBranding(input.organizationId);
  const doc = (
    <Document>
      <Page size="A4" orientation="landscape" style={s.page}>
        <PdfBrandHeader brand={brand} />
        <Text style={s.h1}>{summary.year} annual summary of monthly statements</Text>
        <Text style={s.sub}>{input.ownerName} · {input.organizationName}</Text>
        <Text style={s.note}>
          Sum of this owner&apos;s approved/paid monthly statements for {summary.year}. This is an
          informational roll-up, not a tax filing or tax document. Amounts per currency are never mixed.
        </Text>
        {summary.currencies.length === 0 && <Text>No approved or paid statements for {summary.year}.</Text>}
        {summary.currencies.map((c) => (
          <View key={c.currency} wrap={false}>
            <Text style={s.h2}>All villas · {c.currency}</Text>
            <Table block={c} currency={c.currency} />
            {c.villas.length > 1 &&
              c.villas.map((v) => (
                <View key={v.villaId ?? "none"}>
                  <Text style={s.h2}>{v.villaLabel} · {c.currency}</Text>
                  <Table block={v} currency={c.currency} />
                </View>
              ))}
          </View>
        ))}
        <PdfBrandFooter brand={brand} />
      </Page>
    </Document>
  );
  return renderToBuffer(doc);
}
