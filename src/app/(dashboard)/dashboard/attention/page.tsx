import { humanize, showDate } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { Forbidden } from "@/components/ui/state";
import { AttentionRowActions } from "@/components/attention/attention-row-actions";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { loadAttentionInbox, loadHiddenItems } from "@/features/attention/attention-store";
import {
  ATTENTION_KINDS,
  KIND_LABEL,
  filterByKind,
  type AttentionKind,
  type Severity,
} from "@/features/attention/attention-pure";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Needs attention" };
export const dynamic = "force-dynamic";

const SEV_TONE: Record<Severity, "danger" | "warn" | "gold" | "soft"> = {
  critical: "danger",
  high: "warn",
  medium: "gold",
  low: "soft",
};

export default async function AttentionPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; hidden?: string }>;
}) {
  const ctx = await getCurrentUserContext();
  if (ctx.mode !== "demo" && !ctx.isInternal) {
    return <Forbidden title="Internal access only" reason="The attention inbox is for the team." homeHref="/dashboard" homeLabel="Back to dashboard" />;
  }
  const sp = await searchParams;
  const kind = (ATTENTION_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as AttentionKind) : null;
  const showHidden = sp.hidden === "1";
  const organizationId = await requireOrgId();
  const userId = ctx.appUser?.id ?? null;

  const money = hasPermission(ctx, "finance.read");
  const sight = { payments: hasPermission(ctx, "direct_booking.deposit.read"), money, balances: hasPermission(ctx, "bookings.write") };
  const inbox = await loadAttentionInbox(organizationId, userId, sight);
  const hiddenItems = showHidden && userId ? await loadHiddenItems(organizationId, userId, sight) : [];
  const shown = filterByKind(inbox.visible, kind);
  const amounts = money || inbox.visible.some((i) => i.moneyMinor !== null);
  const chip = (k: AttentionKind | null, label: string, n: number) => {
    const active = k === kind;
    return (
      <Link
        key={k ?? "all"}
        href={k ? `/dashboard/attention?kind=${k}` : "/dashboard/attention"}
        className={`rounded-full border px-3 py-1 text-xs ${active ? "border-accent bg-accent text-white" : "border-line-soft text-ink-2"}`}
      >
        {label} <span className="num">{n}</span>
      </Link>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Overview</Link> / <span>Needs attention</span>
          </div>
          <h1>Needs attention</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Open issues pulled live from your statements, payouts, bookings, operations and inboxes, ranked by
            severity and age{money ? " and money at stake" : ""}. Snooze or dismiss per item — it comes back if the item changes.
          </p>
        </div>
      </div>

      {inbox.failedSources.length > 0 && (
        <p className="text-xs text-danger">
          Some sources could not be read and are missing from this list: {inbox.failedSources.join(", ")}.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {chip(null, "All", inbox.visible.length)}
        {ATTENTION_KINDS.filter((k) => (inbox.counts[k] ?? 0) > 0).map((k) => chip(k, KIND_LABEL[k], inbox.counts[k] ?? 0))}
      </div>

      {shown.length === 0 ? (
        <Card padding="default">
          <p className="empty-note">
            Nothing needs attention right now{kind ? " in this category" : ""}.
          </p>
        </Card>
      ) : (
        <Card padding="none" overflowHidden>
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Issue</th>
                <th scope="col">Type</th>
                {amounts && <th scope="col" className="num">At stake</th>}
                <th scope="col" className="num">Age</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.key}>
                  <td><HandoffBadge tone={SEV_TONE[i.severity]}>{humanize(i.severity)}</HandoffBadge></td>
                  <td>
                    <Link href={i.href} className="row-title">{i.title}</Link>
                    <div className="text-xs text-ink-3">{i.detail}</div>
                  </td>
                  <td className="text-sm text-ink-2">{KIND_LABEL[i.kind]}</td>
                  {amounts && <td className="num">{i.moneyMinor !== null && i.currency ? formatMoneyMinor(i.moneyMinor, i.currency) : "—"}</td>}
                  <td className="num">{i.ageDays}d</td>
                  <td><AttentionRowActions kind={i.kind} entityId={i.entityId} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="text-xs text-ink-3">
        {inbox.hiddenCount > 0 ? (
          <Link href={showHidden ? "/dashboard/attention" : "/dashboard/attention?hidden=1"} className="underline">
            {showHidden ? "Hide" : "Show"} {inbox.hiddenCount} snoozed / dismissed
          </Link>
        ) : (
          "No snoozed or dismissed items."
        )}
      </div>

      {showHidden && hiddenItems.length > 0 && (
        <Card padding="none" overflowHidden>
          <table className="data">
            <tbody>
              {hiddenItems.map((i) => (
                <tr key={i.key}>
                  <td>
                    <Link href={i.href} className="row-title">{i.title}</Link>
                    <div className="text-xs text-ink-3">{KIND_LABEL[i.kind]}</div>
                  </td>
                  <td className="text-xs text-ink-3">
                    {i.state.action === "dismissed"
                      ? "Dismissed"
                      : `Snoozed until ${showDate(i.state.snoozedUntil)}`}
                  </td>
                  <td><AttentionRowActions kind={i.kind} entityId={i.entityId} hidden /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
