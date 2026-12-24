import Link from "next/link";
import { redirect } from "next/navigation";
import { SectionHeading, Card } from "@/components/dashboard/primitives";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { listMyDistributions } from "@/features/owner-portal/owner-portal-queries";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Payouts" };
export const dynamic = "force-dynamic";

const IDR_BILLION_MINOR = 1_000_000_000_00;
const IDR_MILLION_MINOR = 1_000_000_00;
const IDR_K_MINOR = 1_000_00;

function fmtIdr(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  if (abs >= BigInt(IDR_BILLION_MINOR)) return `IDR ${(Number(abs) / IDR_BILLION_MINOR).toFixed(2)}B`;
  if (abs >= BigInt(IDR_MILLION_MINOR)) return `IDR ${(Number(abs) / IDR_MILLION_MINOR).toFixed(1)}M`;
  return `IDR ${Math.round(Number(abs) / IDR_K_MINOR)}K`;
}

function fmtUsd(minor: bigint): string {
  const usd = Number(minor) / 100;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default async function OwnerDistributionsPage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const data = await listMyDistributions(owner.ownerId);

  return (
    <>
      <SectionHeading
        title="Payouts"
        subtitle={
          data.statementsCount === 0
            ? "A payout appears here when your management team sends the statement for the month."
            : `${fmtUsd(data.ytdDistributedUsdMinor)} this year, ${data.statementsCount} ${data.statementsCount === 1 ? "statement" : "statements"} sent.`
        }
      />

      <h2 className="section-title">
        Sent statements
      </h2>
      {data.rows.length === 0 ? (
        <Card style={{ padding: 24 }}>
          <p className="empty-note">
            Nothing has been sent yet. You can follow the current month in{" "}
            <Link href="/owner/statements" className="underline">your statements</Link>.
          </p>
        </Card>
      ) : (
        <Table>
            <THead>
              <TR>
                <TH>Period</TH>
                <TH>Villa</TH>
                <TH className="text-right">Net (IDR)</TH>
                <TH className="text-right">≈ USD</TH>
                <TH>Wired</TH>
                <TH>Recipient</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {data.rows.map((s) => (
                <TR key={s.statementId}>
                  <TD className="font-medium">{s.monthLabel}</TD>
                  <TD className="text-sm">{s.villaCode ?? "—"}</TD>
                  <TD className="text-right tabular-nums text-terra">
                    {fmtIdr(s.netToOwnerIdrMinor)}
                  </TD>
                  <TD className="text-right tabular-nums text-ink-secondary text-sm">
                    {fmtUsd(s.netToOwnerUsdMinor)}
                  </TD>
                  <TD className="text-xs text-ink-tertiary">
                    {s.sentAt ? new Date(s.sentAt).toLocaleDateString("en-GB", { timeZone: APP_TIME_ZONE }) : "—"}
                  </TD>
                  <TD className="text-xs text-ink-secondary">
                    {s.sentToEmail ?? "—"}
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/owner/statements/${s.statementId}/pdf`}
                      target="_blank"
                      className="text-xs text-ink-secondary hover:text-terra"
                    >
                      PDF
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
        </Table>
      )}

    </>
  );
}
