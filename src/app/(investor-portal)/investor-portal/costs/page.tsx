import { redirect } from "next/navigation";
import { SectionHeading, Card } from "@/components/dashboard/primitives";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { getInvestorProjectCosts } from "@/features/investor-portal/investor-costs";

export const metadata = { title: "Project costs" };
export const dynamic = "force-dynamic";

function usd(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const dollars = Number(abs / 100n);
  return `${neg ? "−" : ""}$${dollars.toLocaleString("en-US")}`;
}

function money(minor: bigint, currency: string): string {
  const scale = currency === "USDT" ? 1_000_000 : 100;
  const major = Number(minor) / scale;
  return `${major.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card style={{ padding: 16 }}>
      <div className="label" style={{ fontSize: 10 }}>
        {label}
      </div>
      <div className="display tabular-nums" style={{ fontSize: 22, marginTop: 6 }}>
        {value}
      </div>
    </Card>
  );
}

export default async function InvestorCostsPage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/dashboard/investors");
  const projects = await getInvestorProjectCosts({
    investorId: ctx.investorId,
    organizationId: ctx.organizationId,
  }).catch(() => []);

  return (
    <div className="flex flex-col gap-10">
      <SectionHeading
        eyebrow="Investor portal · costs"
        title="Project costs"
        subtitle="Every cost booked to the projects you've committed capital to: budget, open purchase orders and actual spend by category, plus each payment. Amounts in USD at the exchange rate on the payment date."
      />
      {projects.length === 0 ? (
        <Card style={{ padding: 24 }}>
          <p style={{ fontSize: 14, color: "var(--ink-3)", fontStyle: "italic", margin: 0 }}>
            No projects yet. Costs appear here once your capital commitment is linked to a project.
          </p>
        </Card>
      ) : (
        projects.map((p) => {
          const remaining = p.totals.budgeted - p.totals.actual - p.totals.committed;
          return (
            <section key={p.projectId} className="flex flex-col gap-4">
              <h2 className="display" style={{ fontSize: 22, margin: 0, fontWeight: 500 }}>
                {p.projectName}
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Kpi label="Budget" value={usd(p.totals.budgeted)} />
                <Kpi label="Spent" value={usd(p.totals.actual)} />
                <Kpi label="Committed (open POs)" value={usd(p.totals.committed)} />
                <Kpi label="Remaining budget" value={usd(remaining)} />
              </div>

              <div className="label">By category</div>
              {p.categories.length === 0 ? (
                <Card style={{ padding: 16 }}>
                  <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>
                    No budget or costs recorded yet.
                  </p>
                </Card>
              ) : (
                <Table>
                  <THead>
                    <TR>
                      <TH>Category</TH>
                      <TH className="text-right">Budget</TH>
                      <TH className="text-right">Spent</TH>
                      <TH className="text-right">Committed</TH>
                      <TH className="text-right">Spent vs budget</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {p.categories.map((c) => (
                      <TR key={c.categoryCode}>
                        <TD className="font-medium">{c.categoryName}</TD>
                        <TD className="text-right tabular-nums">{usd(c.budgetedUsdMinor)}</TD>
                        <TD className="text-right tabular-nums">{usd(c.actualUsdMinor)}</TD>
                        <TD className="text-right tabular-nums">{usd(c.committedUsdMinor)}</TD>
                        <TD className="text-right tabular-nums">
                          {c.budgetedUsdMinor > 0n
                            ? `${(Number((c.actualUsdMinor * 1000n) / c.budgetedUsdMinor) / 10).toFixed(1)}%`
                            : "—"}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}

              <div className="label">Payments</div>
              {p.transactions.length === 0 ? (
                <Card style={{ padding: 16 }}>
                  <p style={{ fontSize: 13, color: "var(--ink-3)", margin: 0 }}>
                    No payments recorded yet.
                  </p>
                </Card>
              ) : (
                <Table>
                  <THead>
                    <TR>
                      <TH>Date</TH>
                      <TH>Category</TH>
                      <TH>Paid to</TH>
                      <TH>Description</TH>
                      <TH className="text-right">Amount</TH>
                      <TH className="text-right">USD</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {p.transactions.map((t) => (
                      <TR key={t.id}>
                        <TD className="font-mono text-sm">{t.date}</TD>
                        <TD>{t.categoryName ?? "—"}</TD>
                        <TD>{t.counterparty ?? "—"}</TD>
                        <TD>{t.description}</TD>
                        <TD className="text-right tabular-nums">{money(t.amountMinor, t.currency)}</TD>
                        <TD className="text-right tabular-nums">{usd(t.amountUsdMinor)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
              {p.transactionsTruncated && (
                <p style={{ fontSize: 11, color: "var(--ink-3)", fontStyle: "italic" }}>
                  Showing the latest 500 payments.
                </p>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
