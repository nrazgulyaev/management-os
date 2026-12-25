import { humanize } from "@/lib/display";
import { sentenceCase } from "@/lib/utils";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { DetailPage, DetailMainAndSide } from "@/components/dashboard/detail/detail-page";
import { DetailHeader } from "@/components/dashboard/detail/detail-header";
import { DetailSide, type SideCard } from "@/components/dashboard/detail/detail-side";
import { DetailRelated, type RelatedItem } from "@/components/dashboard/detail/detail-related";
import { BookingDetailTabs } from "./_detail-client";
import { IdentityDocsSection } from "@/components/identity-docs/identity-docs-section";
import { canManageEntity } from "@/features/auth/permissions";
import { BookingStatusActions } from "./_status-actions";
import { BookingNotesEditor } from "./_notes-editor";
import { CommitmentsPanel } from "@/components/concierge/commitments-panel";
import { ExtendStayButton } from "./_extend-stay";
import { AddGuestButton } from "./_guest-add";
import { AddChargeButton } from "./_charge-add";
import { UploadDocButton, DocViewButton, PrintFolioButton } from "./_doc-controls";
import { BookingActivity } from "./_activity-client";
import { AddPaymentButton } from "./_payment-add";
import Link from "next/link";
import {
  getBookingDetail,
  listBookingAuditTimeline,
  listBookingParty,
  listBookingChargeLines,
  getBookingPayment,
  getBookingPaymentSummary,
  getBookingMeta,
  type BookingDetail,
  type BookingAuditRow,
  type BookingPartyGuest,
  type BookingChargeLine,
  type BookingPaymentRow,
  type BookingPaymentSummary,
  type BookingMetaRow,
} from "@/features/bookings/booking-detail-queries";
import { listDocuments, type DocumentRow } from "@/features/documents/services";
import { listVillas } from "@/features/villas/services";
import { MoveToVillaControl } from "@/components/bookings/move-to-villa-control";
import {
  listBookingAutomationRuns,
  type AutomationRunRow,
} from "@/features/booking-automation/services";
import type { WithSource } from "@/features/types";
import { mapPoolAll } from "@/lib/db/map-pool";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { StayMoneyPanel } from "@/components/direct-booking/stay-money-panel";
import { getWorkTools } from "@/features/workspace/tools";
import { getStayMoney } from "@/features/direct-booking/stay-money";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Booking" };
export const dynamic = "force-dynamic";

/* ----------------------------- formatters ----------------------------- */

function dateShort(iso: string): string {
  return new Date(iso + "T00:00:00Z")
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}
function dateLong(iso: string): string {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
function dateTimeLabel(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-GB", { timeZone: APP_TIME_ZONE, day: "2-digit", month: "short", year: "numeric" })} · ${d.toLocaleTimeString("en-GB", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })}`;
}
function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}
function sizeLabel(bytes: number | null): string | null {
  if (!bytes) return null;
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function makeMoney(currency: string) {
  const full = (n: number) =>
    `${currency} ${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
  const compact = (n: number) => {
    const a = Math.abs(n);
    if (a >= 1e9) return `${currency} ${(a / 1e9).toFixed(1)}B`;
    if (a >= 1e6) return `${currency} ${(a / 1e6).toFixed(1)}M`;
    if (a >= 1e3) return `${currency} ${(a / 1e3).toFixed(0)}K`;
    return `${currency} ${Math.round(a)}`;
  };
  return { full, compact };
}

/* ------------------------------- pieces ------------------------------- */

function channelPillClass(channelKey: string | null): string {
  const k = (channelKey ?? "").toLowerCase();
  if (k.includes("airbnb")) return "airbnb";
  if (k.includes("booking")) return "bcom";
  if (k.includes("agoda")) return "agoda";
  if (k.includes("travel") || k === "ta") return "ta";
  return "direct";
}

function ChargeRow({
  type,
  desc,
  date,
  display,
  note,
  muted,
}: {
  type: string;
  desc: string;
  date: string;
  display: string;
  note?: string;
  muted?: boolean;
}) {
  return (
    <tr>
      <td className="px-5 py-3 w-[92px] align-middle">
        <span className="inline-flex items-center rounded-md border border-line-soft bg-muted/40 px-2 py-0.5 font-mono text-[10px] tracking-wide text-ink-secondary uppercase">
          {humanize(type)}
        </span>
      </td>
      <td className="px-2 py-3 text-ink-secondary">{desc}</td>
      <td className="px-2 py-3 font-mono text-[12px] text-ink-tertiary tabular-nums whitespace-nowrap">
        {date}
      </td>
      <td
        className={`px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap ${muted ? "text-ink-tertiary" : "text-ink"}`}
      >
        {display}
        {note && (
          <span className="ml-3 font-sans text-[11px] uppercase tracking-wide text-ink-tertiary">
            {note}
          </span>
        )}
      </td>
    </tr>
  );
}

function chargesPanel(b: BookingDetail, realLines: BookingChargeLine[]) {
  const m = makeMoney(b.currency);
  type Line = {
    type: string;
    desc: string;
    amount: number;
    sign: "+" | "−";
    muted?: boolean;
    note?: string;
    date?: string;
  };

  let lines: Line[];
  let net: number;

  if (realLines.length > 0) {
    // Real itemised ledger (booking_charges).
    lines = realLines.map((l) => ({
      type: sentenceCase(l.chargeType),
      desc: l.description,
      amount: l.amount,
      sign: l.amount < 0 ? "−" : "+",
      muted: l.amount < 0,
      note: l.note ?? undefined,
      date: l.occurredOn ? dateLong(l.occurredOn) : undefined,
    }));
    net = realLines.reduce((s, l) => s + l.amount, 0);
  } else {
    // Derived from the flat fee columns when no ledger rows exist.
    lines = [
      {
        type: "Nightly",
        desc: `${b.nights} night${b.nights === 1 ? "" : "s"} × ${m.compact(b.grossAmount / Math.max(1, b.nights))}`,
        amount: b.grossAmount,
        sign: "+",
        note: "Base",
      },
    ];
    if (b.cleaningFeeAmount > 0)
      lines.push({
        type: "Service",
        desc: "Turnover cleaning",
        amount: b.cleaningFeeAmount,
        sign: "+",
      });
    if (b.channelFeeAmount > 0)
      lines.push({
        type: "FEE",
        desc: `${b.channelName ?? "Channel"} commission`,
        amount: b.channelFeeAmount,
        sign: "−",
        muted: true,
      });
    if (b.paymentFeeAmount > 0)
      lines.push({
        type: "FEE",
        desc: "Payment processing",
        amount: b.paymentFeeAmount,
        sign: "−",
        muted: true,
      });
    net =
      b.netExpectedAmount ??
      b.grossAmount + b.cleaningFeeAmount - b.channelFeeAmount - b.paymentFeeAmount;
  }

  const dateStr = dateLong(b.createdAt.slice(0, 10));

  return (
    <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line-soft flex items-center justify-between">
        <span className="text-label">
          Charges <span className="text-ink-tertiary">· {lines.length} lines</span>
        </span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line-soft text-label">
            <th className="px-5 py-2 text-left font-normal">Type</th>
            <th className="px-2 py-2 text-left font-normal">Description</th>
            <th className="px-2 py-2 text-left font-normal">Date</th>
            <th className="px-5 py-2 text-right font-normal">Amount ({b.currency})</th>
          </tr>
        </thead>
        <tbody className="[&_tr]:border-b [&_tr]:border-line-soft">
          {lines.map((l, i) => (
            <ChargeRow
              key={i}
              type={l.type}
              desc={l.desc}
              date={l.date ?? dateStr}
              display={`${l.sign}${m.full(l.amount)}`}
              note={l.note}
              muted={l.muted}
            />
          ))}
        </tbody>
      </table>
      <div className="px-5 py-3.5 border-t border-line-soft flex items-center justify-between bg-muted/20">
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-tertiary">
          Net to operator after fees
        </span>
        <span className="font-mono tabular-nums text-terra font-semibold">
          {m.full(net)}
        </span>
      </div>
    </div>
  );
}

function settlementPanel(b: BookingDetail, payment: BookingPaymentRow | null) {
  const statusTone =
    payment?.status === "captured"
      ? "success"
      : payment?.status === "refunded" || payment?.status === "failed"
        ? "danger"
        : payment
          ? "neutral"
          : b.statement?.status === "draft"
            ? "neutral"
            : "success";
  const methodLine = payment
    ? [
        payment.provider,
        payment.providerPaymentId,
        payment.cardBrand
          ? `${payment.cardBrand}${payment.cardLast4 ? ` ···· ${payment.cardLast4}` : ""}`
          : payment.method,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line-soft flex items-center justify-between">
        <span className="text-label">Settlement</span>
        {(payment || b.statement) && (
          <Badge tone={statusTone}>
            {sentenceCase(payment?.status ?? b.statement?.status ?? "")}
          </Badge>
        )}
      </div>
      <div className="px-5 py-4 text-sm flex flex-col gap-2">
        {payment && (
          <>
            {methodLine && (
              <Row k="Method">
                <span className="font-mono capitalize">{methodLine}</span>
              </Row>
            )}
            {payment.capturedAt && (
              <Row k="Captured">
                {dateTimeLabel(payment.capturedAt)}
                {payment.captureNote ? ` · ${payment.captureNote}` : ""}
              </Row>
            )}
          </>
        )}
        {b.statement ? (
          <Row k="Settles into">
            <span className="font-mono text-terra">{b.statement.code}</span>
            <span className="text-ink-tertiary"> · owner statement · {humanize(b.statement.status)}</span>
          </Row>
        ) : !payment ? (
          <p className="text-[13px] text-ink-secondary leading-relaxed">
            No owner statement linked yet — revenue posts to the owner statement on
            the checkout date.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function methodLabel(method: string | null, provider: string): string {
  if (method === "cash") return "Cash";
  if (method === "transfer") return "Bank transfer";
  if (method === "card-manual") return "Card (manual)";
  if (method === "card") return "Card";
  if (method === "bank") return "Bank";
  return method ?? provider;
}

function paidStatusTone(
  status: BookingPaymentSummary["status"],
): "success" | "warning" | "neutral" {
  if (status === "paid") return "success";
  if (status === "partially_paid") return "warning";
  return "neutral";
}

function paymentsPanel(
  bookingId: string,
  summary: BookingPaymentSummary | null,
  fallbackCurrency: string,
) {
  const currency = summary?.currency ?? fallbackCurrency;
  const m = makeMoney(currency);
  const gross = summary?.grossAmount ?? 0;
  const paid = summary?.paidAmount ?? 0;
  const outstanding = summary?.outstandingAmount ?? gross;
  const status = summary?.status ?? "unpaid";
  const lines = summary?.payments ?? [];

  return (
    <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line-soft flex items-center justify-between">
        <span className="text-label">
          Payments <span className="text-ink-tertiary">· {lines.length} recorded</span>
        </span>
        <div className="flex items-center gap-3">
          <Badge tone={paidStatusTone(status)}>
            {sentenceCase(status)}
          </Badge>
          <AddPaymentButton
            bookingId={bookingId}
            currency={currency}
            outstanding={outstanding}
          />
        </div>
      </div>

      <div className="px-5 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-line-soft">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary">
            Gross due
          </div>
          <div className="font-mono tabular-nums text-ink mt-1">{m.full(gross)}</div>
        </div>
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary">
            Paid
          </div>
          <div className="font-mono tabular-nums text-ink mt-1">{m.full(paid)}</div>
        </div>
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary">
            Outstanding
          </div>
          <div
            className={`font-mono tabular-nums mt-1 ${outstanding > 0.005 ? "text-terra font-semibold" : "text-ink-tertiary"}`}
          >
            {m.full(outstanding)}
          </div>
        </div>
      </div>

      {lines.length === 0 ? (
        <p className="px-5 py-4 text-[13px] text-ink-secondary leading-relaxed">
          No payments recorded yet — use <span className="text-ink font-medium">Add payment</span>{" "}
          to log cash, a transfer, or a manual card receipt.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-soft text-label">
              <th className="px-5 py-2 text-left font-normal">Method</th>
              <th className="px-2 py-2 text-left font-normal">Received</th>
              <th className="px-2 py-2 text-left font-normal">Note</th>
              <th className="px-5 py-2 text-right font-normal">Amount ({currency})</th>
            </tr>
          </thead>
          <tbody className="[&_tr]:border-b [&_tr]:border-line-soft">
            {lines.map((p) => {
              const refunded = p.status === "refunded" || p.status === "failed";
              return (
                <tr key={p.id}>
                  <td className="px-5 py-3 align-middle">
                    <span className="inline-flex items-center rounded-md border border-line-soft bg-muted/40 px-2 py-0.5 text-[11px] text-ink-secondary">
                      {methodLabel(p.method, p.provider)}
                    </span>
                    {refunded && (
                      <span className="ml-2 font-mono text-[10px] uppercase tracking-wide text-ink-tertiary">
                        {humanize(p.status)}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-3 font-mono text-[12px] text-ink-tertiary tabular-nums whitespace-nowrap">
                    {p.receivedAt
                      ? dateTimeLabel(p.receivedAt)
                      : p.capturedAt
                        ? dateTimeLabel(p.capturedAt)
                        : "—"}
                  </td>
                  <td className="px-2 py-3 text-ink-secondary">{p.captureNote ?? "—"}</td>
                  <td
                    className={`px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap ${refunded ? "text-ink-tertiary line-through" : "text-ink"}`}
                  >
                    {m.full(p.amount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-4">
      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary w-[120px] shrink-0">
        {k}
      </span>
      <span className="text-sm text-ink min-w-0">{children}</span>
    </div>
  );
}

/* ------------------------------ activity ------------------------------ */

function auditDot(action: string): string {
  if (action.endsWith(".create")) return "var(--ok)";
  if (action.endsWith(".cancel") || action.endsWith(".delete")) return "var(--danger)";
  if (action.endsWith(".update")) return "var(--terra)";
  return "var(--ink-3)";
}
function auditTitle(a: BookingAuditRow): string {
  const meta = a.metadata as { field?: string } | null;
  if (a.action === "booking.update" && meta?.field === "notes") return "Notes edited";
  const map: Record<string, string> = {
    "booking.create": "Booking created",
    "booking.update": "Booking updated",
    "booking.cancel": "Booking cancelled",
  };
  return map[a.action] ?? a.action.replace(/\./g, " · ").replace(/_/g, " ");
}
function auditDetail(a: BookingAuditRow): string | null {
  const after = a.after as Record<string, unknown> | null;
  const meta = a.metadata as { field?: string } | null;
  if (meta?.field === "notes" && after && typeof after.notes === "string") {
    return after.notes ? `“${after.notes}”` : "Notes cleared";
  }
  return null;
}

export type TimelineKind = "system" | "automated" | "manual";

type TimelineItem = {
  id: string;
  title: string;
  detail: string | null;
  when: string;
  source: string;
  kind: TimelineKind;
  dot: string;
};

function buildTimeline(
  audit: BookingAuditRow[],
  runs: WithSource<AutomationRunRow>[],
): TimelineItem[] {
  const items: TimelineItem[] = [
    ...audit.map((a) => ({
      id: `a-${a.id}`,
      title: auditTitle(a),
      detail: auditDetail(a),
      when: a.createdAt,
      source: a.actorName ? `by ${a.actorName}` : "System",
      kind: (a.actorName ? "manual" : "system") as TimelineKind,
      dot: auditDot(a.action),
    })),
    ...runs.map((r) => ({
      id: `r-${r.id}`,
      title: `${r.ruleName ?? "Automation"} · ${r.runStatus}`,
      detail: r.reason,
      when: r.createdAt,
      source: "Automated",
      kind: "automated" as TimelineKind,
      dot: "var(--info, #3b6ea5)",
    })),
  ];
  return items.sort((x, y) => (x.when < y.when ? 1 : -1));
}

/* ------------------------------ documents ----------------------------- */

function docKind(d: DocumentRow): { ext: string; tone: string } {
  const name = (d.fileName ?? "").toLowerCase();
  const mime = (d.mimeType ?? "").toLowerCase();
  if (mime.includes("pdf") || name.endsWith(".pdf"))
    return { ext: "PDF", tone: "text-terra" };
  if (mime.includes("png") || name.endsWith(".png"))
    return { ext: "PNG", tone: "text-info" };
  if (mime.includes("jpe") || name.match(/\.jpe?g$/))
    return { ext: "JPG", tone: "text-info" };
  return { ext: "File", tone: "text-ink-tertiary" };
}
function docBadge(d: WithSource<DocumentRow>): { label: string; tone: "success" | "neutral" | "info" } {
  if (d.signedAt) return { label: "Signed", tone: "success" };
  if (d.documentType === "kyc") return { label: "VERIFIED", tone: "success" };
  if (["invoice", "receipt", "statement"].includes(d.documentType))
    return { label: "Auto", tone: "neutral" };
  return { label: sentenceCase(d.documentType), tone: "neutral" };
}

/* -------------------------------- page -------------------------------- */

export default async function BookingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const b = await getBookingDetail(id);
  if (!b) notFound();

  const [audit, docsRaw, runs, party, chargeLines, payment, paymentSummary, meta] =
    await mapPoolAll([
      () => listBookingAuditTimeline(id),
      () => listDocuments({ entityType: "booking", entityId: id }),
      () => listBookingAutomationRuns({ bookingId: id }).catch(
        () => [] as WithSource<AutomationRunRow>[],
      ),
      () => listBookingParty(id).catch(() => [] as BookingPartyGuest[]),
      () => listBookingChargeLines(id).catch(() => [] as BookingChargeLine[]),
      () => getBookingPayment(id).catch(() => null as BookingPaymentRow | null),
      () =>
        getBookingPaymentSummary(id).catch(
          () => null as BookingPaymentSummary | null,
        ),
      () => getBookingMeta(id).catch(() => null as BookingMetaRow | null),
    ] as const, 4);
  const docs = docsRaw.filter((d) => d.status !== "archived");

  // Org-scoped villa list (same source as the edit form) for the safe
  // "Move to villa" control in the rail. listVillas() filters by org.
  const villaOptions = await listVillas()
    .then((rows) =>
      rows.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` })),
    )
    .catch(() => [] as { id: string; label: string }[]);

  const canReviewIds = await canManageEntity("booking").catch(() => false);
  const ctx = await getCurrentUserContext();
  const stayMoney = hasPermission(ctx, "direct_booking.deposit.read")
    ? await safeQuery("booking.stayMoney", requireOrgId().then((org) => getStayMoney(org, { bookingId: id })), null, 8000)
    : null;
  // Cleaners, technicians and security read bookings; what they cost is not theirs to see.
  const seesMoney = hasPermission(ctx, "finance.read") || hasPermission(ctx, "bookings.write");
  const m = makeMoney(b.currency);
  const pax = (b.adults ?? 0) + (b.children ?? 0);
  const hasPax = b.adults !== null || b.children !== null;
  const selfOwner =
    !!b.owner?.email && !!b.guestEmail
      ? b.owner.email.toLowerCase() === b.guestEmail.toLowerCase()
      : false;

  // The booking-level guest (bookings.guestId) drives the title (e.g. a party
  // label); the rail's "Primary guest" prefers the named primary party member.
  const primaryParty = party.find((g) => g.role === "primary") ?? null;
  const railGuestName = primaryParty?.fullName ?? b.guestName ?? "Guest";
  const railEmail = primaryParty?.email ?? b.guestEmail;
  const railPhone = primaryParty?.phone ?? b.guestPhone;

  const channelPill = (
    <span className={`channel-pill ${channelPillClass(b.channelKey)}`}>
      <span className="dot" />
      {b.channelName ?? "Direct"}
      {b.sourceReference ? ` · ${b.sourceReference}` : ""}
    </span>
  );

  const timeline = buildTimeline(audit, runs);
  const latestRun = runs[0];

  /* -------- side rail -------- */
  const sideCards: SideCard[] = [
    {
      id: "villa",
      eyebrow: "Villa",
      title: b.villaName ?? b.villaCode ?? "Villa",
      body: (
        <div className="flex flex-col gap-1">
          <span className="text-ink-secondary">
            {b.villaCode ?? "—"}
            {b.projectName ? ` · ${b.projectName}` : ""}
          </span>
          <span className="text-[11px] text-ink-tertiary">
            Recommended way to change villa — checks availability before moving.
          </span>
        </div>
      ),
      footer:
        villaOptions.length > 0 ? (
          <MoveToVillaControl
            bookingId={b.id}
            currentVillaId={b.villaId}
            villas={villaOptions}
          />
        ) : null,
    },
    {
      id: "guest",
      eyebrow: "Primary guest",
      title: railGuestName,
      body: (
        <div className="flex flex-col gap-0.5">
          <span className="text-ink">{railPhone ?? "—"}</span>
          <span className="text-ink truncate">{railEmail ?? "—"}</span>
        </div>
      ),
      footer: (
        <div className="flex gap-2">
          {railEmail ? (
            <a className="btn btn-secondary btn-sm flex-1" href={`mailto:${railEmail}`}>
              Email
            </a>
          ) : (
            <button className="btn btn-secondary btn-sm flex-1 opacity-50 cursor-not-allowed" disabled title="No guest email on file">
              Email
            </button>
          )}
          {railPhone ? (
            <a
              className="btn btn-secondary btn-sm flex-1"
              href={`sms:${railPhone.replace(/[^\d+]/g, "")}`}
            >
              SMS
            </a>
          ) : (
            <button className="btn btn-secondary btn-sm flex-1 opacity-50 cursor-not-allowed" disabled title="No guest phone on file">
              SMS
            </button>
          )}
        </div>
      ),
    },
    {
      id: "channel",
      eyebrow: "Channel sync",
      title: b.channelName ?? "Direct",
      body: (
        <span className="text-ink-secondary">
          {(() => {
            const syncedAt = meta?.syncLastAt ?? b.lastSyncedAt;
            if (!syncedAt)
              return b.channelName
                ? "No calendar sync recorded"
                : "Direct booking — no channel";
            const parts = [`Synced ${ago(syncedAt)}`];
            if (meta) {
              parts.push(`${meta.syncMessagesAutoReplied} messages auto-replied`);
              parts.push(`${meta.syncMessagesRouted} routed`);
            }
            return parts.join(" · ");
          })()}
        </span>
      ),
    },
    {
      id: "owner",
      eyebrow: "Owner",
      title: b.owner?.name ?? "—",
      body: (
        <span className="text-ink-secondary">
          {b.owner
            ? `${selfOwner ? "Self-owner" : b.owner.model} · joined ${b.owner.startsOn ? dateLong(b.owner.startsOn).slice(3) : "—"}`
            : "No active owner on record"}
        </span>
      ),
    },
  ];

  /* -------- related -------- */
  const related: RelatedItem[] = [
    {
      id: "guest-r",
      href: "/dashboard/guests",
      title: <>{railGuestName}</>,
      meta: primaryParty?.ownerVillaCode
        ? `Owner of ${primaryParty.ownerVillaCode}`
        : selfOwner && b.villaCode
          ? `Owner of ${b.villaCode}`
          : "Primary guest",
    },
    {
      id: "villa-r",
      href: `/dashboard/villas/${b.villaId}`,
      title: <>{b.villaName ?? b.villaCode ?? "Villa"}</>,
      meta: `Open ${b.villaCode ?? "villa"}`,
    },
  ];
  if (b.statement)
    related.push({
      id: "stmt-r",
      href: "/dashboard/finance",
      title: <>{b.statement.code}</>,
      meta: `Owner statement · ${sentenceCase(b.statement.status)}`,
    });

  /* -------- panels -------- */
  const registration = hasPermission(ctx, "bookings.write") && (await requireOrgId().then(getWorkTools).catch(() => null))?.stayTax;

  const overviewPanel = (
    <div className="flex flex-col gap-6 px-7 py-6">
      {stayMoney && <StayMoneyPanel money={stayMoney} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} showLink />}
      <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line-soft">
          <span className="text-label">Stay details</span>
        </div>
        <div className="px-5 py-4 flex flex-col gap-3">
          <Row k="Check-in">{dateLong(b.checkIn)}</Row>
          <Row k="Check-out">{dateLong(b.checkOut)}</Row>
          <Row k="Notes">
            <BookingNotesEditor bookingId={b.id} initial={b.notes ?? ""} />
          </Row>
          <Row k="Channel ref">
            {b.sourceReference ? (
              <span className="font-mono">{b.sourceReference}</span>
            ) : (
              "—"
            )}
            {b.channelName ? ` · ${b.channelName}` : ""}
          </Row>
          <Row k="Arrival prep">
            {latestRun ? (
              <span className="inline-flex items-center gap-2">
                <Badge tone={latestRun.runStatus === "created" ? "success" : "neutral"}>
                  {humanize(latestRun.runStatus)}
                </Badge>
                <span className="text-ink-secondary">{latestRun.reason ?? "—"}</span>
              </span>
            ) : (
              <span className="text-ink-tertiary">No automation runs yet</span>
            )}
          </Row>
        </div>
      </div>

      <CommitmentsPanel bookingId={b.id} />

      {seesMoney && chargesPanel(b, chargeLines)}

      <DetailRelated eyebrow="Also see" items={related} />
    </div>
  );

  const chargesTabPanel = (
    <div className="flex flex-col gap-6 px-7 py-6">
      {chargesPanel(b, chargeLines)}
      {paymentsPanel(b.id, paymentSummary, b.currency)}
      {settlementPanel(b, payment)}
    </div>
  );

  const partyAdults = party.filter((g) => g.kind !== "child");
  const partyChildren = party.filter((g) => g.kind === "child");
  const hasPartyPrimary = partyAdults.some((g) => g.role === "primary");
  const hasReq = !!meta && !!(meta.dietary || meta.mobility || meta.opsNotes);

  // Adult guest cards = the booking-level lead guest (bookings.guestId) shown
  // as PRIMARY, PLUS the named party members. The lead guest is skipped only
  // when a party row already claims the primary slot (e.g. the seeded demo,
  // where the booking-level guest is just a party label like "Whitmore party").
  type AdultCard = {
    key: string;
    name: string;
    isPrimary: boolean;
    roleLabel: string;
    ownerVillaCode: string | null;
    email: string | null;
    phone: string | null;
    nationality: string | null;
    idType: string | null;
    idLast4: string | null;
    idVerified: boolean;
  };
  const adultCards: AdultCard[] = [];
  if (!hasPartyPrimary && b.guestName) {
    adultCards.push({
      key: "lead",
      name: b.guestName,
      isPrimary: true,
      roleLabel: "Lead booker",
      ownerVillaCode: selfOwner && b.villaCode ? b.villaCode : null,
      email: b.guestEmail,
      phone: b.guestPhone,
      nationality: b.guestNationality,
      idType: null,
      idLast4: null,
      idVerified: false,
    });
  }
  for (const g of partyAdults) {
    adultCards.push({
      key: g.id,
      name: g.fullName,
      isPrimary: g.role === "primary",
      roleLabel: g.isLeadBooker
        ? "Lead booker"
        : g.role === "primary"
          ? "Primary"
          : "Accompanying",
      ownerVillaCode: g.ownerVillaCode,
      email: g.email,
      phone: g.phone,
      nationality: g.nationality,
      idType: g.idType,
      idLast4: g.idLast4,
      idVerified: g.idVerified,
    });
  }
  const namedCount = adultCards.length;

  const guestsPanel = (
    <div className="flex flex-col gap-5 px-7 py-6">
      <div className="flex items-center justify-between">
        <span className="text-label">
          Guests <span className="text-ink-tertiary">· {namedCount} named · party of {pax}</span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {registration && (
            <Link href={`/dashboard/bookings/${b.id}/registration`} className="btn btn-secondary btn-sm">
              Registration
            </Link>
          )}
          <AddGuestButton bookingId={b.id} />
        </div>
      </div>

      {adultCards.length === 0 && partyChildren.length === 0 ? (
        <div className="rounded-lg border border-line-soft bg-surface p-5 text-sm text-ink-secondary">
          No named guest yet — use <span className="text-ink font-medium">Add guest</span>.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {adultCards.map((g) => (
              <div key={g.key} className="rounded-lg border border-line-soft bg-surface p-5">
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-full bg-gradient-coral-soft border border-line-soft inline-flex items-center justify-center font-mono text-[12px] text-ink">
                    {initials(g.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-display text-[17px] text-ink">{g.name}</span>
                      {g.isPrimary && <Badge tone="neutral">Primary</Badge>}
                    </div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary mt-0.5">
                      Adult · {g.roleLabel}
                      {g.ownerVillaCode ? ` · Owner of ${g.ownerVillaCode}` : ""}
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex flex-col gap-2">
                  <Row k="Email">{g.email ?? "—"}</Row>
                  <Row k="Phone">{g.phone ?? "—"}</Row>
                  <Row k="Nationality">{g.nationality ?? "—"}</Row>
                  <Row k="ID">
                    {g.idType ? (
                      <span className="inline-flex items-center gap-2">
                        <Badge tone={g.idVerified ? "success" : "neutral"}>
                          {sentenceCase(g.idType)}
                          {g.idVerified ? " VERIFIED" : ""}
                        </Badge>
                        {g.idLast4 && (
                          <span className="font-mono text-ink-tertiary">···· {g.idLast4}</span>
                        )}
                      </span>
                    ) : (
                      "—"
                    )}
                  </Row>
                </div>
              </div>
            ))}
          </div>

          {partyChildren.length > 0 && (
            <div className="rounded-lg border border-line-soft bg-surface p-5">
              <div className="text-label mb-3">Children in party · no ID required</div>
              <div className="flex flex-wrap gap-6">
                {partyChildren.map((g) => (
                  <div key={g.id} className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-full bg-muted border border-line-soft inline-flex items-center justify-center font-mono text-[10px] text-ink-secondary">
                      {initials(g.fullName)}
                    </span>
                    <div>
                      <div className="text-sm text-ink">{g.fullName}</div>
                      <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary">
                        Child{g.ageYears != null ? ` · age ${g.ageYears}` : ""}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasReq && (
            <div className="rounded-lg border border-line-soft bg-surface p-5">
              <div className="text-label mb-3">Special requirements</div>
              <div className="flex flex-col gap-2">
                {meta?.dietary && <Row k="Dietary">{meta.dietary}</Row>}
                {meta?.mobility && <Row k="Mobility">{meta.mobility}</Row>}
                {meta?.opsNotes && <Row k="Ops notes">{meta.opsNotes}</Row>}
              </div>
            </div>
          )}
        </>
      )}

      <div className="rounded-lg border border-line-soft bg-surface p-5">
        <div className="text-label mb-1">Passports / IDs (guest registration)</div>
        <p className="mb-3 text-xs text-ink-tertiary">
          Uploaded by guests in online check-in, one per adult. Files are private; opening one is
          logged. They are deleted automatically after checkout per your retention setting.
        </p>
        <IdentityDocsSection
          subjectType="guest"
          subjectId={b.id}
          adults={b.adults}
          canReview={canReviewIds}
        />
      </div>
    </div>
  );

  const activityPanel = (
    <BookingActivity
      items={timeline.map((t) => ({
        id: t.id,
        title: t.title,
        detail: t.detail,
        whenLabel: dateTimeLabel(t.when),
        source: t.source,
        kind: t.kind,
        dot: t.dot,
      }))}
    />
  );

  const documentsPanel = (
    <div className="flex flex-col gap-4 px-7 py-6">
      <div className="flex items-center justify-between">
        <span className="text-label">
          Documents <span className="text-ink-tertiary">· {docs.length} files</span>
        </span>
        <UploadDocButton bookingId={b.id} />
      </div>

      {docs.length === 0 ? (
        <p className="empty-note">No documents on this booking yet.</p>
      ) : (
        <div className="rounded-lg border border-line-soft bg-surface overflow-hidden">
          {docs.map((d) => {
            const kind = docKind(d);
            const badge = docBadge(d);
            const size = sizeLabel(d.sizeBytes);
            const verb = d.signedAt ? "Signed" : "Added";
            const when = dateShort((d.signedAt ?? d.createdAt).slice(0, 10));
            return (
              <div
                key={d.id}
                className="flex items-center gap-4 px-5 py-3.5 border-b border-line-soft last:border-0"
              >
                <span
                  className={`shrink-0 w-9 h-9 rounded-md border border-line-soft bg-muted/40 inline-flex items-center justify-center font-mono text-[10px] font-medium ${kind.tone}`}
                >
                  {kind.ext}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-ink truncate">{d.title}</div>
                  <div className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-ink-tertiary mt-0.5">
                    {verb} {when}
                    {size ? ` · ${size}` : ""}
                  </div>
                </div>
                <Badge tone={badge.tone}>{badge.label}</Badge>
                <DocViewButton documentId={d.id} hasFile={d.hasFile} />
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-lg border border-dashed border-line-soft bg-muted/20 px-5 py-8 text-center">
        <p className="text-sm text-ink-secondary">Add a document</p>
        <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-tertiary mt-1">
          PDF · JPG · PNG up to 25 MB · use Upload above
        </p>
      </div>
    </div>
  );

  return (
    <DetailPage>
      <DetailHeader
        breadcrumb={[
          { label: "Bookings", href: "/dashboard/bookings" },
          { label: b.bookingCode },
        ]}
        title={
          <>
            {b.guestName || "Guest"}{" "}
            <span className="text-[18px] text-ink-3">
              · {b.villaName ?? b.villaCode ?? "—"}
            </span>
          </>
        }
        meta={
          <>
            <Badge
              tone={b.status === "cancelled" || b.status === "no_show" ? "neutral" : "success"}
            >
              {b.status.replace(/_/g, " ")}
            </Badge>
            <span>
              {dateShort(b.checkIn)} → {dateShort(b.checkOut)} · {b.nights}N
            </span>
            <span>·</span>
            {channelPill}
            {hasPax && <span>· {pax} PAX</span>}
            {hasPax && (
              <span>
                · {b.adults ?? 0} adults + {b.children ?? 0} children
              </span>
            )}
            {seesMoney && <span>· {m.compact(b.grossAmount)} gross</span>}
          </>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <BookingStatusActions bookingId={b.id} status={b.status} />
            <PrintFolioButton />
            {railEmail ? (
              <a className="btn btn-secondary btn-sm" href={`mailto:${railEmail}`}>
                Message guest
              </a>
            ) : (
              <button
                className="btn btn-secondary btn-sm opacity-50 cursor-not-allowed"
                disabled
                title="No guest email on file"
              >
                Message guest
              </button>
            )}
            <ExtendStayButton bookingId={b.id} checkIn={b.checkIn} checkOut={b.checkOut} />
            {seesMoney && <AddChargeButton bookingId={b.id} currency={b.currency} />}
            <Link className="btn btn-secondary btn-sm" href={`/dashboard/bookings/${b.id}/guest-stay`}>
              Guest stay
            </Link>
          </div>
        }
      />

      <DetailMainAndSide>
        <BookingDetailTabs
          tabs={[
            { id: "overview", label: "Overview" },
            ...(seesMoney
              ? [{ id: "charges", label: "Charges", count: chargeLines.length > 0 ? chargeLines.length : chargeLineCount(b) }]
              : []),
            { id: "guests", label: "Guests", count: namedCount },
            { id: "activity", label: "Activity", count: timeline.length },
            { id: "docs", label: "Documents", count: docs.length },
          ]}
          panels={{
            overview: overviewPanel,
            ...(seesMoney ? { charges: chargesTabPanel } : {}),
            guests: guestsPanel,
            activity: activityPanel,
            docs: documentsPanel,
          }}
        />
        <DetailSide cards={sideCards} />
      </DetailMainAndSide>
    </DetailPage>
  );
}

function chargeLineCount(b: BookingDetail): number {
  let n = 1; // nightly base
  if (b.cleaningFeeAmount > 0) n++;
  if (b.channelFeeAmount > 0) n++;
  if (b.paymentFeeAmount > 0) n++;
  return n;
}
