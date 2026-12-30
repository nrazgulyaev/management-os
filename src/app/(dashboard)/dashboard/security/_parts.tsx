import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

export const HOME = "/dashboard/security";
const TABS = [
  ["", "Today"],
  ["/cameras", "Cameras"],
  ["/auth", "Who signs in"],
  ["/events", "History"],
] as const;

export function SecurityHead({ on, title, lead, actions }: { on: (typeof TABS)[number][0]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Security">
        {TABS.map(([path, label]) => (
          <Link key={path} href={`${HOME}${path}`} aria-current={path === on ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
