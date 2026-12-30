import { humanize, showDate } from "@/lib/display";
import { redirect } from "next/navigation";
import { SectionHeading, Card } from "@/components/dashboard/primitives";
import { PortalBadge } from "@/components/investor-portal/portal-primitives";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { getCapitalLedger } from "@/features/investor-portal/investor-portal-queries";

export const metadata = { title: "Capital ledger" };
export const dynamic = "force-dynamic";

function fmtUsd(minor: bigint): string {
  const v = Number(minor) / 100;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}K`;
  return `$${Math.round(v)}`;
}

const EVENT_TONE: Record<string, "success" | "info" | "gold"> = {
  commitment: "info",
  drawdown: "gold",
  distribution: "success",
};

export default async function CapitalLedgerPage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/no-product-access?from=investor-portal");
  const ledger = await getCapitalLedger(ctx.investorId, 100).catch(() => []);

  return (
    <div className="flex flex-col gap-10">
      <SectionHeading
        title="Capital ledger"
        subtitle={
          ledger.length === 0
            ? "No capital events recorded yet."
            : `${ledger.length} events across your commitments.`
        }
      />
      <section>
        <h2 className="portal-h2">
          Chronological
        </h2>
        {ledger.length === 0 ? (
          <Card><p className="empty-note">Empty ledger.</p></Card>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Type</TH>
                <TH>Project</TH>
                <TH>Narrative</TH>
                <TH className="text-right">Amount</TH>
              </TR>
            </THead>
            <TBody>
              {ledger.map((e, i) => (
                <TR key={`${e.eventType}-${e.id}-${i}`}>
                  <TD className="font-mono text-sm">{showDate(e.date)}</TD>
                  <TD>
                    <PortalBadge tone={EVENT_TONE[e.eventType]}>{humanize(e.eventType)}</PortalBadge>
                  </TD>
                  <TD className="text-sm">{e.projectName ?? "—"}</TD>
                  <TD className="text-sm text-ink-secondary">{e.narrative}</TD>
                  <TD
                    className="text-right font-mono tabular-nums"
                    style={{ color: e.eventType === "distribution" ? "var(--ok)" : "var(--ink)" }}
                  >
                    {fmtUsd(e.amountUsdMinor)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </section>
    </div>
  );
}
