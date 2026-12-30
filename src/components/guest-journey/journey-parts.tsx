import Link from "next/link";
import { VillaThumb, WorkHead } from "@/components/dashboard/work-page";
import type { StayOfRow } from "@/features/guest-journey/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";

export const HOME = "/dashboard/guest-journey";
const TABS = [
  ["", "Offers now"],
  ["/rules", "Rules"],
  ["/runs", "History"],
  ["/reviews", "Reviews"],
] as const;

export function JourneyTabs({ on }: { on: (typeof TABS)[number][0] }) {
  return (
    <nav className="work-seg site-seg" aria-label="Guest journey">
      {TABS.map(([path, label]) => (
        <Link key={path} href={`${HOME}${path}`} aria-current={path === on ? "page" : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function JourneyHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={on ? { href: HOME, label: "Guest journey" } : { href: "/dashboard/pricing", label: "Revenue" }} title={title} lead={lead} actions={actions} />
      <JourneyTabs on={on} />
    </>
  );
}

export const photosOf = (rows: StayOfRow[]) =>
  getVillaHeroUrls([...new Set(rows.flatMap((r) => (r.villaId ? [r.villaId] : [])))]).catch((): Record<string, string> => ({}));

/** The first two cells of a row: whose stay it is. */
export function StayCell({ row, bookingId, photos }: { row: StayOfRow; bookingId: string | null; photos: Record<string, string> }) {
  const name = row.guestName ?? "Guest without a name";
  return (
    <>
      <VillaThumb url={row.villaId ? photos[row.villaId] : undefined} code={row.villaCode ?? ""} />
      <div className="who">
        {bookingId ? <Link href={`/dashboard/bookings/${bookingId}`}>{name}</Link> : <b>{name}</b>}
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
