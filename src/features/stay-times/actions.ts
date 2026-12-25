"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { askStayTime } from "./ask";

const input = z.object({ bookingId: z.string().uuid(), side: z.enum(["arrival", "departure"]) });

/** Sends the guest one question. Whoever may answer guests in the inbox may ask. */
export async function askStayTimeAction(raw: { bookingId: string; side: "arrival" | "departure" }): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await requireInternalUser();
  if (!(await inboxAccess()).write.includes("thread")) return { ok: false, error: "Your role cannot write to guests." };
  const p = input.safeParse(raw);
  if (!p.success) return { ok: false, error: "Invalid request." };
  if (!ctx.appUser) return { ok: false, error: "Sign in again to write to guests." };
  const done = await askStayTime(await requireOrgId(), p.data.bookingId, p.data.side, ctx.appUser.id);
  if (done.ok) revalidatePath("/dashboard/bookings");
  return done;
}
