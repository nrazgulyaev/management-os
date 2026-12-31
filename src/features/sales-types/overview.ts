import "server-only";

import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { projects } from "@/lib/db/schema/projects";
import { villaPools } from "@/lib/db/schema/villa-pools";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { activeSalesTypes, loadTypeCalendar, typeMembers } from "./calendar";
import { sellableNights, type SellableNight } from "./placement";

/** The types of a company for the screen that manages them, with their next nights. */

export const SHOWN_NIGHTS = 30;

export interface TypeStay {
  from: string;
  to: string;
  /** moves: a booking that may still change villa. stays: it will not. closed: a block, or not in the type yet. */
  kind: "moves" | "stays" | "closed";
}

export interface TypeOverview {
  id: string;
  name: string;
  project: string;
  /** Null: its villas are listed by hand. */
  poolName: string | null;
  leadVillaId: string;
  settleDays: number;
  /** "live": platforms sell it. "observing": connected, nothing is sent yet. */
  channels: "live" | "observing" | null;
  /** The first day all of it is on sale, when that is still ahead. */
  startsOn: string | null;
  villas: Array<{ id: string; code: string; name: string; stays: TypeStay[] }>;
  /** Villas a platform may sell, night by night. */
  nights: SellableNight[];
}

export async function listTypeOverviews(organizationId: string): Promise<TypeOverview[]> {
  const db = requireDb();
  const types = await activeSalesTypes(db, organizationId);
  if (types.length === 0) return [];
  const today = baliDate();
  const [members, names, pools, links] = await Promise.all([
    typeMembers(db, types),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.organizationId, organizationId)),
    db.select({ id: villaPools.id, name: villaPools.name }).from(villaPools).where(eq(villaPools.organizationId, organizationId)),
    db.select({ typeId: channelVillaLinks.salesTypeId, mode: channelVillaLinks.mode }).from(channelVillaLinks).where(eq(channelVillaLinks.organizationId, organizationId)),
  ]);
  return Promise.all(
    types.map(async (t): Promise<TypeOverview> => {
      const mine = members.filter((m) => m.salesTypeId === t.id);
      const first = mine.map((m) => m.from).sort()[0] ?? today;
      const from = first > today ? first : today;
      const range = { from, to: addDaysIso(from, SHOWN_NIGHTS) };
      const { calendar, promised } = await loadTypeCalendar(db, t);
      const inView = (s: { from: string; to: string }) => s.from < range.to && s.to > range.from;
      const link = links.find((l) => l.typeId === t.id);
      return {
        id: t.id,
        name: t.name,
        project: names.find((p) => p.id === t.projectId)?.name ?? "",
        poolName: pools.find((p) => p.id === t.villaPoolId)?.name ?? null,
        leadVillaId: t.leadVillaId,
        settleDays: t.settleDays,
        channels: !link ? null : link.mode === "live" ? "live" : "observing",
        startsOn: first > today ? first : null,
        villas: calendar.villas.map((v) => {
          const m = mine.find((x) => x.villaId === v.id)!;
          return {
            id: v.id,
            code: m.code,
            name: m.name,
            stays: [
              ...v.movable.filter(inView).map((s): TypeStay => ({ from: s.from, to: s.to, kind: "moves" })),
              ...v.fixed.filter(inView).map((s): TypeStay => ({ from: s.from, to: s.to, kind: s.stay ? "stays" : "closed" })),
              ...v.closed.filter(inView).map((s): TypeStay => ({ from: s.from, to: s.to, kind: "closed" })),
            ],
          };
        }),
        nights: sellableNights(calendar, range, promised),
      };
    }),
  );
}
