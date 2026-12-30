import Link from "next/link";
import {
  BadgeDollarSign, BedDouble, Boxes, Building2, CalendarDays, CalendarOff, CalendarPlus, ClipboardList, ConciergeBell, Droplets,
  FileText, Gauge, Home, KeyRound, ListPlus, RadioTower, Settings, Sparkles, Star, UserSearch, Users, Wallet, type LucideIcon,
} from "lucide-react";
import type { AgentActivitySummary } from "@/features/dashboard/dashboard-cabinet-queries";
import { humanize } from "@/lib/display";
import { pageOpener } from "@/features/keystone/section-gate";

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

export async function AgentActivityCard({ activity }: { activity: AgentActivitySummary }) {
  const opens = await pageOpener();
  const cost = Number(activity.costMinorUsd) / 100;
  return (
    <section className="soft-card">
      <div className="soft-head">
        <div>
          <h2>AI assistants</h2>
          <p>Last 24 hours{cost > 0 ? `, $${cost.toFixed(2)} spent` : ""}</p>
        </div>
        {opens("/dashboard/ai") && <Link href="/dashboard/ai">Open</Link>}
      </div>
      {activity.rows.length === 0 ? (
        <p className="soft-none">Nothing has run in the last 24 hours.</p>
      ) : (
        <ul className="soft-list run-list">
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

export async function QuickActions() {
  const opens = await pageOpener();
  return (
    <section className="act-band" style={{ "--band": "url(/os/bands/villa-pool.webp)" } as React.CSSProperties}>
      <h2>Quick <em>actions</em></h2>
      <div className="act-grid">
        {QUICK_ACTIONS.filter((a) => opens(a.href)).map(({ icon: Icon, label, href }) => (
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

export async function CabinetMap({ counts: c }: { counts: CabinetMapCounts }) {
  const opens = await pageOpener();
  const groups: { title: string; items: { icon: LucideIcon; name: string; href: string; note: string; value?: string | number; attn?: boolean }[] }[] = [
    {
      title: "Bookings",
      items: [
        { icon: BedDouble, name: "Bookings", href: "/dashboard/bookings", value: c.activeBookings, note: c.activeBookings === 1 ? "Guest stay now" : "Guest stays now" },
        { icon: CalendarDays, name: "Calendar", href: "/dashboard/bookings/calendar", value: `${Math.round(c.occupancyYtd)}%`, note: "Occupied this year" },
        { icon: RadioTower, name: "Channels", href: "/dashboard/channels", note: "Airbnb, Booking.com" },
        { icon: BadgeDollarSign, name: "Rate plans", href: "/dashboard/bookings/rates", note: "Prices and seasons" },
      ],
    },
    {
      title: "Every day",
      items: [
        { icon: KeyRound, name: "Front office", href: "/dashboard/front-office", value: c.upcomingCheckIns, note: "Arrivals in 14 days" },
        {
          icon: ClipboardList, name: "Operations", href: "/dashboard/operations", attn: c.openMaintenance > 0,
          value: c.openMaintenance, note: "Repairs open",
        },
        { icon: ConciergeBell, name: "Concierge", href: "/dashboard/concierge", note: "Requests from guests" },
        { icon: Boxes, name: "Stock", href: "/dashboard/inventory", note: "Supplies and minimums" },
      ],
    },
    {
      title: "Portfolio",
      items: [
        { icon: Home, name: "Villas", href: "/dashboard/villas", value: c.villas, note: "Homes you manage" },
        { icon: Building2, name: "Projects", href: "/dashboard/projects", value: c.projects, note: "Groups of villas" },
        { icon: Users, name: "Owners", href: "/dashboard/owners", value: c.owners, note: "Villas and payouts" },
        {
          icon: CalendarPlus, name: "Owner stays", href: "/dashboard/owner-stays/requests", attn: c.ownerStayRequestsPending > 0,
          value: c.ownerStayRequestsPending, note: "Waiting for you",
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
  const open = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => opens(i.href)) }))
    .filter((g) => g.items.length > 0);
  return (
    <section className="soft-card cab-dir">
      <div className="soft-head"><h2>Every <em>cabinet</em></h2></div>
      {open.map((g) => (
        <div key={g.title} className="row">
          <h3>{g.title}</h3>
          <ul>
            {g.items.map(({ icon: Icon, name, href, note, value, attn }) => (
              <li key={name}>
                <Link href={href} data-attn={attn ? "" : undefined}>
                  <Icon width={21} height={21} strokeWidth={1.6} aria-hidden />
                  <span className="t"><b>{name}</b><small>{note}</small></span>
                  {value !== undefined && <span className="v">{value}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
