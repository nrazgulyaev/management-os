import Link from "next/link";
import { Forbidden } from "@/components/ui/state";

const TABS = [
  ["site", "Booking site"],
  ["coupons", "Coupons"],
  ["offers", "Personal offers"],
] as const;

export function SiteHeader({ on, title, sub, actions }: { on: (typeof TABS)[number][0]; title: string; sub: string; actions?: React.ReactNode }) {
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/direct-bookings">Direct bookings</Link> / <span>{title}</span>
          </div>
          <h1>{title}</h1>
          <p className="text-sm text-ink-3 mt-2 max-w-[680px]">{sub}</p>
        </div>
        {actions && <div className="actions flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/dashboard/direct-bookings/${key}`} className={`btn btn-sm ${key === on ? "btn-secondary" : "btn-ghost"}`} aria-current={key === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export const SiteForbidden = () => (
  <Forbidden title="The booking site is restricted" reason="Ask a director or booking manager to set it up." homeHref="/dashboard/direct-bookings" homeLabel="Back to direct bookings" />
);
