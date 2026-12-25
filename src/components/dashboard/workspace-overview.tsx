import Link from "next/link";
import {
  BadgeDollarSign, BedDouble, Boxes, Building2, CalendarDays, CalendarOff, CalendarPlus, ClipboardList, ConciergeBell, Droplets,
  FileText, Gauge, Home, KeyRound, ListPlus, RadioTower, Settings, Sparkles, Star, UserSearch, Users, Wallet, type LucideIcon,
} from "lucide-react";
import type { AgentActivitySummary } from "@/features/dashboard/dashboard-cabinet-queries";
import { humanize } from "@/lib/display";

/** Lower half of the overview (/dashboard). Presentational: data comes in from the page. */

const RUN: Record<string, { text: string; tone: "ok" | "warn" | "danger" }> = {
  completed: { text: "Done", tone: "ok" },
  running: { text: "Running now", tone: "ok" },
  requires_review: { text: "Waiting for your review", tone: "warn" },
  refused: { text: "Stopped by a safety rule", tone: "danger" },
  blocked: { text: "Needs setup", tone: "danger" },
  failed: { text: "Failed, will try again", tone: "danger" },
};

function ago(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

export function AgentActivityCard({ activity }: { activity: AgentActivitySummary }) {
  const cost = Number(activity.costMinorUsd) / 100;
  return (
    <section className="soft-card">
      <div className="soft-head">
        <div>
          <h2>AI assistants</h2>
          <p>Last 24 hours{cost > 0 ? `, $${cost.toFixed(2)} spent` : ""}</p>
        </div>
        <Link href="/dashboard/ai">Open</Link>
      </div>
      {activity.rows.length === 0 ? (
        <p className="soft-none">Nothing has run in the last 24 hours.</p>
      ) : (
        <ul className="soft-list">
          {activity.rows.map((row) => {
            const run = RUN[row.lastStatus] ?? { text: humanize(row.lastStatus), tone: "warn" as const };
            return (
              <li key={row.agentKey}>
                <span className="tile" data-tone={run.tone} aria-hidden><Sparkles width={17} height={17} /></span>
                <span className="t">
                  <b>{humanize(row.agentKey)}</b>
                  <small>{run.text}, {ago(row.lastRunAt)}</small>
                </span>
                <span className="r">{row.runs} {row.runs === 1 ? "run" : "runs"}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const QUICK_ACTIONS: { icon: LucideIcon; label: string; href: string }[] = [
  { icon: CalendarPlus, label: "New booking", href: "/dashboard/bookings" },
  { icon: FileText, label: "Issue statement", href: "/dashboard/finance/statements" },
  { icon: CalendarOff, label: "Block dates", href: "/dashboard/availability" },
  { icon: Star, label: "Comp guest", href: "/dashboard/guests" },
  { icon: ListPlus, label: "New task", href: "/dashboard/tasks" },
  { icon: UserSearch, label: "Find a guest", href: "/dashboard/guests" },
];

export function QuickActions() {
  return (
    <section className="act-band" style={{ "--band": "url(/os/bands/villa-pool.webp)" } as React.CSSProperties}>
      <h2>Quick <em>actions</em></h2>
      <div className="act-grid">
        {QUICK_ACTIONS.map(({ icon: Icon, label, href }) => (
          <Link key={label} href={href}>
            <Icon width={21} height={21} strokeWidth={1.6} aria-hidden />
            <span>{label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

export interface CabinetMapCounts {
  villas: number;
  owners: number;
  projects: number;
  activeBookings: number;
  occupancyYtd: number;
  upcomingCheckIns: number;
  openMaintenance: number;
  ownerStayRequestsPending: number;
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function CabinetMap({ counts: c }: { counts: CabinetMapCounts }) {
  const groups: { title: string; items: { icon: LucideIcon; name: string; href: string; note: string; attn?: boolean }[] }[] = [
    {
      title: "Bookings",
      items: [
        { icon: BedDouble, name: "Bookings", href: "/dashboard/bookings", note: `${many(c.activeBookings, "guest stay")} now` },
        { icon: CalendarDays, name: "Calendar", href: "/dashboard/bookings/calendar", note: `${c.occupancyYtd}% occupied this year` },
        { icon: RadioTower, name: "Channels", href: "/dashboard/channels", note: "Airbnb, Booking.com and others" },
        { icon: BadgeDollarSign, name: "Rate plans", href: "/dashboard/bookings/rates", note: `Prices for ${many(c.villas, "villa")}` },
      ],
    },
    {
      title: "Every day",
      items: [
        { icon: KeyRound, name: "Front office", href: "/dashboard/front-office", note: `${many(c.upcomingCheckIns, "arrival")} in 14 days` },
        {
          icon: ClipboardList, name: "Operations", href: "/dashboard/operations", attn: c.openMaintenance > 0,
          note: c.openMaintenance > 0 ? `${many(c.openMaintenance, "repair")} open` : "No open repairs",
        },
        { icon: ConciergeBell, name: "Concierge", href: "/dashboard/concierge", note: "Requests from guests" },
        { icon: Boxes, name: "Stock", href: "/dashboard/inventory", note: "Supplies and minimums" },
      ],
    },
    {
      title: "Portfolio",
      items: [
        { icon: Home, name: "Villas", href: "/dashboard/villas", note: many(c.villas, "villa") },
        { icon: Building2, name: "Projects", href: "/dashboard/projects", note: many(c.projects, "project") },
        { icon: Users, name: "Owners", href: "/dashboard/owners", note: many(c.owners, "owner") },
        {
          icon: CalendarPlus, name: "Owner stays", href: "/dashboard/owner-stays/requests", attn: c.ownerStayRequestsPending > 0,
          note: c.ownerStayRequestsPending > 0 ? `${c.ownerStayRequestsPending} waiting for you` : "Nothing waiting",
        },
      ],
    },
    {
      title: "Company",
      items: [
        { icon: Wallet, name: "Finance", href: "/dashboard/finance", note: "Statements and payouts" },
        { icon: Droplets, name: "Utilities", href: "/dashboard/utilities/readings", note: "Meter readings" },
        { icon: Gauge, name: "AI assistants", href: "/dashboard/ai", note: "What they did and spent" },
        { icon: Settings, name: "Settings", href: "/dashboard/settings", note: "Team, access, branding" },
      ],
    },
  ];
  return (
    <section className="soft-card cab-dir">
      <div className="soft-head"><h2>Every <em>cabinet</em></h2></div>
      <div className="cols">
        {groups.map((g) => (
          <div key={g.title}>
            <h3>{g.title}</h3>
            <ul>
              {g.items.map(({ icon: Icon, name, href, note, attn }) => (
                <li key={name}>
                  <Link href={href}>
                    <span className="tile" data-tone={attn ? "danger" : undefined} aria-hidden><Icon width={18} height={18} strokeWidth={1.7} /></span>
                    <span className="t"><b>{name}</b><small>{note}</small></span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
