import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  ["/dashboard/jobs", "What works by itself"],
  ["/dashboard/jobs/runs", "History"],
  ["/dashboard/jobs/locks", "Stuck work"],
] as const;

export function JobHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Background jobs">
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
