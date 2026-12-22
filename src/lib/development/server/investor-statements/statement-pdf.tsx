import * as React from "react";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { PdfBrandFooter, PdfBrandHeader } from "@/lib/branding/pdf-brand";
import type { OrgBrand } from "@/lib/branding/branding-pure";
import {
  fmtMinorUsd,
  type InvestorStatement,
  type WithholdingSummary,
} from "./statement-pure";

/**
 * Investor capital-account statement + withholding summary PDF (React-PDF,
 * same token style as the invoice / owner-statement templates). All numbers
 * arrive pre-computed from statement-pure; this file only lays them out.
 */

const c = { ink: "#0F1110", ink2: "#4A4A46", ink3: "#7A7670", line: "#E4DCCE", accent: "#0E3B2E", warn: "#A06A1A" };
const s = StyleSheet.create({
  page: { padding: 36, fontFamily: "Helvetica", fontSize: 9, color: c.ink },
  band: { backgroundColor: c.accent, height: 5, marginBottom: 16 },
  h1: { fontSize: 17, fontFamily: "Helvetica-Bold" },
  sub: { color: c.ink2, marginTop: 3 },
  h2: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 16, marginBottom: 5 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: c.line, paddingVertical: 3 },
  head: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.ink, paddingVertical: 3, fontFamily: "Helvetica-Bold" },
  strong: { fontFamily: "Helvetica-Bold" },
  note: { marginTop: 14, padding: 8, borderWidth: 0.5, borderColor: c.warn, color: c.warn, lineHeight: 1.4 },
  foot: { position: "absolute", bottom: 20, left: 36, right: 36, fontSize: 7.5, color: c.ink3 },
});
const R = { textAlign: "right" as const };

export interface StatementPdfData {
  organizationName: string;
  /** White-label brand of the statement org (omit = default). */
  brand?: OrgBrand | null;
  investorName: string;
  investorCode: string;
  taxResidency: string | null;
  statement: InvestorStatement;
  withholding: WithholdingSummary;
  generatedAt: string;
}

function Money({ v, bold }: { v: bigint; bold?: boolean }) {
  return <Text style={[R, bold ? s.strong : {}]}>{fmtMinorUsd(v)}</Text>;
}

export function InvestorStatementPdf({ data }: { data: StatementPdfData }) {
  const { statement: st, withholding: wh } = data;
  const distCash = st.total.totals
    .filter((t) => t.category === "return_of_capital" || t.category === "profit_distribution")
    .reduce((a, t) => a + t.amount, BigInt(0));
  return (
    <Document title={`Capital account statement ${data.investorCode} ${st.from} to ${st.to}`}>
      <Page size="A4" style={s.page}>
        <PdfBrandHeader brand={data.brand} />
        <View style={s.band} />
        <Text style={s.h1}>Capital account statement</Text>
        <Text style={s.sub}>
          {data.investorName} ({data.investorCode}) · {data.organizationName}
        </Text>
        <Text style={s.sub}>Period {st.from} to {st.to} · all amounts USD</Text>

        <Text style={s.h2}>Summary (all projects)</Text>
        <View style={s.row}><Text style={{ flex: 3 }}>Opening wallet balance</Text><View style={{ flex: 1 }}><Money v={st.total.openingBalance} /></View></View>
        {st.total.totals.map((t) => (
          <View key={t.category} style={s.row}>
            <Text style={{ flex: 3 }}>{t.label} ({t.count})</Text>
            <View style={{ flex: 1 }}><Money v={t.cashEffect} /></View>
          </View>
        ))}
        <View style={s.row}><Text style={[{ flex: 3 }, s.strong]}>Closing wallet balance</Text><View style={{ flex: 1 }}><Money v={st.total.closingBalance} bold /></View></View>
        <Text style={{ marginTop: 6, color: c.ink2 }}>
          Cumulative to {st.to}: capital paid in {fmtMinorUsd(st.total.cumulativeAtClose.contributed)} · returned {fmtMinorUsd(st.total.cumulativeAtClose.returned)} · profit distributed {fmtMinorUsd(st.total.cumulativeAtClose.profit)} · withdrawn {fmtMinorUsd(st.total.cumulativeAtClose.withdrawn)} · unreturned capital {fmtMinorUsd(st.total.cumulativeAtClose.unreturnedCapital)}.
        </Text>
        <Text style={{ marginTop: 4, color: c.ink3 }}>
          Fees: no fees are modelled in the capital-account ledger, so none are shown. Wallet balance = available + hold + cash bucket (the same basis as the capital account).
        </Text>

        {st.sections.map((sec) => (
          <View key={sec.key} wrap>
            <Text style={s.h2}>{sec.title} ({sec.commitmentCodes.join(", ")})</Text>
            <View style={s.head}>
              <Text style={{ flex: 1.2 }}>Date</Text>
              <Text style={{ flex: 3 }}>Entry</Text>
              <Text style={[{ flex: 1.2 }, R]}>Balance effect</Text>
            </View>
            <View style={s.row}><Text style={{ flex: 1.2 }}>{st.from}</Text><Text style={{ flex: 3 }}>Opening balance</Text><View style={{ flex: 1.2 }}><Money v={sec.openingBalance} /></View></View>
            {sec.lines.map((l) => (
              <View key={l.key} style={s.row} wrap={false}>
                <Text style={{ flex: 1.2 }}>{l.date}</Text>
                <Text style={{ flex: 3 }}>{l.description}{l.cashEffect === BigInt(0) && l.category !== "hold" ? " (non-cash bucket)" : ""}</Text>
                <View style={{ flex: 1.2 }}><Money v={l.cashEffect} /></View>
              </View>
            ))}
            <View style={s.row}><Text style={{ flex: 1.2 }}>{st.to}</Text><Text style={[{ flex: 3 }, s.strong]}>Closing balance</Text><View style={{ flex: 1.2 }}><Money v={sec.closingBalance} bold /></View></View>
          </View>
        ))}
        {st.sections.length === 0 ? <Text style={{ marginTop: 10 }}>No wallets or capital-account activity recorded for this investor.</Text> : null}

        <Text style={s.h2}>Withholding summary {st.from.slice(0, 4) === st.to.slice(0, 4) ? st.from.slice(0, 4) : `${st.from} to ${st.to}`}</Text>
        <Text style={{ color: c.ink2, marginBottom: 4 }}>Distributions credited in period (return of capital + profit): {fmtMinorUsd(distCash)}</Text>
        {wh.groups.length === 0 ? (
          <Text>No withholding is recorded in the tax register against this investor for the period. This reflects recorded data only, not a determination that no tax applies.</Text>
        ) : (
          <View>
            <View style={s.head}>
              <Text style={{ flex: 2.4 }}>Tax type (as recorded)</Text>
              <Text style={[{ flex: 0.9 }, R]}>Rate</Text>
              <Text style={[{ flex: 1.3 }, R]}>Gross</Text>
              <Text style={[{ flex: 1.3 }, R]}>Withheld</Text>
              <Text style={[{ flex: 1.3 }, R]}>Net</Text>
            </View>
            {wh.groups.map((g) => (
              <View key={g.taxTypeName} style={s.row}>
                <Text style={{ flex: 2.4 }}>{g.taxTypeName} ({g.count})</Text>
                <Text style={[{ flex: 0.9 }, R]}>{Number(g.ratePercent).toFixed(2)}%</Text>
                <View style={{ flex: 1.3 }}><Money v={g.grossUsdMinor} /></View>
                <View style={{ flex: 1.3 }}><Money v={g.withheldUsdMinor} /></View>
                <View style={{ flex: 1.3 }}><Money v={g.netUsdMinor} /></View>
              </View>
            ))}
            <View style={s.row}>
              <Text style={[{ flex: 3.3 }, s.strong]}>Total</Text>
              <View style={{ flex: 1.3 }}><Money v={wh.grossUsdMinor} bold /></View>
              <View style={{ flex: 1.3 }}><Money v={wh.withheldUsdMinor} bold /></View>
              <View style={{ flex: 1.3 }}><Money v={wh.netUsdMinor} bold /></View>
            </View>
            {wh.rows.map((r) => (
              <View key={r.id} style={s.row} wrap={false}>
                <Text style={{ flex: 1.2 }}>{r.date}</Text>
                <Text style={{ flex: 3 }}>{r.code} · {r.description}</Text>
                <View style={{ flex: 1.2 }}><Money v={r.withheldUsdMinor} /></View>
              </View>
            ))}
          </View>
        )}
        <Text style={s.note}>
          This is a summary prepared from the withholding register of {data.organizationName}. It is NOT an official DJP / e-Bupot bukti potong and carries no e-Bupot number. Rates and tax types are shown as recorded; no tax law is applied here. Please consult your tax adviser for filing.
        </Text>
        <Text style={s.foot} fixed>
          Generated {data.generatedAt} · {data.investorCode} · read-only report derived from the capital-account ledger
        </Text>
        <PdfBrandFooter brand={data.brand} />
      </Page>
    </Document>
  );
}
