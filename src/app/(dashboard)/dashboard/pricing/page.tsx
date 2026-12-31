import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { listVillas } from "@/features/villas/services";
import {
  quoteDynamicCalendar,
  listPricingRulesForSet,
  type QuoteCalendarCell,
} from "@/features/dynamic-pricing/services";
import { VillaPicker } from "./_villa-picker";
import { RateCurve } from "./_rate-curve";
import type { CompRow } from "@/components/pricing/comp-table";
import { buildPricingRecommendations } from "@/features/dynamic-pricing/recommendations";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { requireOrgId } from "@/features/auth/require-org";

/**
 * Dynamic pricing — per-villa "production view" (prototype mgmt-p2).
 *
 * Villa picker → 60-night forward rate curve (base + active price, stop-sell
 * markers) → active rule stack (the .rule-row primitives) → comp set. All on
 * the live pricing engine (`quoteDynamicCalendar` + `listPricingRulesForSet`).
 * Comp set has no data source yet, so it empty-states.
 */

export const metadata = { title: "Dynamic pricing" };
export const dynamic = "force-dynamic";

const DAYS = 60;
const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function money(minor: bigint, currency: string): string {
  const v = Number(minor) / 100;
  const a = Math.abs(v);
  if (a >= 1_000_000) return `${currency} ${(v / 1_000_000).toFixed(1)}M`;
  if (a >= 1_000) return `${currency} ${(v / 1000).toFixed(0)}k`;
  return `${currency} ${Math.round(v)}`;
}

function fmtMod(
  type: string,
  valueNumeric: string | number | null,
  amountMinor: bigint | null,
  currency: string,
): string {
  if (type === "percent") {
    const v = Number(valueNumeric ?? 0);
    return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%`;
  }
  if (type === "fixed") {
    const amt = amountMinor ?? 0n;
    const sign = amt < 0n ? "−" : "+";
    return `${sign}${money(amt < 0n ? -amt : amt, currency)}`;
  }
  if (type === "stop_sell") return "stop-sell";
  return type;
}

type RuleRow = { what: string; when: string; delta: string; off?: boolean; closed?: boolean };

export default async function PricingProductionView({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | undefined>>;
}) {
  const { allowed } = await requireCabinetAccess("pricing");
  if (!allowed) return <CabinetGate cabinet="Dynamic pricing" />;
  const sp = (await searchParams) ?? {};
  const villas = await listVillas().catch(() => []);
  const selectedVillaId =
    sp.villa && villas.some((v) => v.id === sp.villa) ? sp.villa : villas[0]?.id ?? null;
  const selectedVilla = villas.find((v) => v.id === selectedVillaId) ?? null;

  /* ---- comp set: portfolio peers (same project or bedroom count) ---- */
  const compRows: CompRow[] = selectedVilla
    ? [
        {
          id: selectedVilla.id,
          isUs: true,
          name: selectedVilla.unitCode,
          source: "us",
          similarity: 1,
          adrUsd: selectedVilla.currentNightlyRateUsd ?? 0,
          beds: selectedVilla.bedrooms,
        },
        ...villas
          .filter(
            (v) =>
              v.status !== "archived" &&
              v.id !== selectedVilla.id &&
              (v.projectId === selectedVilla.projectId ||
                v.bedrooms === selectedVilla.bedrooms),
          )
          .map<CompRow>((v) => {
            const sameProject = v.projectId === selectedVilla.projectId;
            const sameBeds = v.bedrooms === selectedVilla.bedrooms;
            return {
              id: v.id,
              isUs: false,
              name: v.unitCode,
              source: "peer",
              similarity: sameProject && sameBeds ? 0.95 : sameBeds ? 0.8 : 0.6,
              adrUsd: v.currentNightlyRateUsd ?? 0,
              beds: v.bedrooms,
            };
          }),
      ]
    : [];
  const peerAdrs = compRows
    .filter((r) => !r.isUs && r.adrUsd > 0)
    .map((r) => r.adrUsd)
    .sort((a, b) => a - b);
  const peerMedian = peerAdrs.length
    ? peerAdrs.length % 2 === 1
      ? peerAdrs[(peerAdrs.length - 1) / 2]
      : Math.round(
          (peerAdrs[peerAdrs.length / 2 - 1] + peerAdrs[peerAdrs.length / 2]) / 2,
        )
    : 0;
  const usAdr = compRows.find((r) => r.isUs)?.adrUsd ?? 0;
  const compIndex =
    peerMedian > 0 && usAdr > 0 ? Math.round((usAdr / peerMedian) * 100) : null;

  const todayIso = baliDate();
  // Pass org so a raw ?villa= for another tenant resolves to no rule set, and
  // so the rule list is scoped to the caller's org.
  const organizationId = await requireOrgId();
  const { ruleSet, cells } = selectedVillaId
    ? await quoteDynamicCalendar({
        villaId: selectedVillaId,
        startDate: todayIso,
        days: DAYS,
        organizationId,
      }).catch(() => ({ ruleSet: null, cells: [] as QuoteCalendarCell[] }))
    : { ruleSet: null, cells: [] as QuoteCalendarCell[] };

  const rules = ruleSet
    ? await listPricingRulesForSet(ruleSet.id, organizationId).catch(() => null)
    : null;

  const currency = ruleSet?.currency ?? "USD";
  const baseMinor = ruleSet?.baseRateMinor ?? 0n;
  const available = cells.filter((c) => c.available);
  const stopSellNights = cells.length - available.length;
  const adr30 = (() => {
    const slice = available.slice(0, 30);
    if (slice.length === 0) return 0n;
    return slice.reduce((s, c) => s + c.finalRateMinor, 0n) / BigInt(slice.length);
  })();
  const adrVsBase =
    baseMinor > 0n ? Math.round((Number(adr30 - baseMinor) / Number(baseMinor)) * 100) : 0;
  const overrideCount =
    (rules?.stopSell.length ?? 0) +
    (rules?.closeOut.filter((r) => r.modifierType === "stop_sell").length ?? 0);

  // Pricing assistant — deterministic recommendations over the live curve.
  const pricingRecs =
    cells.length > 0
      ? buildPricingRecommendations({
          cells,
          baseMinor,
          currency,
          compIndexPct: compIndex != null ? compIndex - 100 : 0,
        })
      : [];
  /* ---- flatten rule families into display rows ---- */
  const ruleRows: RuleRow[] = [];
  if (rules) {
    const delta = (r: { modifierType: string; modifierValueNumeric: string | number | null; modifierAmountMinor: bigint | null }) =>
      fmtMod(r.modifierType, r.modifierValueNumeric, r.modifierAmountMinor, currency);
    for (const r of rules.dayOfWeek)
      ruleRows.push({ what: WEEKDAYS[r.weekday] ?? `Day ${r.weekday}`, when: "Every week", delta: delta(r), off: r.status !== "active" });
    for (const r of rules.occupancy)
      ruleRows.push({
        what: `${Math.round(Number(r.occupancyMin) * 100)} to ${Math.round(Number(r.occupancyMax) * 100)}% booked`,
        when: "By demand",
        delta: delta(r),
        off: r.status !== "active",
      });
    for (const r of rules.closeOut)
      ruleRows.push({
        what: `${r.daysBeforeCheckinMin} to ${r.daysBeforeCheckinMax} days before arrival`,
        when: "By time left",
        delta: r.modifierType === "stop_sell" ? "Closed" : delta(r),
        off: r.status !== "active",
        closed: r.modifierType === "stop_sell",
      });
    for (const r of rules.channels)
      ruleRows.push({ what: humanize(r.channelKey), when: r.commissionModel ? humanize(r.commissionModel) : "Channel price", delta: delta(r), off: r.status !== "active" });
    for (const r of rules.minStay)
      ruleRows.push({
        what: r.name,
        when: r.startsOn && r.endsOn ? `${stayDay(r.startsOn)} to ${stayDay(r.endsOn)}` : r.startsOn ? `From ${stayDay(r.startsOn)}` : r.endsOn ? `Until ${stayDay(r.endsOn)}` : "Always",
        delta: `${r.minLos} ${r.minLos === 1 ? "night" : "nights"} or more`,
        off: r.status !== "active",
      });
    for (const r of rules.stopSell)
      ruleRows.push({
        what: r.name,
        when: `${stayDay(r.startsOn)} to ${stayDay(r.endsOn)}, ${humanize(r.reason).toLowerCase()}${r.channelKey ? `, ${humanize(r.channelKey)} only` : ""}`,
        delta: "Closed",
        off: r.status !== "active",
        closed: true,
      });
  }

  /* ---- rate-curve data (geometry + drag live in <RateCurve>) ---- */
  const baseVal = Number(baseMinor) / 100;
  const curveCells = cells.map((c) => ({
    date: c.date,
    available: c.available,
    finalRate: Number(c.finalRateMinor) / 100,
    override: c.overrideMinor !== null ? Number(c.overrideMinor) / 100 : null,
  }));

  const newRules = `/dashboard/pricing/rule-sets/new${selectedVillaId ? `?villa=${selectedVillaId}` : ""}`;
  const peers = compRows.filter((r) => r.adrUsd > 0).sort((a, b) => b.adrUsd - a.adrUsd);
  const topRate = peers[0]?.adrUsd ?? 1;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Prices"
        lead={ruleSet ? `Rules of "${ruleSet.name}" set the price of every night. Pull a point on the line to change one night.` : "This villa has no price rules yet, so every night costs the same."}
        actions={
          <>
            {villas.length > 0 && selectedVillaId && (
              <VillaPicker selected={selectedVillaId} villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))} />
            )}
            <Link href="/dashboard/pricing/quote" className="btn btn-secondary">
              Price a stay
            </Link>
            <Link href="/dashboard/pricing/autopilot" className="btn btn-secondary">
              Autopilot
            </Link>
            <Link href={ruleSet ? `/dashboard/pricing/rule-sets/${ruleSet.id}` : newRules} className="btn btn-accent">
              {ruleSet ? "Change rules" : "Make price rules"}
            </Link>
          </>
        }
      />

      {ruleSet && (
        <FigureStrip
          lead={{
            label: "Average night, next 30 days",
            value: adr30 > 0n ? money(adr30, currency) : "No price",
            sub: adrVsBase === 0 ? "Same as the base price" : `${Math.abs(adrVsBase)}% ${adrVsBase > 0 ? "above" : "below"} the base price`,
          }}
          rest={[
            { label: "Base price", value: money(baseMinor, currency), sub: "before the rules" },
            { label: "Closed nights", value: stopSellNights, sub: `of the next ${cells.length}`, tone: stopSellNights > 0 ? "danger" : undefined },
            {
              label: "Against your other villas",
              value: compIndex === null ? "No data" : compIndex === 100 ? "Same" : `${compIndex > 100 ? "+" : "−"}${Math.abs(compIndex - 100)}%`,
              sub: compIndex === null ? "no similar villas with a price" : `middle price USD ${peerMedian}`,
            },
          ]}
        />
      )}

      <WorkCard title={`Next ${cells.length || DAYS} nights`} note={selectedVilla ? `${selectedVilla.unitCode}, ${currency}` : undefined}>
        {cells.length === 0 ? (
          <div className="ask">
            <p className="case-text">
              {ruleSet
                ? "No prices for these nights."
                : "Set a base price, then say how it changes: weekends, busy weeks, last days before arrival. The line for the next two months appears here."}
            </p>
            {!ruleSet && (
              <Link href={newRules} className="btn btn-primary">
                Make price rules
              </Link>
            )}
          </div>
        ) : (
          <>
            <RateCurve villaId={selectedVillaId ?? ""} currency={currency} baseRate={baseVal} cells={curveCells} />
            <p className="curve-key">
              <span data-k="price">Price of the night</span>
              <span data-k="base">Base price</span>
              {stopSellNights > 0 && <span data-k="closed">Closed</span>}
            </p>
          </>
        )}
      </WorkCard>

      {pricingRecs.length > 0 && (
        <WorkCard title="Worth a look" count={pricingRecs.length}>
          <ul className="recs">
            {pricingRecs.map((r) => (
              <li key={r.kind} data-tone={r.tone}>
                <b>{r.title}</b>
                <p>{r.detail}</p>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      <div className={ruleSet ? "work-pair" : undefined}>
        {ruleSet && (
          <WorkCard title="Rules" count={ruleRows.length}>
            {ruleRows.length === 0 ? (
              <p className="case-none">No rules yet, the base price applies.</p>
            ) : (
              <ul className="rules">
                {ruleRows.map((r, i) => (
                  <li key={i} data-off={r.off || undefined}>
                    <div>
                      <b>{r.what}</b>
                      <small>{r.when}</small>
                    </div>
                    {r.off ? <StateDot tone="quiet">Off</StateDot> : <span data-closed={r.closed || undefined}>{r.delta}</span>}
                  </li>
                ))}
              </ul>
            )}
          </WorkCard>
        )}
        <WorkCard title="Next to your other villas" note="Same project or as many bedrooms">
          {peers.length <= 1 ? (
            <p className="case-none">No similar villas with a price yet.</p>
          ) : (
            <ul className="peers">
              {peers.map((r) => (
                <li key={r.id} data-us={r.isUs || undefined}>
                  <span>
                    {r.name}
                    <small>
                      {r.beds} {r.beds === 1 ? "bedroom" : "bedrooms"}
                    </small>
                  </span>
                  <i aria-hidden>
                    <u style={{ width: `${Math.max(8, Math.round((r.adrUsd / topRate) * 100))}%` }} />
                  </i>
                  <b>USD {r.adrUsd}</b>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      </div>

      <WorkLinks
        label="More about prices"
        links={[
          { href: "/dashboard/pricing/autopilot", label: "Price autopilot" },
          { href: "/dashboard/pricing/rule-sets", label: "All price rules" },
          { href: "/dashboard/pricing/calendar", label: "Price calendar" },
          { href: "/dashboard/pricing/channel-push", label: "What channels get" },
          { href: "/dashboard/pricing/logs", label: "Asked prices" },
          { href: "/dashboard/bookings/rates", label: "Rate plans" },
        ]}
      />
    </div>
  );
}
