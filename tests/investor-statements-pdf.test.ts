import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { InvestorStatementPdf } from "../src/lib/development/server/investor-statements/statement-pdf";
import {
  buildInvestorStatement,
  legacyEntry,
  summarizeWithholding,
} from "../src/lib/development/server/investor-statements/statement-pure";

const wallet = { walletId: "w1", commitmentId: "c1", commitmentCode: "C1", projectId: "p1", projectName: "Alpha" };
const entries = [
  legacyEntry({ id: "t1", walletId: "w1", transactionType: "drawdown_received", amountUsdMinor: BigInt(1_000_000), description: null, occurredAt: new Date("2026-02-01T04:00:00Z"), distributionId: null }),
  legacyEntry({ id: "t2", walletId: "w1", transactionType: "profit_distribution", amountUsdMinor: BigInt(50_000), description: null, occurredAt: new Date("2026-05-01T04:00:00Z"), distributionId: "d" }),
];

async function render(withRows: boolean, year: string): Promise<Buffer> {
  const statement = buildInvestorStatement(withRows ? entries : [], withRows ? [wallet] : [], `${year}-01-01`, `${year}-12-31`);
  const withholding = summarizeWithholding(
    withRows
      ? [{ id: "a", date: `${year}-05-02`, code: "T1", description: "Payout", taxTypeId: "k", taxTypeName: "PPh 23", ratePercent: "2.0000", grossUsdMinor: BigInt(50_000), withheldUsdMinor: BigInt(1_000), relatedDistributionId: null }]
      : [],
    `${year}-01-01`, `${year}-12-31`,
  );
  const el = React.createElement(InvestorStatementPdf, {
    data: { organizationName: "Org", investorName: "Jane", investorCode: "I1", taxResidency: null, statement, withholding, generatedAt: "now" },
  }) as React.ReactElement<DocumentProps>;
  return renderToBuffer(el);
}

test("statement PDF renders with data", async () => {
  const buf = await render(true, "2026");
  assert.equal(buf.subarray(0, 4).toString(), "%PDF");
  assert.ok(buf.length > 1500);
});

test("statement PDF renders for an empty year", async () => {
  const buf = await render(false, "2030");
  assert.equal(buf.subarray(0, 4).toString(), "%PDF");
});
