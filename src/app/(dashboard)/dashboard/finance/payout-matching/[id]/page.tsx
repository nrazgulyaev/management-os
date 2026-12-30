import Link from "next/link";
import { notFound } from "next/navigation";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { REASONS, money, numericToMinor, platformName, reasonName } from "@/features/payout-matching/pure";
import { getPayout, type LineRow } from "@/features/payout-matching/service";
import { getWorkTools } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayDay } from "@/lib/stay-dates";
import { ResolveLineButton, RunButton } from "../_client";
import { TotalsStrip } from "../_totals";

export const metadata = { title: "Payout from a platform" };
export const dynamic = "force-dynamic";

const STATE = { ok: ["Agrees", "ok"], open: ["To check", "warn"], accepted: ["Accepted", "quiet"], ignored: ["Left out", "quiet"] } as const;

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
  if (!data) return <p className="fin-problem" role="alert">This payout could not be read. Reload the page.</p>;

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
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/payout-matching", label: "Platform payouts" }}
        title={payout.paidOn ? `${platformName(payout.platform)}, ${stayDay(payout.paidOn)}` : platformName(payout.platform)}
        lead={`${payout.reference ? `Payout ${payout.reference}. ` : ""}${open ? (totals.open ? "Decide about each line that does not agree, then close the payout." : "Every line is checked, so you can close it.") : "Closed. Nothing in it changes any more."}`}
        actions={
          <>
            <a className="btn btn-secondary btn-sm" href={`${base}/export${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`}>
              Download as CSV
            </a>
            {write && open && <RunButton kind="recheck" id={payout.id} label="Compare again" />}
            {write && open && totals.open === 0 && <RunButton kind="close" id={payout.id} label="Close the payout" primary />}
          </>
        }
      />
      <TotalsStrip currency={payout.currency} totals={totals} />

      {filters.length > 2 && (
        <nav aria-label="Filter lines" className="fin-chips">
          {filters.map(([key, label, count]) => (
            <Link key={key} href={key ? `${base}?reason=${key}` : base} scroll={false} aria-current={reason === key ? "page" : undefined}>
              {label} <span>{count}</span>
            </Link>
          ))}
        </nav>
      )}

      <WorkCard title="Lines" count={shown.length}>
        {shown.length === 0 ? (
          <p className="case-none">No lines here.</p>
        ) : (
          <ul className="stays plat-lines">
            {shown.map((l) => {
              const [stateName, tone] = STATE[l.state];
              const note = explain(l);
              const amount = money(BigInt(l.amount_minor), l.currency);
              return (
                <li key={l.id}>
                  <div className="who">
                    {l.booking_id && l.booking_code ? <Link href={`/dashboard/bookings/${l.booking_id}`}>{l.villa_name}</Link> : <b>{l.kind_label || l.listing || "No booking"}</b>}
                    <small>
                      {l.booking_id && l.booking_code
                        ? [l.booking_check_in && `Check-in ${stayDay(l.booking_check_in)}`, l.booking_code].filter(Boolean).join(", ")
                        : [l.kind_label && l.listing, l.check_in && `Check-in ${stayDay(l.check_in)}`].filter(Boolean).join(", ")}
                    </small>
                    <small>{l.code ? `Platform code ${l.code}` : "No code in the report"}</small>
                  </div>
                  <div className="why">
                    <StateDot tone={tone}>{l.reasons.length > 0 ? l.reasons.map(reasonName).join(", ") : stateName}</StateDot>
                    {l.reasons.length > 0 && l.state !== "open" && <p>{stateName}.</p>}
                    {note && <p>{note}</p>}
                    {l.note && <p>“{l.note}”</p>}
                  </div>
                  <span className="sum">{amount}</span>
                  <span className="do">
                    {write && open && (
                      <ResolveLineButton
                        line={{
                          id: l.id,
                          title: `${l.code || "No code"}, ${amount}`,
                          state: l.state,
                          linked: !!l.booking_id,
                          suggested:
                            l.suggested_code && !l.booking_id
                              ? { code: l.suggested_code, text: `${l.suggested_villa}, ${stayDay(l.suggested_check_in!)} to ${stayDay(l.suggested_check_out!)}, ${l.suggested_code}` }
                              : null,
                        }}
                      />
                    )}
                    {write && !open && l.state !== "ok" && <ResolveLineButton line={{ id: l.id, title: l.code, state: l.state, linked: false, suggested: null }} />}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
