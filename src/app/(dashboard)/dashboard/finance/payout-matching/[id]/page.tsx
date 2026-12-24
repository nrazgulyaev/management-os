import { showDate } from "@/lib/display";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { Badge } from "@/components/ui/badge";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { REASONS, money, numericToMinor, platformName, reasonName } from "@/features/payout-matching/pure";
import { getPayout, type LineRow } from "@/features/payout-matching/service";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { ResolveLineButton, RunButton } from "../_client";
import { TotalsRow } from "../_totals";

export const metadata = { title: "Platform payout" };
export const dynamic = "force-dynamic";

const STATE = { ok: ["Matched", "success"], open: ["To check", "warning"], accepted: ["Accepted", "neutral"], ignored: ["Ignored", "neutral"] } as const;

/** Where the expected figure comes from, in one sentence. */
function explain(l: LineRow): string | null {
  const m = (v: string | bigint) => money(BigInt(v), l.currency);
  if (l.reasons.includes("currency_differs")) return "The booking is kept in another currency, so the amounts are not compared.";
  if (l.reasons.includes("cancelled_but_paid")) return "The booking is cancelled. If the platform kept a cancellation fee for you, accept the line with a note.";
  const parts: string[] = [];
  if (l.expected_minor && l.difference_minor && BigInt(l.difference_minor) !== 0n && l.booking_fee !== null) {
    const fee = numericToMinor(l.booking_fee);
    const difference = BigInt(l.difference_minor);
    parts.push(
      `Expected ${m(l.expected_minor)} (booking price ${m(BigInt(l.expected_minor) + fee)} less commission ${m(fee)}); ${m(difference < 0n ? -difference : difference)} ${difference < 0n ? "less" : "more"} was paid.`,
    );
    if (l.tax_minor && BigInt(l.tax_minor) !== 0n) parts.push(`The platform shows tax of ${m(l.tax_minor)} on this line.`);
  }
  if (l.reasons.includes("commission_differs") && l.commission_minor && l.booking_fee !== null) {
    const paid = BigInt(l.commission_minor);
    parts.push(`Commission in the report ${m(paid < 0n ? -paid : paid)}, in the booking ${m(numericToMinor(l.booking_fee))}.`);
  }
  if (l.reasons.includes("money_taken_back")) parts.push("The platform took this amount back.");
  return parts.join(" ") || null;
}

export default async function PayoutPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ reason?: string }> }) {
  const ctx = await getCurrentUserContext();
  const demo = ctx.mode === "demo";
  if (!demo && !hasPermission(ctx, "finance.read")) return <CabinetGate cabinet="Finance" />;
  const organizationId = await requireOrgId();
  const { id } = await params;
  notFoundUnlessUuid(id);
  const { reason = "" } = await searchParams;
  const tools = await safeQuery("payout.tools", getWorkTools(organizationId), null);
  const data = await safeQuery("payout.detail", getPayout(organizationId, id), undefined, 8000);
  if (data === null) notFound();
  const base = `/dashboard/finance/payout-matching/${id}`;
  if (!data) return <div className="card card-pad" role="alert">This payout could not be read. Reload the page.</div>;

  const { payout, lines, totals } = data;
  const write = (demo || hasPermission(ctx, "finance.write")) && !!tools?.payoutMatching;
  const open = payout.status === "open";
  const counts = new Map<string, number>();
  for (const l of lines) for (const r of l.reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  const filters = [
    ["", "All", lines.length],
    ["open", "To check", totals.open],
    ...Object.keys(REASONS).filter((r) => counts.has(r)).map((r) => [r, reasonName(r), counts.get(r)!] as const),
  ] as const;
  const shown = lines.filter((l) => !reason || (reason === "open" ? l.state === "open" : l.reasons.includes(reason)));

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/finance">Finance</Link> / <Link href="/dashboard/finance/payout-matching">Platform payouts</Link> / <span>Payout</span>
          </div>
          <h1 className="[overflow-wrap:anywhere]">{platformName(payout.platform)} · {payout.reference ?? payout.paidOn ?? "No payout reference"}</h1>
          <p className="text-[13.5px] text-ink-3 mt-2">
            {payout.paidOn ? `Paid on ${showDate(payout.paidOn)} · ` : ""}{payout.currency} · {open ? `${totals.open} lines to check` : "Closed"}
          </p>
        </div>
        <div className="actions">
          <a className="btn btn-secondary btn-sm" href={`${base}/export${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`}>Export differences (CSV)</a>
          {write && open && <RunButton kind="recheck" id={payout.id} label="Compare again" />}
          {write && open && totals.open === 0 && <RunButton kind="close" id={payout.id} label="Close payout" primary />}
        </div>
      </div>

      <TotalsRow currency={payout.currency} totals={totals} />

      <nav aria-label="Filter lines" className="flex flex-wrap gap-2 my-4">
        {filters.map(([key, label, count]) => (
          <Link key={key} href={key ? `${base}?reason=${key}` : base} aria-current={reason === key ? "page" : undefined} className={`btn btn-sm ${reason === key ? "btn-secondary" : "btn-ghost"}`}>
            {label} ({count})
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <div className="card card-pad text-[13.5px] text-ink-3">No lines here.</div>
      ) : (
        <ul className="card p-0 divide-y divide-line-soft">
          {shown.map((l) => {
            const [stateName, tone] = STATE[l.state];
            const note = explain(l);
            const amount = money(BigInt(l.amount_minor), l.currency);
            return (
              <li key={l.id} className="px-4 py-3 flex flex-wrap gap-x-4 gap-y-2 items-start">
                <div className="flex-1 min-w-[220px] [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono">{l.code || "No code"}</span>
                    <Badge tone={tone}>{stateName}</Badge>
                    {l.reasons.map((r) => (
                      <Badge key={r} tone="outline">{reasonName(r)}</Badge>
                    ))}
                  </div>
                  <div className="text-[13px] mt-1">
                    {l.booking_id && l.booking_code ? (
                      <>
                        <Link href={`/dashboard/bookings/${l.booking_id}`} className="underline">{l.booking_code}</Link>
                        <span className="text-ink-3"> · {l.villa_name} · check-in {l.booking_check_in}</span>
                      </>
                    ) : (
                      <span className="text-ink-3">{[l.kind_label, l.listing, l.check_in && `check-in ${l.check_in}`].filter(Boolean).join(" · ") || "No booking"}</span>
                    )}
                  </div>
                  {note && <p className="text-[12.5px] text-ink-2 mt-1">{note}</p>}
                  {l.note && <p className="text-[12.5px] text-ink-3 mt-1">Note: {l.note}</p>}
                </div>
                <div className="flex flex-col items-end gap-2 ml-auto">
                  <span className="mono">{amount}</span>
                  {write && open && (
                    <ResolveLineButton
                      line={{
                        id: l.id,
                        title: `${l.code || "No code"} · ${amount}`,
                        state: l.state,
                        linked: !!l.booking_id,
                        suggested:
                          l.suggested_code && !l.booking_id
                            ? { code: l.suggested_code, text: `${l.suggested_code}, ${l.suggested_villa}, ${l.suggested_check_in} to ${l.suggested_check_out}` }
                            : null,
                      }}
                    />
                  )}
                  {write && !open && l.state !== "ok" && <ResolveLineButton line={{ id: l.id, title: l.code, state: l.state, linked: false, suggested: null }} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
