import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { Assistant } from "@/components/pricing/autopilot/assistant";
import { Competitors } from "@/components/pricing/autopilot/competitors";
import { Limits } from "@/components/pricing/autopilot/limits";
import { ModeSwitch } from "@/components/pricing/autopilot/mode-switch";
import { PriceCurve } from "@/components/pricing/autopilot/price-curve";
import { Scenarios } from "@/components/pricing/autopilot/scenarios";
import { CurveVilla } from "@/components/pricing/autopilot/villa-select";
import { hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { signed } from "@/features/price-autopilot/scenario";
import { loadAutopilotPage } from "@/features/price-autopilot/view";
import { safeQuery } from "@/lib/development/safe-query";
import { formatMoneyMinor } from "@/lib/money";
import { stayMoment } from "@/lib/stay-dates";

/** Price scenarios, the pricing assistant, what they brought, competitors and limits. */

export const metadata = { title: "Price autopilot" };
export const dynamic = "force-dynamic";
/** An answer of the assistant is an action of this page and can take over a minute. */
export const maxDuration = 120;

const MODE_LEAD = {
  off: "Prices follow your rules only. Switch on suggestions to see what the scenarios would do, without changing anything.",
  suggest: "The scenarios work out a price for every free night once a minute. Guests still see the prices of your rules.",
  auto: "Every free night is checked once a minute. A changed price goes to the booking platforms by itself.",
};

export default async function PriceAutopilotPage({ searchParams }: { searchParams: Promise<{ villa?: string }> }) {
  const { allowed, ctx } = await requireCabinetAccess("pricing");
  if (!allowed) return <CabinetGate cabinet="Price autopilot" />;
  const organizationId = await requireOrgId();
  const { villa } = await searchParams;
  const page = await safeQuery("price autopilot", loadAutopilotPage(organizationId, villa), null, 8000);
  const canEdit = hasPermission(ctx, "dynamic_pricing.write");
  const canManage = hasPermission(ctx, "dynamic_pricing.manage");
  const head = (lead: string) => <WorkHead crumb={{ href: "/dashboard/pricing", label: "Prices" }} title="Price autopilot" lead={lead} />;

  if (!page) {
    return (
      <div className="work">
        {head("The page could not be loaded.")}
        <WorkCard title="Try again in a minute">
          <p className="case-text">Prices are not affected: guests see what they saw before.</p>
        </WorkCard>
      </div>
    );
  }
  if (page.villas.length === 0) {
    return (
      <div className="work">
        {head("Scenarios change the price of a night on top of your price rules.")}
        <WorkEmpty
          title="First, a base price"
          actions={
            <Link href="/dashboard/pricing/rule-sets/new" className="btn btn-accent">
              Make price rules
            </Link>
          }
        >
          The autopilot moves prices up and down from your rules, so it needs a base price and the lowest price you accept.
        </WorkEmpty>
      </div>
    );
  }

  const { settings, moved, pickup, curve } = page;
  const { mode } = settings;
  const names = page.villas.map((v) => ({ id: v.id, name: v.name }));
  const currency = curve!.currency;
  const change = pickup && pickup.before.nights > 0 ? Math.round((pickup.last.nights / pickup.before.nights - 1) * 100) : null;
  const averageChange = pickup?.last.averageMinor && pickup.before.averageMinor ? Math.round((pickup.last.averageMinor / pickup.before.averageMinor - 1) * 100) : null;

  return (
    <div className="work ap">
      {head(MODE_LEAD[mode])}

      <section className="ap-top">
        <div className="now" data-mode={mode}>
          <ModeSwitch mode={mode} canManage={canManage} />
          <div>
            <b>{mode === "off" ? page.scenarios.filter((s) => s.isOn).length : moved.nights}</b>
            <p>
              {mode === "off"
                ? page.scenarios.length === 0 ? "scenarios so far" : "scenarios ready to work"
                : `${moved.nights === 1 ? "night" : "nights"} ${mode === "auto" ? "at a changed price" : "would get another price"}, of ${moved.free} free in the next half year`}
            </p>
          </div>
          {mode !== "off" && moved.average !== null && (
            <dl>
              <div>
                <dt>Lowered</dt>
                <dd>{moved.nights - moved.up}</dd>
              </div>
              <div>
                <dt>Raised</dt>
                <dd>{moved.up}</dd>
              </div>
              <div>
                <dt>On average</dt>
                <dd>{signed(Math.round(moved.average))}</dd>
              </div>
            </dl>
          )}
          <small>
            {mode === "off" ? "Nothing changes until you switch it on." : settings.lastRunAt ? `Last check ${stayMoment(settings.lastRunAt)}` : "First check within a minute"}
            {mode !== "off" && settings.lastRunNote && `. ${settings.lastRunNote}`}
          </small>
        </div>
        <div className="line">
          <header>
            <h2>Next {curve!.nights.length} nights</h2>
            <CurveVilla selected={curve!.villaId} villas={names} />
          </header>
          <PriceCurve key={curve!.villaId} nights={curve!.nights} currency={currency} />
          <p className="ap-key">
            <span data-k="price">{mode === "suggest" ? "Suggested price" : "Price"}</span>
            <span data-k="rule">By your rules</span>
            {curve!.nights.some((n) => n.market !== null) && <span data-k="market">Middle of competitors</span>}
            <span data-k="taken">Taken</span>
          </p>
        </div>
      </section>

      <Assistant notes={page.notes} blocked={page.blocked} canEdit={canEdit} hours={settings.aiEveryHours} on={mode !== "off"} />

      <Scenarios list={page.scenarios} villas={names} mode={mode} canEdit={canEdit} />

      {pickup && (
        <WorkCard title="Bookings taken" note="Last 28 days next to the 28 days before">
          <div className="ap-result">
            <div>
              <b>{pickup.last.nights}</b>
              <p>
                nights booked{change !== null && change !== 0 && `, ${signed(change)}`}
                <small>{pickup.before.nights} before</small>
              </p>
            </div>
            <div>
              <b>{pickup.last.averageMinor === null ? "–" : formatMoneyMinor(pickup.last.averageMinor, pickup.currency, { compact: true })}</b>
              <p>
                average night{averageChange !== null && averageChange !== 0 && `, ${signed(averageChange)}`}
                <small>{pickup.before.averageMinor === null ? "no bookings before" : `${formatMoneyMinor(pickup.before.averageMinor, pickup.currency, { compact: true })} before`}</small>
              </p>
            </div>
            <div>
              <b>{formatMoneyMinor(pickup.last.revenueMinor, pickup.currency, { compact: true })}</b>
              <p>
                for these stays
                <small>{formatMoneyMinor(pickup.before.revenueMinor, pickup.currency, { compact: true })} before</small>
              </p>
            </div>
          </div>
        </WorkCard>
      )}

      <div className="work-pair">
        <Competitors list={page.competitors} villas={names} currency={currency} reads={page.canReadCompetitors} canEdit={canEdit} today={page.today} />
        <Limits
          initial={{ maxChange: settings.maxChange, maxDaily: settings.maxDaily, aiApplies: settings.aiApplies, aiEveryHours: settings.aiEveryHours, instructions: settings.instructions }}
          noFloor={page.noFloor}
          canManage={canManage}
        />
      </div>

      {page.changes.length > 0 && (
        <WorkCard title="What changed">
          <ol className="ap-log">
            {page.changes.map((c) => (
              <li key={c.id}>
                <time dateTime={c.at}>{stayMoment(c.at)}</time>
                <p>
                  {c.summary}
                  {c.kind !== "nights" && (c.byAi && !c.by ? ", by the assistant" : c.by ? `, ${c.byAi ? "approved by " : ""}${c.by}` : "")}
                </p>
              </li>
            ))}
          </ol>
        </WorkCard>
      )}

      <WorkLinks
        label="More about prices"
        links={[
          { href: "/dashboard/pricing", label: "Prices" },
          { href: "/dashboard/pricing/rule-sets", label: "All price rules" },
          { href: "/dashboard/bookings#calendar", label: "Bookings calendar" },
          { href: "/dashboard/pricing/channel-push", label: "What channels get" },
        ]}
      />
    </div>
  );
}
