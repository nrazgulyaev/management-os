import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { CRUMB, HOME } from "./_rows";

const TABS = [
  ["site", "Booking site"],
  ["widget", "Widget for your website"],
  ["coupons", "Coupons"],
  ["offers", "Personal offers"],
] as const;

/** The three pages of the company's own booking site share one head. */
export function SiteHeader({ on, title, sub, actions }: { on: (typeof TABS)[number][0]; title: string; sub: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={CRUMB} title={title} lead={sub} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Your booking site">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`${HOME}/${key}`} aria-current={key === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export const SiteForbidden = () => (
  <Forbidden title="The booking site is restricted" reason="Ask a director or booking manager to set it up." homeHref={HOME} homeLabel="Back to direct bookings" />
);
