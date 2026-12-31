import "server-only";

import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaListingProfiles } from "@/lib/db/schema/channel-delivery";
import { channelConnections } from "@/lib/db/schema/channel-manager";
import { typesOfVillas } from "@/features/sales-types/calendar";
import { channelName } from "@/lib/channel-manager/delivery/setup";
import { copyFields, PLATFORM_CABINETS, type CopyField, type ListingCardValues } from "./listing-card-pure";

export interface PlatformCopy {
  channel: string;
  name: string;
  live: boolean;
  cabinetUrl: string | null;
  fields: CopyField[];
}

export interface ListingCardView {
  villaId: string;
  villaName: string;
  card: ListingCardValues | null;
  platforms: PlatformCopy[];
}

/** Null = not a villa of this company. */
export async function getListingCardView(organizationId: string, villaId: string): Promise<ListingCardView | null> {
  const db = requireDb();
  const [villa] = await db
    .select({ name: villas.name, unitCode: villas.unitCode })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)));
  if (!villa) return null;
  const types = await typesOfVillas(db, [villaId]);
  const [[card], conns] = await Promise.all([
    db.select().from(villaListingProfiles).where(and(eq(villaListingProfiles.villaId, villaId), eq(villaListingProfiles.organizationId, organizationId))),
    db
      .select({ channel: channelConnections.channel, status: channelConnections.status, listing: channelConnections.platformListing })
      .from(channelConnections)
      .where(and(eq(channelConnections.organizationId, organizationId), or(eq(channelConnections.villaId, villaId), types.length ? inArray(channelConnections.salesTypeId, types) : undefined), isNotNull(channelConnections.transportAccountId)))
      .orderBy(asc(channelConnections.channel)),
  ]);
  return {
    villaId,
    villaName: villa.name ?? villa.unitCode,
    card: card ?? null,
    platforms: conns
      .filter((c) => c.status === "active" || c.listing)
      .map((c) => ({
        channel: c.channel,
        name: channelName(c.channel),
        live: c.status === "active",
        cabinetUrl: PLATFORM_CABINETS[c.channel] ?? null,
        fields: copyFields(card ?? null, c.listing?.listing.title ?? null),
      })),
  };
}
