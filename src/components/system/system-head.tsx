import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  ["/dashboard/system", "Overview"],
  ["/dashboard/system/health", "Database"],
  ["/dashboard/system/storage", "Files"],
  ["/dashboard/system/deployment", "Before a release"],
] as const;

export function SystemHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="System">
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
