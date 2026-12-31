import "server-only";

import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { owners, ownershipShares } from "@/lib/db/schema/ownership";
import { ownerCommissionRates } from "@/lib/db/schema/owner-commission-rates";
import { pricingMinStayRules } from "@/lib/db/schema/dynamic-pricing";
import { villaGuideSections, villaWifiCredentials } from "@/lib/db/schema/villa-guides";
import { bookingAutomationRules } from "@/lib/db/schema/integrations";
import { villaPhotos } from "@/lib/db/schema/villa-photos";
import { villaListingProfiles } from "@/lib/db/schema/channel-delivery";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import { typesOfVillas } from "@/features/sales-types/calendar";
import { baliDate } from "@/features/availability/villa-availability";
import { automationRuleAppliesToOrg } from "@/features/booking-automation/rule-scope";
import { getApplicablePricingRuleSet } from "@/features/dynamic-pricing/services";
import { formatMoneyMinor } from "@/lib/money";
import { missingEssentials } from "./listing-card-pure";

/**
 * What a villa still needs before it is sold. Read from the real records; the
 * company comes from the caller.
 */

export type LaunchStepKey = "owner" | "commission" | "prices" | "min_stay" | "guide" | "cleaning" | "listing" | "channels";

export interface LaunchStep {
  key: LaunchStepKey;
  title: string;
  /** Sales cannot be switched on without it. */
  mandatory: boolean;
  done: boolean;
  /** What is there, or what is missing. */
  detail: string;
  links: Array<{ href: string; label: string }>;
}

export interface LaunchReadiness {
  villaId: string;
  villaName: string;
  steps: LaunchStep[];
  percent: number;
}

export async function villaLaunchReadiness(organizationId: string, villaId: string): Promise<LaunchReadiness | null> {
  const db = requireDb();
  const [villa] = await db
    .select({ id: villas.id, name: villas.name, unitCode: villas.unitCode, projectId: villas.projectId })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)));
  if (!villa) return null;
  const today = baliDate();
  const types = await typesOfVillas(db, [villaId]);
  /** Records that belong to this villa, or to its whole project. */
  const here = (t: typeof villaWifiCredentials | typeof villaGuideSections) =>
    or(eq(t.villaId, villaId), and(isNull(t.villaId), eq(t.projectId, villa.projectId)));

  const [shares, prices, wifi, sections, rules, [card], photos, conns] = await Promise.all([
    db
      .select({ villaId: ownershipShares.villaId, percent: ownershipShares.sharePercent, ownerId: owners.id, owner: owners.displayName, commission: owners.commissionPct })
      .from(ownershipShares)
      .innerJoin(owners, eq(owners.id, ownershipShares.ownerId))
      .where(
        and(
          eq(owners.organizationId, organizationId),
          eq(ownershipShares.status, "active"),
          lte(ownershipShares.startsOn, today),
          or(isNull(ownershipShares.endsOn), gte(ownershipShares.endsOn, today)),
          or(eq(ownershipShares.villaId, villaId), and(isNull(ownershipShares.villaId), eq(ownershipShares.projectId, villa.projectId))),
        ),
      ),
    getApplicablePricingRuleSet(villaId, organizationId),
    db.select({ id: villaWifiCredentials.id }).from(villaWifiCredentials).where(and(here(villaWifiCredentials), eq(villaWifiCredentials.status, "active"))).limit(1),
    db
      .select({ id: villaGuideSections.id })
      .from(villaGuideSections)
      .where(and(eq(villaGuideSections.organizationId, organizationId), here(villaGuideSections), eq(villaGuideSections.status, "active"), eq(villaGuideSections.guestVisible, true))),
    db
      .select({ name: bookingAutomationRules.ruleName })
      .from(bookingAutomationRules)
      .where(
        and(
          automationRuleAppliesToOrg(organizationId),
          eq(bookingAutomationRules.status, "active"),
          eq(bookingAutomationRules.taskCategory, "housekeeping"),
          or(isNull(bookingAutomationRules.villaId), eq(bookingAutomationRules.villaId, villaId)),
          or(isNull(bookingAutomationRules.projectId), eq(bookingAutomationRules.projectId, villa.projectId)),
        ),
      ),
    db.select().from(villaListingProfiles).where(and(eq(villaListingProfiles.villaId, villaId), eq(villaListingProfiles.organizationId, organizationId))),
    db.select({ n: sql<number>`count(*)::int` }).from(villaPhotos).where(eq(villaPhotos.villaId, villaId)),
    db
      .select({ status: channelConnections.status, listing: channelConnections.platformListing, plan: channelConnections.externalRatePlanId })
      .from(channelConnections)
      .where(and(eq(channelConnections.organizationId, organizationId), or(eq(channelConnections.villaId, villaId), types.length ? inArray(channelConnections.salesTypeId, types) : undefined), inArray(channelConnections.status, ["connecting", "active", "error"]))),
  ]);

  // Shares of the villa itself replace those of the project pool.
  const own = shares.filter((s) => s.villaId === villaId);
  const holders = own.length > 0 ? own : shares;
  const total = holders.reduce((sum, s) => sum + Number(s.percent), 0);
  const sharesDone = holders.length > 0 && Math.abs(total - 100) < 0.0001;

  const ownerIds = [...new Set(holders.map((s) => s.ownerId))];
  const dated = ownerIds.length
    ? await db
        .select({ ownerId: ownerCommissionRates.ownerId })
        .from(ownerCommissionRates)
        .where(and(eq(ownerCommissionRates.organizationId, organizationId), inArray(ownerCommissionRates.ownerId, ownerIds), lte(ownerCommissionRates.effectiveFrom, today)))
    : [];
  const rated = new Set(dated.map((d) => d.ownerId));
  const noRate = [...new Map(holders.filter((s) => s.commission === null && !rated.has(s.ownerId)).map((s) => [s.ownerId, s.owner]))];

  const priced = !!prices && prices.baseRateMinor > 0n;
  const minStay = prices
    ? await db
        .select({ minLos: pricingMinStayRules.minLos })
        .from(pricingMinStayRules)
        .where(and(eq(pricingMinStayRules.ruleSetId, prices.id), eq(pricingMinStayRules.organizationId, organizationId), eq(pricingMinStayRules.status, "active")))
    : [];

  const missing = missingEssentials(card ?? null, photos[0]?.n ?? 0);
  const chosen = conns.filter((c) => c.status === "active" || (c.listing && c.plan)).length;
  const priceHref = prices ? `/dashboard/pricing/rule-sets/${prices.id}` : `/dashboard/pricing/rule-sets/new?villa=${villaId}`;

  const steps: LaunchStep[] = [
    {
      key: "owner",
      title: "Owner and shares",
      mandatory: true,
      done: sharesDone,
      detail: holders.length === 0 ? "No owner is linked to this villa." : sharesDone ? `${[...new Set(holders.map((s) => s.owner))].join(", ")}. Shares total 100%.` : `Shares total ${Number(total.toFixed(4))}%, they must total 100%.`,
      links: [
        { href: `/dashboard/shares/new?villaId=${villaId}`, label: "Add a share" },
        { href: "/dashboard/owners", label: "Owners" },
      ],
    },
    {
      key: "commission",
      title: "Commission",
      mandatory: true,
      done: holders.length > 0 && noRate.length === 0,
      detail: holders.length === 0 ? "Link the owner first, then set the commission." : noRate.length === 0 ? "Set for every owner." : `Not set for ${noRate.map(([, n]) => n).join(", ")}.`,
      links: (noRate.length > 0 ? noRate : ownerIds.map((id) => [id, holders.find((s) => s.ownerId === id)!.owner] as const)).map(([id, name]) => ({ href: `/dashboard/owners/${id}`, label: `Commission of ${name}` })),
    },
    {
      key: "prices",
      title: "Prices",
      mandatory: true,
      done: priced,
      detail: priced ? `Base rate ${formatMoneyMinor(prices!.baseRateMinor, prices!.currency)} per night.` : "No nightly price applies to this villa.",
      links: [{ href: priceHref, label: prices ? "Open the price list" : "Add prices" }],
    },
    {
      key: "min_stay",
      title: "Minimum nights",
      mandatory: false,
      done: minStay.length > 0,
      detail: minStay.length > 0 ? `${minStay.length} minimum-stay ${minStay.length === 1 ? "rule" : "rules"}.` : prices ? "No rule: guests can book a single night." : "Add prices first, then set the minimum.",
      links: [{ href: priceHref, label: "Set minimum nights" }],
    },
    {
      key: "guide",
      title: "Wi-Fi and guest guide",
      mandatory: false,
      done: wifi.length > 0 && sections.length > 0,
      detail: `Wi-Fi: ${wifi.length > 0 ? "added" : "missing"}. Guide sections: ${sections.length}.`,
      links: [
        { href: "/dashboard/villa-guides/wifi?add=1", label: "Add Wi-Fi" },
        { href: "/dashboard/villa-guides/sections?add=1", label: "Add a guide section" },
      ],
    },
    {
      key: "cleaning",
      title: "Cleaning",
      mandatory: false,
      done: rules.length > 0,
      detail: rules.length > 0 ? `Tasks are created by: ${[...new Set(rules.map((r) => r.name))].join(", ")}.` : "No cleaning rule yet. The standard check-out cleaning is added with the first booking.",
      links: [{ href: "/dashboard/integrations/automation", label: "Cleaning rules" }],
    },
    {
      key: "listing",
      title: "Text for the platforms",
      mandatory: true,
      done: missing.length === 0,
      detail: missing.length === 0 ? "Title, description, guests and photos are filled in." : `Missing: ${missing.join(", ")}.`,
      links: [{ href: `/dashboard/villas/${villaId}/listing`, label: "Write the text" }],
    },
    {
      key: "channels",
      title: "Channels",
      mandatory: true,
      done: chosen > 0,
      detail: chosen > 0 ? `${chosen} ${chosen === 1 ? "platform listing" : "platform listings"} chosen.` : "The villa is not on any platform yet.",
      links: [{ href: "/dashboard/channels", label: "Open platforms" }],
    },
  ];

  return {
    villaId,
    villaName: villa.name ?? villa.unitCode,
    steps,
    percent: Math.round((steps.filter((s) => s.done).length / steps.length) * 100),
  };
}
