import Link from "next/link";
import { UpgradeButton } from "@/app/(dashboard)/dashboard/billing/upgrade/upgrade-button";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { formatMoneyMinor } from "@/lib/money";
import { BillingHead } from "./billing-head";

export interface Plan {
  packagingKey: string;
  planKind: string;
  tierKey: string;
  displayName: string;
  /** What it allows: "Up to 10 villas, 3 projects, 15 people". */
  allows: string;
  priceMinor: bigint;
  currency: string;
  canBuy: boolean;
}

const KIND: [string, string, string][] = [
  ["management-only", "Management", "Bookings, cleaning, owners and money of the villas you run"],
  ["bundle", "Management and Development together", "Also building and selling: works, investors, buyers"],
  ["development-only", "Development", "Only building and selling"],
];
const TIER: Record<string, string> = { starter: "Starter", pro: "Pro", scale: "Scale", enterprise: "Enterprise" };

/** The plans on the Management OS page: rows by kind, the current one marked. */
export function PlansList({ plans, current, cycle, note }: { plans: Plan[]; current: string | null; cycle: "monthly" | "annual"; note: string | null }) {
  const mine = plans.find((p) => p.packagingKey === current);
  return (
    <div className="work">
      <BillingHead
        current="Plans"
        title="Plans"
        lead={mine ? `You have ${TIER[mine.tierKey]}, ${KIND.find((k) => k[0] === mine.planKind)?.[1]}. A new plan starts with the next payment.` : "Choose by the number of villas. You can change the plan at any time."}
      />
      {note && (
        <p className="pay-says" role="status">
          {note}
        </p>
      )}
      <nav className="work-seg site-seg" aria-label="How to pay">
        <Link href="/dashboard/billing/upgrade" aria-current={cycle === "monthly" ? "page" : undefined}>
          Pay every month
        </Link>
        <Link href="/dashboard/billing/upgrade?cycle=annual" aria-current={cycle === "annual" ? "page" : undefined}>
          Pay once a year
        </Link>
      </nav>
      {plans.length === 0 && (
        <WorkEmpty photo="villa-pool-2" title="No plans to choose now">
          Write to support@arconique.com, and we help you choose.
        </WorkEmpty>
      )}
      {KIND.map(([kind, title, about]) => {
        const rows = plans.filter((p) => p.planKind === kind);
        return (
          rows.length > 0 && (
            <WorkCard key={kind} title={title} note={about}>
              <ul className="plans">
                {rows.map((p) => {
                  const own = p.tierKey === "enterprise";
                  return (
                    <li key={p.packagingKey} data-mine={p.packagingKey === current || undefined}>
                      <b>{TIER[p.tierKey] ?? p.tierKey}</b>
                      <span className="price">
                        {own ? "By agreement" : formatMoneyMinor(p.priceMinor, p.currency)}
                        {!own && <small>{cycle === "annual" ? "a year" : "a month"}</small>}
                      </span>
                      <span className="allows">{p.allows}</span>
                      <div className="acts">
                        {p.packagingKey === current ? (
                          <>
                            <StateDot tone="ok">Your plan</StateDot>
                            <a href="/api/billing/portal" className="btn btn-sm btn-ghost">
                              Payments
                            </a>
                          </>
                        ) : own ? (
                          <a href="mailto:support@arconique.com?subject=Enterprise%20plan" className="btn btn-sm btn-ghost">
                            Write to us
                          </a>
                        ) : p.canBuy ? (
                          <UpgradeButton packagingKey={p.packagingKey} displayName={TIER[p.tierKey] ?? p.tierKey} billingCycle={cycle} scope="mgmt" />
                        ) : (
                          <StateDot tone="quiet">Not on sale yet</StateDot>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )
        );
      })}
    </div>
  );
}
