import type { Metadata } from "next";
import Link from "next/link";
import { BillingHead } from "@/components/billing/billing-head";
import { PLAN } from "@/components/billing/words";
import { FigureStrip, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { getOrgUsageSummary } from "@/lib/billing/entitlements";
import { LIMIT_LABELS, UPGRADE_PATH, usageLevel, usagePercent } from "@/lib/billing/entitlements-pure";
import { humanize } from "@/lib/display";

export const metadata: Metadata = { title: "What is used" };
export const dynamic = "force-dynamic";

const GROUP: Record<string, string> = { ai_agent: "Assistants", cabinet: "Workplaces", feature: "Also", integration: "Connections" };
const NAME = { "limit.villa_count": "Villas", "limit.project_count": "Projects", "limit.user_seats": "People in the team" } as const;
const SAYS = { ok: "", warn: "Almost all of it is used.", full: "All of it is used.", over: "More than the plan allows." } as const;

/** What the plan gives and how much of it is taken. Only the caller's own company. */
export default async function PlanUsagePage() {
  const orgId = await requireOrgId();
  const summary = await getOrgUsageSummary(orgId).catch(() => null);
  const groups = new Map<string, string[]>();
  for (const f of summary?.plan.features ?? []) {
    const names = groups.get(f.category) ?? [];
    groups.set(f.category, [...names, f.displayName]);
  }
  const rows = (summary?.usage ?? []).map((u) => {
    const capped = u.defined && u.limit !== null && !summary?.exempt;
    return { code: u.code, now: Number(u.current), limit: capped ? Number(u.limit) : null, level: capped ? usageLevel(u.current, u.limit) : ("ok" as const), share: capped ? (usagePercent(u.current, u.limit) ?? 0) / 100 : 0 };
  });
  const [villas, ...rest] = rows;

  return (
    <div className="work">
      <BillingHead current="What is used" title="What is used" lead="How many villas, projects and people your plan allows, and how many you have." />
      {!summary ? (
        <p className="case-none text-danger" role="alert">
          The numbers could not be read. Nothing is blocked. Reload the page.
        </p>
      ) : !summary.plan.hasSubscription ? (
        <WorkEmpty photo="villa-hillside" title="No subscription yet" actions={<Link href={UPGRADE_PATH} className="btn btn-primary">See the plans</Link>}>
          Until you choose a plan, nothing is limited.
        </WorkEmpty>
      ) : (
        <>
          {villas && (
            <FigureStrip
              lead={{ label: LIMIT_LABELS[villas.code].noun, value: villas.limit === null ? villas.now : `${villas.now} of ${villas.limit}`, share: villas.limit === null ? undefined : villas.share, sub: villas.limit === null ? "as many as you like" : SAYS[villas.level] || undefined }}
              rest={[
                ...rest.map((r) => ({ label: NAME[r.code], value: r.limit === null ? r.now : `${r.now} of ${r.limit}`, sub: r.limit === null ? "as many as you like" : SAYS[r.level] || "there is room", tone: r.level === "over" || r.level === "full" ? ("danger" as const) : undefined })),
                { label: "Plan", value: PLAN[summary.plan.planCode ?? ""] ?? summary.plan.planName, sub: summary.exempt ? "free for you" : undefined },
              ]}
            />
          )}
          <p className="case-text">
            {summary.exempt
              ? "Your company uses Arconique without limits."
              : summary.mode === "enforce"
                ? "When a limit is reached, a new villa, project or person can be added only after you change the plan."
                : "When a limit is reached, nothing is blocked now. We only show it."}{" "}
            What the assistants spend is counted <Link href="/dashboard/settings/ai-agents">on their own page</Link>.
          </p>
          <WorkCard title="Your plan includes">
            {groups.size === 0 ? (
              <p className="case-none">There is no list for this plan.</p>
            ) : (
              <dl className="plan-has">
                {[...groups].map(([k, names]) => (
                  <div key={k}>
                    <dt>{GROUP[k] ?? humanize(k)}</dt>
                    <dd>{names.join(", ")}</dd>
                  </div>
                ))}
              </dl>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
