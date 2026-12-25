import Link from "next/link";
import { CalendarX2, Check, CreditCard, LogIn, LogOut, MessageCircle, RadioTower, Sparkles, Wallet, type LucideIcon } from "lucide-react";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { formatAge } from "@/features/inbox/inbox-pure";
import { orderSections } from "@/features/front-office/desk-pure";
import type { Desk, DeskAccess } from "@/features/front-office/desk";
import type { VillaCleaning } from "@/features/front-office/readiness-services";
import { formatMoneyMinor } from "@/lib/money";
import type { DeskSectionId } from "@/features/workspace/role-home";
import { CleaningButtons, StayButton } from "./desk-actions";
import { GuestTip } from "./guest-tip";

/** The manager's morning round: one card per question, most urgent first. */

const SHOWN = 5;
const day = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

function cleaningWords(c: VillaCleaning): string {
  if (c.state === "clean") return "Cleaned";
  if (c.state === "none") return "No cleaning open";
  if (c.state === "blocked") return "Villa closed for repairs";
  if (c.state === "not_planned") return "No cleaning planned after today's check-out";
  if (c.state === "flagged") return "Villa is marked as not ready";
  const step: Record<string, string> = {
    open: "not started",
    scheduled: "not started",
    todo: "not started",
    in_progress: "in progress",
    "in-progress": "in progress",
    blocked: "blocked",
    needs_review: "waiting for review",
    inspection: "waiting for inspection",
  };
  return `Cleaning ${step[c.status ?? "open"] ?? "not finished"}`;
}

const ICON: Record<string, LucideIcon> = {
  arrivals: LogIn, departures: LogOut, cleaning: Sparkles, guests: MessageCircle,
  channels: RadioTower, conflicts: CalendarX2, payments: CreditCard, unpaid: Wallet,
};

/** Two columns of about the same height, so that no card leaves a hole beside it. */
function twoColumns<T extends { rows: unknown[] }>(sections: T[]): { s: T; order: number }[][] {
  const cols: { s: T; order: number }[][] = [[], []];
  const height = [0, 0];
  sections.forEach((s, order) => {
    const c = height[1] < height[0] ? 1 : 0;
    cols[c].push({ s, order });
    height[c] += 1 + Math.min(s.rows.length, SHOWN);
  });
  return cols.filter((c) => c.length > 0);
}

const open = (href: string, label: string) => (
  <Link href={href} className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center">
    {label}
  </Link>
);

function Row({ title, tone, state, detail, tip, children }: {
  title: string;
  tone: "ok" | "warn" | "danger";
  state: string;
  detail?: React.ReactNode;
  tip?: string[];
  children: React.ReactNode;
}) {
  return (
    <li className="desk-row">
      <div>
        <div className="desk-title">{title}</div>
        <div className="desk-note">
          <HandoffBadge tone={tone}>{state}</HandoffBadge>
          {detail && <span className="min-w-0 break-words">{detail}</span>}
        </div>
        <GuestTip lines={tip} />
      </div>
      <div className="desk-acts">{children}</div>
    </li>
  );
}

/** `only`: the sections of one role. The page heading then carries the figures. */
export function DeskBoard({ desk, access, only }: { desk: Desk; access: DeskAccess; only?: DeskSectionId[] }) {
  const { today } = desk;

  const cleaningButtons = (c: VillaCleaning) => {
    if (!access.cleaning) return null;
    if (c.state === "not_planned") return open("/dashboard/operations/turnovers", "Plan cleaning");
    if (c.state === "blocked" || c.state === "flagged") return open("/dashboard/readiness", "Open readiness");
    if (c.state !== "pending") return null;
    return (
      <>
        <CleaningButtons
          villa={c.villaCode}
          taskId={c.taskId}
          turnoverId={c.turnoverId}
          status={c.status}
          assigneeId={c.assigneeId}
          staff={desk.staff}
          canAssign={access.assign}
          canComplete={access.complete}
        />
        {open(c.taskId ? `/dashboard/operations/tasks/${c.taskId}` : "/dashboard/operations/turnovers", "Open cleaning")}
      </>
    );
  };

  const cleaner = (c: VillaCleaning) => (c.state === "pending" ? (c.assigneeName ?? "no cleaner assigned") : null);

  const arrivals = desk.arrivals.rows.map((a) => {
    const c = a.cleaning;
    return (
      <Row
        key={a.bookingId}
        title={`${a.villaCode ?? "Villa"} · ${a.guestDisplay}${a.isVip ? " · VIP" : ""}`}
        tip={a.tip}
        tone={a.inHouse ? "ok" : a.notReady ? "danger" : c ? "ok" : "warn"}
        state={a.inHouse ? "Checked in" : c ? cleaningWords(c) : "Cleaning status unknown"}
        detail={[
          a.guestsCount > 0 ? `${a.guestsCount} ${a.guestsCount === 1 ? "guest" : "guests"}` : null,
          !a.inHouse && desk.checkinTime ? `from ${desk.checkinTime}` : null,
          a.bookingStatus === "tentative" ? "booking not confirmed yet" : null,
          a.notReady && c ? cleaner(c) : null,
          a.notReady ? a.late : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {access.checkin && a.bookingStatus === "confirmed" && (
          <StayButton
            bookingId={a.bookingId}
            to="checked_in"
            who={`${a.guestDisplay}, ${a.villaCode ?? "villa"}`}
            warning={a.notReady ? "The villa is not marked as clean." : undefined}
          />
        )}
        {open(`/dashboard/bookings/${a.bookingId}`, "Open booking")}
        {a.notReady && c && <div className="desk-acts line">{cleaningButtons(c)}</div>}
      </Row>
    );
  });

  const departures = desk.departures.rows.map((d) => (
    <Row
      key={d.bookingId}
      title={`${d.villaCode ?? "Villa"} · ${d.guestDisplay}`}
      tone={d.bookingStatus === "checked_out" ? "ok" : d.overdue ? "danger" : "warn"}
      state={
        d.bookingStatus === "checked_out" ? "Checked out"
        : d.overdue ? `Should have left ${day(d.checkOutDate)}`
        : d.bookingStatus === "checked_in" ? "Not checked out"
        : "Never checked in"
      }
      detail={[
        d.nextArrivalBookingId ? "new guest arrives today" : null,
        d.lateCheckoutRequestStatus ? `late check-out ${d.lateCheckoutRequestStatus}` : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {access.checkin && d.bookingStatus === "checked_in" && (
        <StayButton bookingId={d.bookingId} to="checked_out" who={`${d.guestDisplay}, ${d.villaCode ?? "villa"}`} />
      )}
      {open(`/dashboard/bookings/${d.bookingId}`, "Open booking")}
    </Row>
  ));

  const cleaning = desk.cleaning.rows.map((c) => (
    <Row
      key={c.villaId}
      title={c.villaCode}
      tone={c.arrivalToday ? "danger" : "warn"}
      state={cleaningWords(c)}
      detail={[
        c.arrivalToday ? "guest arrives today" : c.departureToday ? "check-out today" : null,
        cleaner(c),
        c.openTasks > 1 ? `${c.openTasks} cleaning tasks open` : null,
        c.late,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {cleaningButtons(c)}
    </Row>
  ));

  const guests = desk.guests.rows.map((g) => (
    <Row
      key={g.key}
      title={[g.villaName, g.personName ?? g.title].filter(Boolean).join(" · ")}
      tone={(g.slaAgeMs ?? 0) >= 4 * 3_600_000 ? "danger" : "warn"}
      state={`Waiting ${formatAge(g.slaAgeMs)}`}
      detail={g.lastMessagePreview}
    >
      {open(`/dashboard/inbox?c=${encodeURIComponent(g.key)}`, "Answer")}
    </Row>
  ));

  const channels = desk.channels.rows.map((i) => (
    <Row key={i.key} title={i.title} tone={i.severity === "critical" ? "danger" : "warn"} state={i.severity === "critical" ? "Urgent" : "Problem"} detail={i.detail}>
      {open(i.href, "See what to do")}
    </Row>
  ));

  const conflicts = [
    ...desk.conflicts.platform.map((c) => (
      <Row
        key={c.id}
        title={`${c.villaName} · ${c.guest}`}
        tone="danger"
        state="Two bookings, same nights"
        detail={`${c.platform} ${day(c.checkIn)} to ${day(c.checkOut)}${c.against ? ` against ${c.against.guest} (${c.against.code})` : " against blocked nights"}`}
      >
        {open(`/dashboard/channels/manager#conflict-${c.id}`, "Decide")}
      </Row>
    )),
    ...desk.conflicts.calendar.map((c) => (
      <Row key={c.id} title={[c.villaCode, c.bookingCode].filter(Boolean).join(" · ") || "Calendar"} tone="danger" state="Calendar clash" detail={c.description}>
        {open("/dashboard/integrations/conflicts", "Open conflicts")}
        {c.bookingId && open(`/dashboard/bookings/${c.bookingId}`, "Open booking")}
      </Row>
    )),
  ];

  const unpaid = desk.unpaid.rows.map((i) => {
    const checkIn = i.fingerprint.split("|")[1] ?? today;
    return (
      <Row
        key={i.key}
        title={[i.villa, i.guest ?? "Guest"].filter(Boolean).join(" · ")}
        tone={i.severity === "critical" || i.severity === "high" ? "danger" : "warn"}
        state="Not paid"
        detail={[
          access.money && i.moneyMinor !== null ? `${formatMoneyMinor(i.moneyMinor, i.currency ?? "USD")} due` : null,
          checkIn < today ? `checked in ${day(checkIn)}` : checkIn === today ? "arrives today" : `arrives ${day(checkIn)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {open(`/dashboard/bookings/${i.entityId}`, "Open booking")}
      </Row>
    );
  });

  const payments = desk.payments.rows.map((i) => (
    <Row key={i.key} title={[i.villa, i.title].filter(Boolean).join(" · ")} tone="danger" state={i.detail}>
      {open(i.href, "See what to do")}
    </Row>
  ));

  const notReadyCount = desk.arrivals.rows.filter((a) => a.notReady).length;
  const sections = orderSections(
    [
      {
        id: "arrivals", short: "Arrivals", title: "Arrivals today", show: access.bookings, rows: arrivals,
        failed: desk.arrivals.failed || (arrivals.length > 0 && desk.arrivals.cleaningFailed),
        todo: desk.arrivals.rows.filter((a) => !a.inHouse).length, urgent: notReadyCount > 0,
        empty: "No arrivals today.", note: notReadyCount > 0 ? `${notReadyCount} not ready` : null,
        more: "/dashboard/front-office/arrivals",
      },
      {
        id: "departures", short: "Departures", title: "Departures today", show: access.bookings, rows: departures, failed: desk.departures.failed,
        todo: desk.departures.rows.filter((d) => d.bookingStatus !== "checked_out").length, urgent: false,
        empty: "No departures today.", note: null, more: "/dashboard/front-office/departures",
      },
      {
        id: "cleaning", short: "Cleaning", title: "Cleaning not done", show: access.cleaning, rows: cleaning, failed: desk.cleaning.failed,
        todo: cleaning.length, urgent: desk.cleaning.rows.some((c) => c.arrivalToday),
        empty: desk.cleaning.underArrivals > 0 ? "Only the villas under Arrivals today still need cleaning." : "No cleaning left to do.",
        note: cleaning.length > 0 && desk.cleaning.underArrivals > 0 ? `${desk.cleaning.underArrivals} more under Arrivals` : null,
        more: "/dashboard/operations/turnovers",
      },
      {
        id: "guests", short: "Guests", title: "Guests waiting for an answer", show: true, rows: guests, failed: desk.guests.failed,
        todo: guests.length, urgent: false, empty: "No guest is waiting for an answer.", note: null, more: "/dashboard/inbox",
      },
      {
        id: "channels", short: "Channels", title: "Channel problems", show: access.channels, rows: channels, failed: desk.channels.failed,
        todo: channels.length, urgent: desk.channels.rows.some((i) => i.severity === "critical"),
        empty: "No problems reported. This covers only the platforms you have connected.", note: null, more: "/dashboard/channels/status",
      },
      {
        id: "conflicts", short: "Double", title: "Double bookings", show: access.channels, rows: conflicts, failed: desk.conflicts.failed,
        todo: conflicts.length, urgent: conflicts.length > 0, empty: "No double bookings found in your connected platforms and calendar links.", note: null, more: "/dashboard/channels/manager",
      },
      {
        // Shown only when there is something: most mornings there is not.
        id: "payments", short: "Payments", title: "Payments to sort out", show: access.payments && (payments.length > 0 || desk.payments.failed), rows: payments,
        failed: desk.payments.failed, todo: payments.length, urgent: payments.length > 0, empty: "", note: null, more: "/dashboard/direct-bookings/deposits",
      },
      {
        id: "unpaid", short: "Unpaid", title: "Unpaid bookings", show: access.bookings, rows: unpaid, failed: desk.unpaid.failed,
        todo: unpaid.length, urgent: false, empty: "No unpaid direct bookings arriving in the next 7 days.",
        note: unpaid.length >= 100 ? "Only the first 100 are shown" : null,
        more: "/dashboard/bookings",
      },
    ]
      .filter((s) => s.show && (!only || only.includes(s.id as DeskSectionId)))
      .sort((a, b) => (only ? only.indexOf(a.id as DeskSectionId) - only.indexOf(b.id as DeskSectionId) : 0)),
  );

  // An empty list takes one line at the end instead of a card.
  const quiet = sections.filter((s) => s.rows.length === 0 && !s.failed);
  const busy = sections.filter((s) => !quiet.includes(s));

  return (
    <section aria-label="Today's desk" className="mb-4">
      {desk.staffFailed && (
        <p role="alert" className="text-[13px] text-danger">The cleaner list could not be loaded. Reload the page to assign.</p>
      )}
      <div className="desk-cols">
        {twoColumns(busy).map((col, i) => (
          <div key={i} className="desk-col">
            {col.map(({ s, order }) => {
              const Icon = ICON[s.id];
              return (
                <div key={s.id} id={`desk-${s.id}`} className="desk-card" style={{ order }}>
                  <div className="desk-head">
                    <span className="tile" data-tone={s.urgent ? "danger" : undefined} aria-hidden><Icon width={18} height={18} /></span>
                    <h2>{s.title}</h2>
                    <span className="n">{s.rows.length}</span>
                    {s.note && <HandoffBadge tone={s.id === "arrivals" ? "danger" : undefined}>{s.note}</HandoffBadge>}
                    <Link href={s.more} aria-label={`View all: ${s.title}`}>View all</Link>
                  </div>
                  {s.failed && (
                    <p role="alert" className="desk-say text-danger">
                      {s.rows.length > 0 ? "Part of this list could not be loaded." : "This could not be loaded."} Reload the page before you rely on it.
                    </p>
                  )}
                  {s.id === "cleaning" && access.assign && !desk.staffFailed && desk.staff.length === 0 && (
                    <p className="desk-say">
                      No cleaners to assign yet. <Link href="/dashboard/settings/team">Add a housekeeper to the team</Link>
                    </p>
                  )}
                  <ul>{s.rows.slice(0, SHOWN)}</ul>
                  {s.rows.length > SHOWN && (
                    <details>
                      <summary>Show {s.rows.length - SHOWN} more</summary>
                      <ul>{s.rows.slice(SHOWN)}</ul>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {quiet.length > 0 && (
        <ul className="desk-quiet" aria-label="Nothing to do here">
          {quiet.map((s) => (
            <li key={s.id} id={`desk-${s.id}`}>
              <span className="tile" data-tone="ok" aria-hidden><Check width={16} height={16} /></span>
              <span>
                <Link href={s.more}>{s.title}</Link>
                <small>{s.empty}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DeskSkeleton() {
  return (
    <section aria-label="Today's desk" aria-busy className="mb-4">
      <Card className="p-4">
        <p className="m-0 text-[13px] text-ink-2">Loading today&apos;s arrivals, cleaning and messages…</p>
      </Card>
    </section>
  );
}
