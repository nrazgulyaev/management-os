import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";

const TABS = [
  { href: "/dashboard/billing", label: "Subscription" },
  { href: "/dashboard/billing/usage", label: "What is used" },
  { href: "/dashboard/billing/upgrade", label: "Plans" },
] as const;

export function BillingHead({ current, title, lead, actions }: { current: (typeof TABS)[number]["label"]; title: string; lead: string; actions?: React.ReactNode }) {
  return (
    <>
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title={title} lead={lead} actions={actions} />
      <nav className="work-seg site-seg" aria-label="Subscription">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} aria-current={t.label === current ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
