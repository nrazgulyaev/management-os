import { ChannelName } from "@/components/channels/channel-mark";
import Link from "next/link";
import { ArrowUpRight, CalendarX2, Check, ChevronRight, CreditCard, LogIn, LogOut, MessageCircle, RadioTower, Sparkles, Wallet, type LucideIcon } from "lucide-react";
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

/** Roughly how tall one row of a list is, in pixels. */
const ROW_PX: Record<string, number> = { cleaning: 146, guests: 136, conflicts: 150, channels: 100 };

const cardPx = (s: { id: string; rows: unknown[] }) =>
  106 + (s.id === "unpaid" ? 76 : 0) + Math.min(s.rows.length, SHOWN) * (ROW_PX[s.id] ?? 79);

type Placed<T> = { s: T; order: number };

/** The split into two columns with the least difference in height. */
function bestSplit<T extends { id: string; rows: unknown[] }>(all: Placed<T>[]): { cols: Placed<T>[][]; gap: number } {
  const px = all.map(({ s }) => cardPx(s));
  const total = px.reduce((sum, h) => sum + h, 0);
  let best = 0;
  let gap = Infinity;
  // At most seven lists, so every split is tried. The first list stays on the left.
  for (let right = 0; right < 1 << all.length; right += 2) {
    const height = px.reduce((sum, h, i) => sum + (right & (1 << i) ? h : 0), 0);
    if (Math.abs(total - 2 * height) < gap) {
      gap = Math.abs(total - 2 * height);
      best = right;
    }
  }
  return { cols: [all.filter((_, i) => !(best & (1 << i))), all.filter((_, i) => best & (1 << i))].filter((c) => c.length > 0), gap };
}

/** Taller holes than this are visible; one list then takes the whole width. */
const MAX_GAP = 110;

/** Lists in two columns of equal height; those that would leave a hole beside them go full width. */
function arrange<T extends { id: string; rows: unknown[] }>(sections: T[]): { cols: Placed<T>[][]; wide: Placed<T>[] } {
  const all = sections.map((s, order) => ({ s, order }));
  if (all.length < 2) return { cols: [], wide: all };
  const whole = bestSplit(all);
  if (whole.gap <= MAX_GAP) return { cols: whole.cols, wide: [] };
  if (all.length === 2) return { cols: [], wide: all };
  const tries = all.map((out) => ({ out, ...bestSplit(all.filter((x) => x !== out)) }));
  const best = tries.reduce((a, b) => (b.gap < a.gap ? b : a));
  return best.gap < whole.gap ? { cols: best.cols, wide: [best.out] } : { cols: whole.cols, wide: [] };
}

type Tone = "ok" | "warn" | "danger";

const open = (href: string, label: string) => (
  <Link href={href} className="btn btn-secondary btn-sm min-h-[44px] inline-flex items-center">
    {label}
  </Link>
);

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

function Avatar({ name }: { name: string }) {
  return <span className="tile round" aria-hidden>{initials(name)}</span>;
}

/** The villa's photo; its code when there is none. */
function Thumb({ url, code }: { url: string | undefined; code: string | null }) {
  return (
    <span className="desk-thumb" style={url ? { backgroundImage: `url(${JSON.stringify(url)})` } : undefined} aria-hidden>
      {!url && (code ?? "")}
    </span>
  );
}

function DateTile({ iso, tone }: { iso: string; tone?: Tone }) {
  const [d, m] = day(iso).split(" ");
  return (
    <span className="desk-date" data-tone={tone} aria-hidden>
      <b>{d}</b>
      {m}
    </span>
  );
}

const State = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => (
  <span className="desk-state" data-tone={tone}>{children}</span>
);

/** Not started, in progress, waiting for a check. */
function CleaningSteps({ c, tone }: { c: VillaCleaning; tone: Tone }) {
  if (c.state !== "pending") return null;
  const status = (c.status ?? "open").replace("-", "_");
  const done = status === "in_progress" ? 1 : status === "needs_review" || status === "inspection" ? 2 : 0;
  return (
    <span className="desk-steps" data-tone={tone} aria-hidden>
      {[0, 1, 2].map((i) => <i key={i} data-on={i < done ? "" : undefined} />)}
    </span>
  );
}

/** One line of a list. With `href` the whole line opens it; the buttons stay on top. */
function Row({ lead, title, href, tone, state, detail, aside, children }: {
  lead: React.ReactNode;
  title: string;
  href?: string;
  tone: Tone;
  state: string;
  detail?: React.ReactNode;
  aside?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="desk-row" data-link={href ? "" : undefined}>
      {lead}
      <div className="desk-main">
        <div className="desk-title">{href ? <Link href={href}>{title}</Link> : title}</div>
        <div className="desk-note">
          <State tone={tone}>{state}</State>
          {detail && <span className="min-w-0 break-words">{detail}</span>}
        </div>
      </div>
      {aside}
      {children && <div className="desk-acts">{children}</div>}
      {href && <ChevronRight className="desk-go" width={18} height={18} aria-hidden />}
    </li>
  );
}

/** Two bookings on one time line: where the bars are both filled, they clash. */
function Clash({ a, b }: { a: { name: string; from: string; to: string }; b: { name: string; from: string; to: string } }) {
  const at = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  const start = Math.min(at(a.from), at(b.from));
  const span = Math.max(at(a.to), at(b.to)) - start || 1;
  return (
    <div className="desk-clash">
      {[a, b].map((x, i) => (
        <div key={i}>
          <span className="who">{x.name}<small>{day(x.from)} to {day(x.to)}</small></span>
          <span className="rail" aria-hidden>
            <i style={{ left: `${((at(x.from) - start) / span) * 100}%`, width: `${((at(x.to) - at(x.from)) / span) * 100}%` }} />
          </span>
        </div>
      ))}
    </div>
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
        <CleaningButtons
          villa={c.villaCode}
          taskId={c.taskId}
          turnoverId={c.turnoverId}
          status={c.status}
          assigneeId={c.assigneeId}
          assigneeName={c.assigneeName}
          staff={desk.staff}
          canAssign={access.assign}
          canComplete={access.complete}
        />
    );
  };

  // The cleaner's name is in the picker; without one it is written out.
  const picker = access.cleaning && access.assign && desk.staff.length > 0;
  const cleaner = (c: VillaCleaning) =>
    c.state !== "pending" || (picker && (c.taskId || c.turnoverId)) ? null : (c.assigneeName ?? "no cleaner assigned");
  const cleaningHref = (c: VillaCleaning) =>
    access.cleaning && c.state === "pending"
      ? c.taskId ? `/dashboard/operations/tasks/${c.taskId}` : "/dashboard/operations/turnovers"
      : undefined;

  const arrivals = desk.arrivals.rows.map((a) => {
    const c = a.cleaning;
    const tone: Tone = a.inHouse ? "ok" : a.notReady ? "danger" : c ? "ok" : "warn";
    const photo = desk.photos[a.villaId];
    const words = a.inHouse ? "Checked in" : c ? cleaningWords(c) : "Cleaning status unknown";
    const cleaningLink = a.notReady && c ? cleaningHref(c) : undefined;
    return (
      <li key={a.bookingId} className="stay-card">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          {a.isVip && <span className="vip">VIP</span>}
          <span className="glass">
            <b>{a.villaCode ?? "Villa"}</b>
            {!a.inHouse && desk.checkinTime && <span>from {desk.checkinTime}</span>}
          </span>
        </div>
        <div className="body">
          <div>
            <h3><Link href={`/dashboard/bookings/${a.bookingId}`}>{a.guestDisplay}</Link></h3>
            <p className="meta">
              {[
                a.guestsCount > 0 ? `${a.guestsCount} ${a.guestsCount === 1 ? "guest" : "guests"}` : null,
                a.bookingStatus === "tentative" ? "booking not confirmed yet" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {a.channelName && (
              <p className="meta">
                <ChannelName name={a.channelName} />
              </p>
            )}
          </div>
          <GuestTip lines={a.tip} />
          <div className="clean">
            {c && a.notReady && <CleaningSteps c={c} tone="danger" />}
            <div className="desk-note">
              <State tone={tone}>{cleaningLink ? <Link href={cleaningLink}>{words}</Link> : words}</State>
              {a.notReady && c && [cleaner(c), a.late].filter(Boolean).length > 0 && (
                <span>{[cleaner(c), a.late].filter(Boolean).join(" · ")}</span>
              )}
            </div>
            {a.notReady && c && <div className="desk-acts">{cleaningButtons(c)}</div>}
          </div>
          {access.checkin && a.bookingStatus === "confirmed" && (
            <div className="go">
              <StayButton
                bookingId={a.bookingId}
                to="checked_in"
                who={`${a.guestDisplay}, ${a.villaCode ?? "villa"}`}
                warning={a.notReady ? "The villa is not marked as clean." : undefined}
              />
            </div>
          )}
        </div>
      </li>
    );
  });

  const departures = desk.departures.rows.map((d) => (
    <Row
      key={d.bookingId}
      lead={<Thumb url={desk.photos[d.villaId]} code={d.villaCode} />}
      title={`${d.villaCode ?? "Villa"} · ${d.guestDisplay}`}
      href={`/dashboard/bookings/${d.bookingId}`}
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
      {access.checkin && d.bookingStatus === "checked_in" ? (
        <StayButton bookingId={d.bookingId} to="checked_out" who={`${d.guestDisplay}, ${d.villaCode ?? "villa"}`} />
      ) : null}
    </Row>
  ));

  const cleaning = desk.cleaning.rows.map((c) => {
    const tone: Tone = c.arrivalToday ? "danger" : "warn";
    const href = cleaningHref(c);
    return (
      <li key={c.villaId} className="clean-row">
        <Thumb url={desk.photos[c.villaId]} code={c.villaCode} />
        <div className="desk-main">
          <div className="top">
            <h3>{href ? <Link href={href}>{c.villaCode}</Link> : c.villaCode}</h3>
            <State tone={tone}>{cleaningWords(c)}</State>
          </div>
          <CleaningSteps c={c} tone={tone} />
          <p className="meta">
            {[
              c.arrivalToday ? "guest arrives today" : c.departureToday ? "check-out today" : "no guest today",
              cleaner(c),
              c.openTasks > 1 ? `${c.openTasks} cleaning tasks open` : null,
              c.late,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="desk-acts">{cleaningButtons(c)}</div>
        </div>
      </li>
    );
  });

  const guests = desk.guests.rows.map((g) => {
    const name = g.personName ?? g.title;
    const long = (g.slaAgeMs ?? 0) >= 4 * 3_600_000;
    return (
      <li key={g.key} className="msg-row">
        <Avatar name={name} />
        <div className="desk-main">
          <div className="top">
            <h3>{name}{g.villaName && <small>{g.villaName}</small>}</h3>
            <State tone={long ? "danger" : "warn"}>Waiting {formatAge(g.slaAgeMs)}</State>
          </div>
          <Link className="bubble" href={`/dashboard/inbox?c=${encodeURIComponent(g.key)}`}>
            <span>{g.lastMessagePreview || "Open the conversation"}</span>
            <b>Answer <ArrowUpRight width={15} height={15} aria-hidden /></b>
          </Link>
        </div>
      </li>
    );
  });

  const channels = desk.channels.rows.map((i) => (
    <Row
      key={i.key}
      lead={<span className="tile" data-tone={i.severity === "critical" ? "danger" : "warn"} aria-hidden><RadioTower width={18} height={18} /></span>}
      title={i.title}
      href={i.href}
      tone={i.severity === "critical" ? "danger" : "warn"}
      state={i.severity === "critical" ? "Urgent" : "Problem"}
      detail={i.detail}
    />
  ));

  const conflicts = [
    ...desk.conflicts.platform.map((c) => (
      <li key={c.id} className="clash-row">
        <div className="top">
          <h3>{c.villaName}</h3>
          <State tone="danger">Two bookings, same nights</State>
        </div>
        {c.against ? (
          <Clash
            a={{ name: `${c.guest}, ${c.platform}`, from: c.checkIn, to: c.checkOut }}
            b={{ name: `${c.against.guest}, ${c.against.code}`, from: c.against.checkIn, to: c.against.checkOut }}
          />
        ) : (
          <p className="meta">{c.guest}, {c.platform} {day(c.checkIn)} to {day(c.checkOut)} against blocked nights</p>
        )}
        <div className="desk-acts">{open(`/dashboard/channels/manager#conflict-${c.id}`, "Decide")}</div>
      </li>
    )),
    ...desk.conflicts.calendar.map((c) => (
      <li key={c.id} className="clash-row">
        <div className="top">
          <h3>{[c.villaCode, c.bookingCode].filter(Boolean).join(" · ") || "Calendar"}</h3>
          <State tone="danger">Calendar clash</State>
        </div>
        <p className="meta">{c.description}</p>
        <div className="desk-acts">
          {open("/dashboard/integrations/conflicts", "Open conflicts")}
          {c.bookingId && open(`/dashboard/bookings/${c.bookingId}`, "Open booking")}
        </div>
      </li>
    )),
  ];

  const unpaid = desk.unpaid.rows.map((i) => {
    const checkIn = i.fingerprint.split("|")[1] ?? today;
    const tone: Tone = i.severity === "critical" || i.severity === "high" ? "danger" : "warn";
    return (
      <Row
        key={i.key}
        lead={<DateTile iso={checkIn} tone={checkIn <= today ? "danger" : undefined} />}
        title={i.guest ?? "Guest"}
        href={`/dashboard/bookings/${i.entityId}`}
        tone={tone}
        state="Not paid"
        detail={[i.villa, checkIn < today ? "already staying" : checkIn === today ? "arrives today" : null].filter(Boolean).join(" · ")}
        aside={access.money && i.moneyMinor !== null ? <span className="desk-sum">{formatMoneyMinor(i.moneyMinor, i.currency ?? "USD")}</span> : undefined}
      />
    );
  });

  // One total per currency; amounts are never added across currencies.
  const owed = new Map<string, bigint>();
  if (access.money) {
    for (const i of desk.unpaid.rows) {
      if (i.moneyMinor !== null) owed.set(i.currency ?? "USD", (owed.get(i.currency ?? "USD") ?? 0n) + BigInt(i.moneyMinor));
    }
  }
  const unpaidTop = owed.size > 0 && (
    <div className="owed">
      <span>Still to be paid</span>
      {[...owed].map(([currency, sum]) => <b key={currency}>{formatMoneyMinor(sum, currency)}</b>)}
    </div>
  );

  const payments = desk.payments.rows.map((i) => (
    <Row
      key={i.key}
      lead={<span className="tile" data-tone="danger" aria-hidden><CreditCard width={18} height={18} /></span>}
      title={[i.villa, i.title].filter(Boolean).join(" · ")}
      href={i.href}
      tone="danger"
      state={i.detail}
    />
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
  // Arrivals are photo cards across the page; the rest goes into two columns.
  const arriving = sections.find((s) => s.id === "arrivals" && !quiet.includes(s));
  const busy = sections.filter((s) => !quiet.includes(s) && s !== arriving);
  const { cols, wide } = arrange(busy);

  const card = (s: (typeof sections)[number], order: number) => {
    const Icon = ICON[s.id];
    const shown = s.id === "arrivals" ? SHOWN + 1 : SHOWN;
    return (
      <div key={s.id} id={`desk-${s.id}`} className="desk-card" data-list={s.id} style={{ order }}>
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
        {s.id === "unpaid" && unpaidTop}
        <ul>{s.rows.slice(0, shown)}</ul>
        {s.rows.length > shown && (
          <details>
            <summary>Show {s.rows.length - shown} more</summary>
            <ul>{s.rows.slice(shown)}</ul>
          </details>
        )}
      </div>
    );
  };

  return (
    <section aria-label="Today's desk" className="mb-4">
      {desk.staffFailed && (
        <p role="alert" className="text-[13px] text-danger">The cleaner list could not be loaded. Reload the page to assign.</p>
      )}
      {arriving && <div className="mb-4">{card(arriving, 0)}</div>}
      {cols.length > 0 && (
        <div className="desk-cols">
          {cols.map((col, i) => (
            <div key={i} className="desk-col">{col.map(({ s, order }) => card(s, order))}</div>
          ))}
        </div>
      )}
      {wide.length > 0 && <div className="desk-col desk-wide">{wide.map(({ s, order }) => card(s, order))}</div>}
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
