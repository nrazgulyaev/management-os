import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  ["/dashboard/notifications/inbox", "For you"],
  ["/dashboard/notifications", "Sent by the system"],
  ["/dashboard/notifications/preferences", "What to send"],
] as const;

export function NoteHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard", label: "Home" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Messages">
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
