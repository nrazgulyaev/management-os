"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getStayByToken } from "@/features/guest-stays/services";
import { hashStayToken } from "@/features/guest-stays/token";
import { rateLimitStayTokenAccess } from "@/features/guest-stays/rate-limit";
import { canAccessStayWithoutVerification } from "@/features/guest-stays/verification";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { getOwnerStayRequestById } from "@/features/owner-stays/services";
import { chooseStayCleaning } from "./stay-cleaning";

type Result = { ok: true } | { ok: false; error: string };
const choice = z.object({ day: z.string().date(), choice: z.union([z.literal("skip"), z.literal("any"), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)]) });
const guestInput = choice.extend({ token: z.string().min(16) });
const ownerInput = choice.extend({ stayId: z.string().uuid() });

const refresh = () => {
  for (const path of ["/dashboard/operations", "/dashboard/operations/housekeeping", "/dashboard/operations/care", "/field"]) revalidatePath(path);
};

/** The guest chooses the hour of a cleaning, or does without it. The stay link is the proof. */
export async function chooseGuestCleaningAction(raw: z.input<typeof guestInput>): Promise<Result> {
  const p = guestInput.safeParse(raw);
  if (!p.success) return { ok: false, error: "Choose one of the hours." };
  const { token, day, choice } = p.data;
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const rl = await rateLimitStayTokenAccess({ tokenPrefix: token.slice(0, 8), ip });
  if (!rl.allowed) return { ok: false, error: "Too many attempts. Try again shortly." };
  const found = await getStayByToken(token);
  if (!found.ok) return { ok: false, error: "Stay not found." };
  if (!(await canAccessStayWithoutVerification({ tokenHash: hashStayToken(token) })).allowed) return { ok: false, error: "Please verify your identity first." };
  const s = found.stay;
  if (s.status !== "confirmed" && s.status !== "checked_in") return { ok: false, error: "This stay is over." };
  const r = await chooseStayCleaning({ ref: { bookingId: s.bookingId }, organizationId: s.organizationId, villaId: s.villaId, checkIn: s.checkIn, checkOut: s.checkOut }, day, choice, null);
  revalidatePath("/stay/[token]", "page");
  refresh();
  return r;
}

/** The same for an owner in the own villa. */
export async function chooseOwnerCleaningAction(raw: z.input<typeof ownerInput>): Promise<Result> {
  const p = ownerInput.safeParse(raw);
  if (!p.success) return { ok: false, error: "Choose one of the hours." };
  const owner = await getCurrentOwnerContext().catch(() => null);
  const s = owner ? await getOwnerStayRequestById(p.data.stayId) : null;
  if (!owner || !s || s.ownerId !== owner.ownerId || s.status !== "approved" || !s.organizationId) return { ok: false, error: "Stay not found." };
  const r = await chooseStayCleaning({ ref: { ownerStayId: s.id }, organizationId: s.organizationId, villaId: s.villaId, checkIn: s.requestedStart, checkOut: s.requestedEnd }, p.data.day, p.data.choice, null);
  revalidatePath(`/owner/stays/${s.id}`);
  refresh();
  return r;
}
