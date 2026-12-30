import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  ["/dashboard/ai", "Assistants"],
  ["/dashboard/ai/operations", "Day briefing"],
  ["/dashboard/ai-drafts", "Wait for your yes"],
  ["/dashboard/ai/runs", "What they did"],
  ["/dashboard/ai/usage", "What it costs"],
] as const;

export function AiHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={on === "/dashboard/ai" ? { href: "/dashboard", label: "Home" } : { href: "/dashboard/ai", label: "Assistants" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Assistants">
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={href === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
