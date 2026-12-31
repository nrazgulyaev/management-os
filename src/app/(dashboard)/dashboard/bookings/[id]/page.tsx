import { ChannelName } from "@/components/channels/channel-mark";
import { humanize } from "@/lib/display";
import { sentenceCase } from "@/lib/utils";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { StateDot, WorkCard, type Tone } from "@/components/dashboard/work-page";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate, nightsBetween, stayDay, stayPhase } from "@/lib/stay-dates";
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
import { villaSettled, settledOn } from "@/features/sales-types/settled";
import { LetSystemChooseVilla, MoveToVillaControl } from "@/components/bookings/move-to-villa-control";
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
  return (n: number) => `${currency} ${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

/** The stay in one short phrase, as the team would say it today. */
function stayState(b: BookingDetail, today: string): { label: string; tone: Tone } {
  if (b.status === "cancelled") return { label: "Cancelled", tone: "quiet" };
  if (b.status === "no_show") return { label: "Did not arrive", tone: "danger" };
  if (b.status === "checked_out") return { label: "Checked out", tone: "quiet" };
  if (b.status === "inquiry" || b.status === "tentative") return { label: "Waiting for confirmation", tone: "warn" };
  const phase = stayPhase(b.checkIn, b.checkOut, today);
  if (b.status === "checked_in")
    return phase === "after" ? { label: "Should have left", tone: "danger" } : phase === "departure" ? { label: "Leaves today", tone: "warn" } : { label: "In the villa", tone: "ok" };
  if (phase === "arrival") return { label: "Arrives today", tone: "danger" };
  if (phase === "before") {
    const days = nightsBetween(today, b.checkIn);
    return { label: days === 1 ? "Arrives tomorrow" : `Arrives in ${days} days`, tone: "ok" };
  }
  return { label: sentenceCase(b.status), tone: "ok" };
}

/* ------------------------------- pieces ------------------------------- */

function MoneyLine({ title, sub, value, muted, struck }: { title: ReactNode; sub?: ReactNode; value: string; muted?: boolean; struck?: boolean }) {
  return (
    <li data-muted={muted || undefined} data-struck={struck || undefined}>
      <div>
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </div>
      <span>{value}</span>
    </li>
  );
}

function chargesPanel(b: BookingDetail, realLines: BookingChargeLine[]) {
  const money = makeMoney(b.currency);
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
        desc: `${b.nights} night${b.nights === 1 ? "" : "s"} × ${money(b.grossAmount / Math.max(1, b.nights))}`,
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
        type: "Fee",
        desc: `${b.channelName ?? "Channel"} commission`,
        amount: b.channelFeeAmount,
        sign: "−",
        muted: true,
      });
    if (b.paymentFeeAmount > 0)
      lines.push({
        type: "Fee",
        desc: "Payment processing",
        amount: b.paymentFeeAmount,
        sign: "−",
        muted: true,
      });
    net =
      b.netExpectedAmount ??
      b.grossAmount + b.cleaningFeeAmount - b.channelFeeAmount - b.paymentFeeAmount;
  }

  return (
    <WorkCard title="Charges" count={lines.length}>
      <ul className="money-lines">
        {lines.map((l, i) => (
          <MoneyLine
            key={i}
            title={l.desc}
            sub={[humanize(l.type), l.note, l.date].filter(Boolean).join(" · ")}
            value={`${l.sign}${money(l.amount)}`}
            muted={l.muted}
          />
        ))}
      </ul>
      <p className="money-total">
        <span>Left after fees</span>
        <b>{money(net)}</b>
      </p>
    </WorkCard>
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
    <WorkCard
      title="Settlement"
      aside={(payment || b.statement) && <Badge tone={statusTone}>{sentenceCase(payment?.status ?? b.statement?.status ?? "")}</Badge>}
    >
      <dl className="case-facts">
        {methodLine && <Row k="Method">{methodLine}</Row>}
        {payment?.capturedAt && (
          <Row k="Captured">
            {dateTimeLabel(payment.capturedAt)}
            {payment.captureNote ? ` · ${payment.captureNote}` : ""}
          </Row>
        )}
        {b.statement && (
          <Row k="Owner statement">
            <Link href={`/dashboard/finance/statements/${b.statement.id}`}>{b.statement.code}</Link>, {humanize(b.statement.status).toLowerCase()}
          </Row>
        )}
      </dl>
      {!payment && !b.statement && (
        <p className="case-none">No owner statement yet. The income goes into it on the check-out date.</p>
      )}
    </WorkCard>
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
  const money = makeMoney(currency);
  const gross = summary?.grossAmount ?? 0;
  const paid = summary?.paidAmount ?? 0;
  const outstanding = summary?.outstandingAmount ?? gross;
  const status = summary?.status ?? "unpaid";
  const lines = summary?.payments ?? [];

  return (
    <WorkCard
      title="Payments"
      count={lines.length}
      aside={
        <>
          <Badge tone={paidStatusTone(status)}>{sentenceCase(status)}</Badge>
          <AddPaymentButton bookingId={bookingId} currency={currency} outstanding={outstanding} />
        </>
      }
    >
      {lines.length === 0 ? (
        <p className="case-none">Nothing recorded yet. Add cash, a transfer or a card receipt with “Add payment”.</p>
      ) : (
        <ul className="money-lines">
          {lines.map((p) => {
            const back = p.status === "refunded" || p.status === "failed";
            const at = p.receivedAt ?? p.capturedAt;
            return (
              <MoneyLine
                key={p.id}
                title={methodLabel(p.method, p.provider)}
                sub={[at && dateTimeLabel(at), p.captureNote, back && humanize(p.status)].filter(Boolean).join(" · ")}
                value={money(p.amount)}
                muted={back}
                struck={back}
              />
            );
          })}
        </ul>
      )}
      <p className="money-total" data-due={outstanding > 0.005 || undefined}>
        <span>
          Paid {money(paid)} of {money(gross)}
        </span>
        <b>{outstanding > 0.005 ? `${money(outstanding)} to pay` : "Paid in full"}</b>
      </p>
    </WorkCard>
  );
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{children}</dd>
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
  const money = makeMoney(b.currency);
  const today = baliDate();
  const state = stayState(b, today);
  const photo = (await getVillaHeroUrls([b.villaId]).catch(() => ({}) as Record<string, string>))[b.villaId];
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

  const timeline = buildTimeline(audit, runs);
  const latestRun = runs[0];

  const syncedAt = meta?.syncLastAt ?? b.lastSyncedAt;
  const side = (
    <aside className="case-side">
      <section>
        <h2>Guest</h2>
        <b>{railGuestName}</b>
        {railPhone && <p>{railPhone}</p>}
        {railEmail && <p>{railEmail}</p>}
        {!railPhone && !railEmail && <p>No phone or email yet</p>}
        {(railPhone || railEmail) && (
          <p className="ways">
            {railPhone && <a href={`tel:${railPhone.replace(/[^\d+]/g, "")}`}>Call</a>}
            {railPhone && <a href={`sms:${railPhone.replace(/[^\d+]/g, "")}`}>SMS</a>}
            {railEmail && <a href={`mailto:${railEmail}`}>Email</a>}
          </p>
        )}
      </section>
      <section>
        <h2>Villa</h2>
        <b>
          <Link href={`/dashboard/villas/${b.villaId}`}>{b.villaName ?? b.villaCode ?? "Villa"}</Link>
        </b>
        <p>{[b.villaCode, b.projectName].filter(Boolean).join(", ")}</p>
        {b.salesType && (
          <p>
            Sold as {b.salesType.name}.{" "}
            {b.salesType.pinned
              ? "A person chose this villa, so it stays."
              : villaSettled({ salesTypeId: b.salesType.id, villaPinnedAt: null, status: b.status, checkIn: b.checkIn }, b.salesType.settleDays, baliDate())
                ? "The system chose this villa, and it is final."
                : `The system chose this villa and may change it until ${dateLong(settledOn(b.checkIn, b.salesType.settleDays))}. The guest is told then.`}
          </p>
        )}
        {b.salesType?.pinned && ["confirmed", "tentative"].includes(b.status) && hasPermission(ctx, "bookings.write") && (
          <div className="mt-3">
            <LetSystemChooseVilla bookingId={b.id} />
          </div>
        )}
        {villaOptions.length > 1 && (
          <details>
            <summary>Move to another villa</summary>
            <p>Free dates are checked before the move.</p>
            <MoveToVillaControl bookingId={b.id} currentVillaId={b.villaId} villas={villaOptions} />
          </details>
        )}
      </section>
      <section>
        <h2>Booked through</h2>
        <b>
          <ChannelName channel={b.channelKey} name={b.channelName ?? "Direct"} />
        </b>
        <p>
          {[
            b.sourceReference && `Reference ${b.sourceReference}`,
            syncedAt ? `Synced ${ago(syncedAt)}` : b.channelName ? "Not synced with a calendar yet" : null,
            syncedAt && meta && `${meta.syncMessagesAutoReplied} messages answered automatically, ${meta.syncMessagesRouted} passed to the team`,
          ]
            .filter(Boolean)
            .join(". ") || "Booked with the company directly"}
        </p>
      </section>
      <section>
        <h2>Owner</h2>
        <b>{b.owner?.name ?? "No owner on record"}</b>
        {b.owner && (
          <p>
            {selfOwner ? "Staying in their own villa" : sentenceCase(b.owner.model)}
            {b.owner.startsOn ? `, since ${dateLong(b.owner.startsOn).slice(3)}` : ""}
          </p>
        )}
      </section>
    </aside>
  );

  /* -------- panels -------- */
  const registration = hasPermission(ctx, "bookings.write") && (await requireOrgId().then(getWorkTools).catch(() => null))?.stayTax;

  const overviewPanel = (
    <div className="work">
      {stayMoney && <StayMoneyPanel money={stayMoney} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} showLink />}
      <WorkCard title="Notes">
        <BookingNotesEditor bookingId={b.id} initial={b.notes ?? ""} />
        {latestRun && (
          <p className="case-none">
            Arrival tasks: {humanize(latestRun.runStatus).toLowerCase()}
            {latestRun.reason ? `. ${latestRun.reason}` : ""}
          </p>
        )}
      </WorkCard>
      <CommitmentsPanel bookingId={b.id} />
      {seesMoney && chargesPanel(b, chargeLines)}
    </div>
  );

  const chargesTabPanel = (
    <div className="work">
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
    <div className="work">
      <WorkCard
        title="Guests"
        count={namedCount}
        note={pax > namedCount ? `${pax} people are coming, ${namedCount} named so far` : undefined}
        aside={
          <>
            {registration && <Link href={`/dashboard/bookings/${b.id}/registration`}>Registration</Link>}
            <AddGuestButton bookingId={b.id} />
          </>
        }
      >
        {adultCards.length === 0 && partyChildren.length === 0 ? (
          <p className="case-none">Nobody is named yet. Start with “Add guest”.</p>
        ) : (
          <ul className="party">
            {adultCards.map((g) => (
              <li key={g.key}>
                <i aria-hidden>{initials(g.name)}</i>
                <div className="who">
                  <b>{g.name}</b>
                  <small>
                    {g.roleLabel}
                    {g.ownerVillaCode ? `, owner of ${g.ownerVillaCode}` : ""}
                    {g.nationality ? `, ${g.nationality}` : ""}
                  </small>
                </div>
                <div className="how">
                  {g.phone && <span>{g.phone}</span>}
                  {g.email && <span>{g.email}</span>}
                  {!g.phone && !g.email && <span>No contacts</span>}
                </div>
                <StateDot tone={g.idVerified ? "ok" : g.idType ? "warn" : "quiet"}>
                  {g.idType ? `${sentenceCase(g.idType)}${g.idLast4 ? ` ···· ${g.idLast4}` : ""}${g.idVerified ? ", checked" : ""}` : "No document"}
                </StateDot>
              </li>
            ))}
            {partyChildren.map((g) => (
              <li key={g.id}>
                <i aria-hidden>{initials(g.fullName)}</i>
                <div className="who">
                  <b>{g.fullName}</b>
                  <small>Child{g.ageYears != null ? `, ${g.ageYears} years` : ""}</small>
                </div>
                <div className="how" />
                <StateDot tone="quiet">No document needed</StateDot>
              </li>
            ))}
          </ul>
        )}
        {hasReq && (
          <dl className="case-facts">
            {meta?.dietary && <Row k="Food">{meta.dietary}</Row>}
            {meta?.mobility && <Row k="Mobility">{meta.mobility}</Row>}
            {meta?.opsNotes && <Row k="For the team">{meta.opsNotes}</Row>}
          </dl>
        )}
      </WorkCard>

      <WorkCard
        title="Passports and IDs"
        note="Guests upload them in online check-in, one per adult. Every opening is logged, and files are deleted after check-out."
      >
        <IdentityDocsSection subjectType="guest" subjectId={b.id} adults={b.adults} canReview={canReviewIds} />
      </WorkCard>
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
    <div className="work">
      <WorkCard title="Documents" count={docs.length} note="PDF, JPG or PNG up to 25 MB" aside={<UploadDocButton bookingId={b.id} />}>
        {docs.length === 0 ? (
          <p className="case-none">No files on this booking yet.</p>
        ) : (
          <ul className="party files">
            {docs.map((d) => {
              const badge = docBadge(d);
              return (
                <li key={d.id}>
                  <i aria-hidden>{docKind(d).ext}</i>
                  <div className="who">
                    <b>{d.title}</b>
                    <small>
                      {[`${d.signedAt ? "Signed" : "Added"} ${dateShort((d.signedAt ?? d.createdAt).slice(0, 10))}`, sizeLabel(d.sizeBytes)].filter(Boolean).join(", ")}
                    </small>
                  </div>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  <DocViewButton documentId={d.id} hasFile={d.hasFile} />
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );

  const spent = Math.min(b.nights, Math.max(0, nightsBetween(b.checkIn, today)));
  const gross = paymentSummary?.grossAmount ?? b.grossAmount;
  const due = paymentSummary?.outstandingAmount ?? null;
  const people = hasPax
    ? [`${b.adults ?? 0} ${b.adults === 1 ? "adult" : "adults"}`, b.children ? `${b.children} ${b.children === 1 ? "child" : "children"}` : null].filter(Boolean).join(", ")
    : null;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Breadcrumb">
        <Link href="/dashboard/bookings">Bookings</Link>
        <span>{b.bookingCode}</span>
      </nav>

      <section className="case">
        <Link className="shot" href={`/dashboard/villas/${b.villaId}`} style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <span className="glass">
            <b>{b.villaCode ?? "Villa"}</b>
            {b.villaName ?? ""}
          </span>
        </Link>
        <div className="body">
          <div className="top">
            <div>
              <h1>{b.guestName || "Guest"}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
                <ChannelName channel={b.channelKey} name={b.channelName ?? "Direct"} />
                {people && <span>{people}</span>}
              </p>
            </div>
            {seesMoney && (
              <div className="sum">
                <b>{money(gross)}</b>
                <span data-due={(due ?? 0) > 0.005 || undefined}>{due === null ? "For the stay" : due > 0.005 ? `${money(due)} to pay` : "Paid in full"}</span>
              </div>
            )}
          </div>

          <div className="span">
            <div>
              <small>Check-in</small>
              <b>{stayDay(b.checkIn)}</b>
            </div>
            <div className="run" aria-label={`${b.nights} nights`}>
              <span>
                {b.nights} {b.nights === 1 ? "night" : "nights"}
              </span>
              <i aria-hidden>
                {b.nights <= 31 ? Array.from({ length: b.nights }, (_, n) => <u key={n} data-on={n < spent || undefined} />) : <u data-on={spent >= b.nights || undefined} />}
              </i>
            </div>
            <div>
              <small>Check-out</small>
              <b>{stayDay(b.checkOut)}</b>
            </div>
          </div>

          <div className="acts">
            <BookingStatusActions bookingId={b.id} status={b.status} />
            <ExtendStayButton bookingId={b.id} checkIn={b.checkIn} checkOut={b.checkOut} />
            {seesMoney && <AddChargeButton bookingId={b.id} currency={b.currency} />}
            <Link className="btn btn-sm" href={`/dashboard/bookings/${b.id}/guest-stay`}>
              Guest page
            </Link>
            <PrintFolioButton />
          </div>
        </div>
      </section>

      <div className="case-cols">
        <BookingDetailTabs
          tabs={[
            { id: "overview", label: "Overview" },
            ...(seesMoney ? [{ id: "charges", label: "Money", count: chargeLines.length > 0 ? chargeLines.length : chargeLineCount(b) }] : []),
            { id: "guests", label: "Guests", count: namedCount },
            { id: "activity", label: "History", count: timeline.length },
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
        {side}
      </div>
    </div>
  );
}

function chargeLineCount(b: BookingDetail): number {
  let n = 1; // nightly base
  if (b.cleaningFeeAmount > 0) n++;
  if (b.channelFeeAmount > 0) n++;
  if (b.paymentFeeAmount > 0) n++;
  return n;
}
