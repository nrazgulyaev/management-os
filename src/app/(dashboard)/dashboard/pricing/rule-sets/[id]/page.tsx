import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChannelName } from "@/components/channels/channel-mark";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { applyModifierMinor, clampRateMinor, type ModifierLike } from "@/features/dynamic-pricing/quote-pure";
import { minorToMajor } from "@/features/dynamic-pricing/rule-form-pure";
import { getApplicablePricingRuleSet, getPricingRuleSetById, listPricingRulesForSet } from "@/features/dynamic-pricing/services";
import { listVillas } from "@/features/villas/services";
import { requireOrgId } from "@/features/auth/require-org";
import { humanize } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayDay } from "@/lib/stay-dates";
import { AddRuleButton, ArchiveRuleSetButton, EditRuleSetButton, RemoveRuleButton, RuleSetSwitch, type RuleFamily } from "./_editor";

export const metadata = { title: "Price rules" };
export const dynamic = "force-dynamic";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const CHANNEL_NAMES: Record<string, string> = { direct: "Direct", airbnb: "Airbnb", booking_com: "Booking.com", booking: "Booking.com", vrbo: "Vrbo", manual: "Added by hand" };
const STOP_REASONS: Record<string, string> = { maintenance_buffer: "repairs", owner_hold: "kept for the owner", operational_risk: "not safe to host", channel_strategy: "sales plan" };

type Row = { family: RuleFamily; id: string; status: string; what: string; show?: ReactNode; when?: string; effect: string; closed?: boolean };

const channelName = (key: string) => CHANNEL_NAMES[key] ?? String(humanize(key));

function dates(from: string | null, to: string | null): string {
  if (from && to) return `${stayDay(from)} to ${stayDay(to)}`;
  return from ? `From ${stayDay(from)}` : to ? `Until ${stayDay(to)}` : "All year";
}

export default async function RuleSetDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const set = await getPricingRuleSetById(id);
  if (!set) notFound();
  const [rules, allVillas] = await Promise.all([listPricingRulesForSet(id, organizationId), listVillas().catch(() => [])]);
  const villas = allVillas.filter((v) => v.status !== "archived");
  const cur = set.currency;

  const covered = set.scopeType === "villa" ? villas.filter((v) => v.id === set.villaId) : set.scopeType === "project" ? villas.filter((v) => v.projectId === set.projectId) : villas;
  /* The first villa that really takes its prices from here: a closer set may win. */
  let preview: (typeof villas)[number] | null = null;
  if (set.status === "active") {
    for (const v of covered.slice(0, 4)) {
      const used = await getApplicablePricingRuleSet(v.id, organizationId).catch(() => null);
      if (used?.id === set.id) {
        preview = v;
        break;
      }
    }
  }

  const change = (r: { modifierType: string; modifierValueNumeric: string | null; modifierAmountMinor: bigint | null }): string => {
    if (r.modifierType === "stop_sell") return "Closed";
    const value = r.modifierType === "percent" ? Number(r.modifierValueNumeric ?? 0) : Number(r.modifierAmountMinor ?? 0n);
    if (value === 0) return "No change";
    const sign = value > 0 ? "+" : "−";
    return r.modifierType === "percent" ? `${sign}${Math.abs(Math.round(value * 1000) / 10)}%` : `${sign}${formatMoneyMinor(Math.abs(value), cur)}`;
  };

  /* In the order the prices are worked out. */
  const groups: { title: string; note: string; rows: Row[] }[] = [
    {
      title: "Days of the week",
      note: "Applied first",
      rows: [...rules.dayOfWeek]
        .sort((a, b) => a.weekday - b.weekday)
        .map((r) => ({ family: "day_of_week", id: r.id, status: r.status, what: WEEKDAYS[r.weekday - 1] ?? `Day ${r.weekday}`, when: "Every week", effect: change(r) })),
    },
    {
      title: "How full the villa is",
      note: "Share of nights already booked",
      rows: rules.occupancy.map((r) => ({
        family: "occupancy",
        id: r.id,
        status: r.status,
        what: `${Math.round(Number(r.occupancyMin) * 100)} to ${Math.round(Number(r.occupancyMax) * 100)}% booked`,
        effect: change(r),
      })),
    },
    {
      title: "Days before arrival",
      note: "The closer the night, the more it matters",
      rows: rules.closeOut.map((r) => ({
        family: "close_out",
        id: r.id,
        status: r.status,
        what: `${r.daysBeforeCheckinMin} to ${r.daysBeforeCheckinMax} days before`,
        effect: change(r),
        closed: r.modifierType === "stop_sell",
      })),
    },
    {
      title: "Booking channels",
      note: "On top of everything above",
      rows: rules.channels.map((r) => ({ family: "channel", id: r.id, status: r.status, what: channelName(r.channelKey), show: <ChannelName channel={r.channelKey} name={channelName(r.channelKey)} />, effect: change(r) })),
    },
    {
      title: "Shortest stay",
      note: "Does not change the price",
      rows: rules.minStay.map((r) => ({
        family: "min_stay",
        id: r.id,
        status: r.status,
        what: r.name,
        when: `${dates(r.startsOn, r.endsOn)}${r.weekdayMask?.length ? `, ${r.weekdayMask.map((d) => WEEKDAYS[d - 1]?.slice(0, 3)).join(", ")}` : ""}`,
        effect: `${r.minLos} ${r.minLos === 1 ? "night" : "nights"}`,
      })),
    },
    {
      title: "Closed dates",
      note: "Nobody can book these nights",
      rows: rules.stopSell.map((r) => ({
        family: "stop_sell",
        id: r.id,
        status: r.status,
        what: r.name,
        when: `${dates(r.startsOn, r.endsOn)}${STOP_REASONS[r.reason] ? `, ${STOP_REASONS[r.reason]}` : ""}${r.channelKey ? `, ${channelName(r.channelKey)} only` : ""}`,
        effect: "Closed",
        closed: true,
      })),
    },
  ];
  const live = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.status === "active") })).filter((g) => g.rows.length > 0);
  const removed = groups.flatMap((g) => g.rows.filter((r) => r.status !== "active").map((r) => ({ ...r, title: g.title })));
  const liveCount = live.reduce((n, g) => n + g.rows.length, 0);

  const week = WEEKDAYS.map((day, i) => {
    const rule = rules.dayOfWeek.find((r) => r.weekday === i + 1 && r.status === "active");
    const price = rule ? applyModifierMinor(set.baseRateMinor, rule as ModifierLike) : set.baseRateMinor;
    return { day: day.slice(0, 3), price: clampRateMinor(price, set.minRateMinor, set.maxRateMinor).value };
  });

  const forWhom =
    set.scopeType === "villa" ? (covered[0] ? `Prices of ${covered[0].unitCode}` : "Prices of one villa") : set.scopeType === "project" ? `Prices of ${covered[0]?.projectName ?? "one project"}` : "Prices of every villa without its own rules";
  const archived = set.status === "archived";

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/pricing/rule-sets", label: "Price rules" }}
        title={set.name}
        lead={`${forWhom}. ${set.status === "active" ? "In use now." : archived ? "Archived, sets no prices." : "Paused, sets no prices."}`}
        actions={
          !archived && (
            <>
              {preview && (
                <Link href={`/dashboard/pricing?villa=${preview.id}`} className="btn btn-secondary">
                  See prices of {preview.unitCode}
                </Link>
              )}
              <RuleSetSwitch id={set.id} status={set.status} />
              <AddRuleButton ruleSetId={set.id} currency={cur} variant={set.status === "active" ? "accent" : "primary"} />
            </>
          )
        }
      />

      <FigureStrip
        lead={{ label: "Base price of a night", value: formatMoneyMinor(set.baseRateMinor, cur), sub: "Every rule starts from here" }}
        rest={[
          { label: "Never below", value: set.minRateMinor === null ? "No limit" : formatMoneyMinor(set.minRateMinor, cur), sub: "lowest price of a night" },
          { label: "Never above", value: set.maxRateMinor === null ? "No limit" : formatMoneyMinor(set.maxRateMinor, cur), sub: "highest price of a night" },
          { label: set.scopeType === "villa" ? "Villa" : "Villas", value: set.scopeType === "villa" ? (covered[0]?.unitCode ?? "1") : covered.length, sub: set.scopeType === "global" ? "unless one has its own rules" : (covered[0]?.projectName ?? undefined) },
        ]}
      />

      <WorkCard title="A usual week" note={`Base price and days of the week, in ${cur}`} aside={!archived && <EditRuleSetButton set={{ id: set.id, name: set.name, priority: set.priority, currency: cur, base: minorToMajor(set.baseRateMinor), min: minorToMajor(set.minRateMinor), max: minorToMajor(set.maxRateMinor) }} />}>
        <WeekLine week={week} />
      </WorkCard>

      <WorkCard title="Rules" count={liveCount} note={liveCount > 0 ? "In the order they are applied" : undefined}>
        {liveCount === 0 ? (
          <div className="ask">
            <p className="case-text">{archived ? "No rules were in use when this was archived." : "No rules yet, so every night costs the base price. Start with weekends or the last days before arrival."}</p>
          </div>
        ) : (
          <div className="rule-groups">
            {live.map((g) => (
              <section key={g.title}>
                <h3>{g.title}</h3>
                <p>{g.note}</p>
                <ul className="rules">
                  {g.rows.map((r) => (
                    <li key={r.id}>
                      <div>
                        <b>{r.show ?? r.what}</b>
                        {r.when && <small>{r.when}</small>}
                      </div>
                      <span data-closed={r.closed || undefined}>{r.effect}</span>
                      {!archived && <RemoveRuleButton ruleType={r.family} id={r.id} what={r.what} />}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {removed.length > 0 && (
          <details className="rules-gone">
            <summary>
              Removed rules <span>{removed.length}</span>
            </summary>
            <ul className="rules">
              {removed.map((r) => (
                <li key={r.id} data-off>
                  <div>
                    <b>{r.what}</b>
                    <small>{r.title}</small>
                  </div>
                  <StateDot tone="quiet">{r.effect}</StateDot>
                </li>
              ))}
            </ul>
          </details>
        )}
      </WorkCard>

      {!archived && (
        <p className="set-end">
          <span>
            {set.ruleSetCode}, order {set.priority}
          </span>
          <ArchiveRuleSetButton id={set.id} />
        </p>
      )}
    </div>
  );
}

/** Seven prices on one smooth line; the figures stay text. */
function WeekLine({ week }: { week: { day: string; price: bigint }[] }) {
  const prices = week.map((d) => Number(d.price) / 100);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const at = prices.map((p, i) => ({ x: (i + 0.5) * 100, y: high === low ? 40 : 60 - ((p - low) / (high - low)) * 54 }));
  const line = at.reduce((d, p, i) => {
    if (i === 0) return `M0 ${p.y} L${p.x} ${p.y}`;
    const from = at[i - 1];
    return `${d} C${from.x + 50} ${from.y} ${p.x - 50} ${p.y} ${p.x} ${p.y}`;
  }, "");
  const whole = `${line} L700 ${at[6].y}`;
  return (
    <div className="week-line">
      <svg viewBox="0 0 700 100" preserveAspectRatio="none" aria-hidden>
        <path className="area" d={`${whole} L700 100 L0 100 Z`} />
        <path className="line" d={whole} vectorEffect="non-scaling-stroke" />
      </svg>
      <ol>
        {week.map((d, i) => (
          <li key={d.day} data-top={(prices[i] === high && high > low) || undefined}>
            <b>{prices[i].toLocaleString("en-GB", { notation: prices[i] >= 100_000 ? "compact" : "standard", maximumFractionDigits: prices[i] >= 100_000 ? 2 : 0 })}</b>
            <span>{d.day}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
