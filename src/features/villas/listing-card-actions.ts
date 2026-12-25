"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { villaListingProfiles } from "@/lib/db/schema/channel-delivery";
import { canManageEntity } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null);
const time = z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/)]).transform((v) => v || null);
const schema = z.object({
  villaId: z.string().uuid(),
  title: text(120),
  summary: text(500),
  description: text(10_000),
  amenities: z
    .string()
    .max(4_000)
    .transform((v) => [...new Set(v.split(/[\n,]/).map((a) => a.trim()).filter(Boolean))]),
  maxGuests: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(100)]),
  beds: z.array(z.object({ room: z.string().trim().min(1).max(60), type: z.string().trim().min(1).max(60), count: z.number().int().min(1).max(20) })).max(30),
  houseRules: text(5_000),
  checkInFrom: time,
  checkOutUntil: time,
  cancellationPolicy: z.union([z.literal("").transform(() => null), z.enum(["flexible", "moderate", "firm", "strict", "non_refundable"])]),
  freeCancelDays: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0).max(365)]),
  driverAddress: text(400),
});

const LABELS: Record<string, string> = {
  title: "Title",
  summary: "Summary",
  description: "Description",
  amenities: "Amenities",
  maxGuests: "Guests",
  beds: "Beds: every row needs a room, a bed type and a number",
  houseRules: "House rules",
  checkInFrom: "Check-in time",
  checkOutUntil: "Check-out time",
  cancellationPolicy: "Cancellation policy",
  freeCancelDays: "Free cancellation, days before check-in",
  driverAddress: "Address for a driver",
};

export async function saveListingCardAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await canManageEntity("villa"))) return { ok: false, error: "You don't have permission to change villas." };
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: `Please check: ${LABELS[String(parsed.error.issues[0]?.path[0])] ?? "the form"}.` };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const { villaId, ...values } = parsed.data;
  const [villa] = await db
    .select({ id: villas.id })
    .from(villas)
    .innerJoin(projects, eq(projects.id, villas.projectId))
    .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)));
  if (!villa) return { ok: false, error: "Villa not found." };

  const me = await getCurrentAppUser();
  const set = { ...values, updatedBy: me?.id ?? null, updatedAt: new Date() };
  await db
    .insert(villaListingProfiles)
    .values({ ...set, villaId, organizationId })
    .onConflictDoUpdate({ target: villaListingProfiles.villaId, set, setWhere: eq(villaListingProfiles.organizationId, organizationId) });
  await recordAuditEvent({
    organizationId,
    actorUserId: me?.id ?? null,
    action: "villa.listing.save",
    entityType: "villa",
    entityId: villaId,
    after: values,
  });
  revalidatePath(`/dashboard/villas/${villaId}`, "layout");
  return { ok: true };
}
