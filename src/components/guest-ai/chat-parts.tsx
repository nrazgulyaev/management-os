import Link from "next/link";
import { VillaThumb, WorkHead } from "@/components/dashboard/work-page";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";

export const CHATS = "/dashboard/concierge";
const TABS = [
  [CHATS, "Conversations"],
  ["/dashboard/guest-ai/handoffs", "Asked for us"],
  ["/dashboard/guest-ai/sessions", "All chats"],
  ["/dashboard/guest-ai/handoffs/metrics", "How fast we answer"],
  ["/dashboard/guest-ai/storage", "Files"],
] as const;

export function ChatTabs({ on }: { on: (typeof TABS)[number][0] }) {
  return (
    <nav className="work-seg site-seg" aria-label="Concierge">
      {TABS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function ChatHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={on === CHATS ? { href: "/dashboard/front-office", label: "Front desk" } : { href: CHATS, label: "Concierge" }} title={title} lead={lead} actions={actions} />
      <ChatTabs on={on} />
    </>
  );
}

export const photosOf = (rows: { villaId: string | null }[]) =>
  getVillaHeroUrls([...new Set(rows.flatMap((r) => (r.villaId ? [r.villaId] : [])))]).catch((): Record<string, string> => ({}));

/** The first two cells of a row: whose chat it is. */
export function GuestCell({ row, href, photos }: { row: { villaId: string | null; villaCode: string | null; bookingCode: string | null; guestName: string | null }; href: string; photos: Record<string, string> }) {
  return (
    <>
      <VillaThumb url={row.villaId ? photos[row.villaId] : undefined} code={row.villaCode} />
      <div className="who">
        <Link href={href}>{row.guestName ?? "Guest without a name"}</Link>
        <small>{[row.villaCode, row.bookingCode].filter(Boolean).join(", ")}</small>
      </div>
    </>
  );
}

export function Filter({ options, now, label }: { options: { key: string; label: string }[]; now: string; label: string }) {
  return (
    <nav className="work-seg" aria-label={label}>
      {options.map((o) => (
        <Link key={o.key} href={o.key ? `?show=${o.key}` : "?"} scroll={false} aria-current={o.key === now ? "page" : undefined}>
          {o.label}
        </Link>
      ))}
    </nav>
  );
}
