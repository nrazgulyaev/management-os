import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  ["/dashboard/guest-stays", "Links"],
  ["/dashboard/guest-stays/security/verifications", "Entry codes"],
  ["/dashboard/guest-stays/security", "Safety"],
] as const;

export function LinksHead({ on, title, lead, safety }: { on: (typeof TABS)[number][0]; title: string; lead: string; safety: boolean }) {
  return (
    <>
      <WorkHead crumb={on === "/dashboard/guest-stays" ? { href: "/dashboard/front-office", label: "Front desk" } : { href: "/dashboard/guest-stays", label: "Guest links" }} title={title} lead={lead} />
      {safety && (
        <nav className="work-seg site-seg" aria-label="Guest links">
          {TABS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}
