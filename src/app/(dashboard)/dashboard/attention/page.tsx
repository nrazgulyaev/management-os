import Link from "next/link";
import { AttentionRowActions } from "@/components/attention/attention-row-actions";
import { age, MATTER, URGENCY } from "@/components/attention/words";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { ATTENTION_KINDS, filterByKind, type AttentionKind } from "@/features/attention/attention-pure";
import { loadAttentionInbox, loadHiddenItems } from "@/features/attention/attention-store";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { showDate } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Needs attention" };
export const dynamic = "force-dynamic";

export default async function AttentionPage({ searchParams }: { searchParams: Promise<{ kind?: string; hidden?: string }> }) {
  const ctx = await getCurrentUserContext();
  if (ctx.mode !== "demo" && !ctx.isInternal) {
    return <Forbidden title="Only for the team" reason="This list is for people who work here." homeHref="/dashboard" homeLabel="Home" />;
  }
  const sp = await searchParams;
  const kind = (ATTENTION_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as AttentionKind) : null;
  const showHidden = sp.hidden === "1";
  const organizationId = await requireOrgId();
  const userId = ctx.appUser?.id ?? null;
  const money = hasPermission(ctx, "finance.read");
  const sight = { payments: hasPermission(ctx, "direct_booking.deposit.read"), requests: hasPermission(ctx, "direct_booking.approve"), money, balances: hasPermission(ctx, "bookings.write") };
  const inbox = await loadAttentionInbox(organizationId, userId, sight);
  const hiddenItems = showHidden && userId ? await loadHiddenItems(organizationId, userId, sight) : [];
  const shown = filterByKind(inbox.visible, kind);
  const now = inbox.visible.filter((i) => i.severity === "critical" || i.severity === "high").length;
  const oldest = Math.max(0, ...inbox.visible.map((i) => i.ageDays));
  const kinds = ATTENTION_KINDS.filter((k) => (inbox.counts[k] ?? 0) > 0);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard", label: "Home" }} title="Needs attention" lead="Matters that wait for a person, the most urgent first. A hidden one comes back by itself if something in it changes." />
      {inbox.failedSources.length > 0 && (
        <p className="case-none text-danger" role="alert">{`Part of the list could not be read: ${inbox.failedSources.join(", ")}. Reload the page.`}</p>
      )}
      {inbox.visible.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Nothing waits for you">
          Late repairs, unpaid bookings and letters without an answer appear here by themselves.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To deal with today", value: now, sub: `of ${inbox.visible.length} in the list` }}
            rest={[
              { label: "Different matters", value: kinds.length },
              { label: "The oldest waits", value: oldest === 1 ? "1 day" : `${oldest} days`, tone: oldest > 7 ? "danger" : undefined },
              ...(inbox.hiddenCount ? [{ label: "Hidden or put off", value: inbox.hiddenCount }] : []),
            ]}
          />
          <WorkCard title={kind ? MATTER[kind] : "All matters"} count={shown.length}>
            {kinds.length > 1 && (
              <nav className="chips-line" aria-label="Kinds of matters">
                <Link href="/dashboard/attention" aria-current={kind ? undefined : "page"}>
                  All
                </Link>
                {kinds.map((k) => (
                  <Link key={k} href={`/dashboard/attention?kind=${k}`} aria-current={k === kind ? "page" : undefined}>
                    {MATTER[k]} <b>{inbox.counts[k]}</b>
                  </Link>
                ))}
              </nav>
            )}
            <ul className="stays launch">
              {shown.map((i) => (
                <li key={i.key}>
                  <div className="who">
                    <Link href={i.href}>{i.title}</Link>
                    <small>{MATTER[i.kind]}</small>
                  </div>
                  <div className="said">
                    {i.detail}
                    <small>{[`Waits ${age(i.ageDays)}`, i.moneyMinor !== null && i.currency && formatMoneyMinor(i.moneyMinor, i.currency)].filter(Boolean).join(", ")}</small>
                  </div>
                  <StateDot tone={URGENCY[i.severity].tone}>{URGENCY[i.severity].label}</StateDot>
                  <div className="acts">
                    <AttentionRowActions kind={i.kind} entityId={i.entityId} />
                  </div>
                </li>
              ))}
            </ul>
          </WorkCard>
        </>
      )}
      {inbox.hiddenCount > 0 && !showHidden && (
        <p className="case-none pick-file">
          <Link href="/dashboard/attention?hidden=1">{`Show what is hidden or put off, ${inbox.hiddenCount}`}</Link>
        </p>
      )}
      {showHidden && (
        <WorkCard title="Hidden or put off" count={hiddenItems.length}>
          <ul className="stays launch">
            {hiddenItems.map((i) => (
              <li key={i.key} data-past>
                <div className="who">
                  <Link href={i.href}>{i.title}</Link>
                  <small>{MATTER[i.kind]}</small>
                </div>
                <div className="said">{i.detail}</div>
                <StateDot tone="quiet">{i.state.action === "dismissed" ? "Hidden" : `Until ${showDate(i.state.snoozedUntil)}`}</StateDot>
                <div className="acts">
                  <AttentionRowActions kind={i.kind} entityId={i.entityId} hidden />
                </div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
