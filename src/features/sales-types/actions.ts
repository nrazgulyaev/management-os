"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import { archiveSalesType, createSalesType, editSalesType, type Actor } from "./manage";

type Result = { ok: true } | { ok: false; error: string };
const DENIED: Result = { ok: false, error: "You don't have permission to change how pools are sold." };
const bad = (e: z.ZodError): Result => ({ ok: false, error: e.issues[0]?.message ?? "Check the form." });

async function actor(): Promise<Actor | null> {
  if (!(await canManageEntity("channel"))) return null;
  const me = await getCurrentAppUser();
  return me ? { organizationId: me.organizationId, userId: me.id } : null;
}

const fields = {
  name: z.string().trim().min(2, "Name the pool the way a guest would understand it.").max(80),
  villaIds: z.array(z.string().uuid()).max(100),
  leadVillaId: z.string().uuid("Choose the main villa."),
  settleDays: z.coerce.number({ invalid_type_error: "Enter the days as a number." }).int("Enter whole days.").min(0, "Enter 0 or more days.").max(60, "Enter 60 days or fewer."),
};
const createSchema = z.object({ ...fields, poolId: z.string().uuid().nullable() });
const editSchema = z.object({ ...fields, id: z.string().uuid() });

const refresh = () => {
  revalidatePath("/dashboard/channels", "layout");
  revalidatePath("/dashboard/bookings", "layout");
};

export async function createSalesTypeAction(input: { name: string; poolId: string | null; villaIds: string[]; leadVillaId: string; settleDays: string }): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  const p = createSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const r = await createSalesType(me, p.data);
  refresh();
  return r;
}

export async function editSalesTypeAction(input: { id: string; name: string; villaIds: string[]; leadVillaId: string; settleDays: string }): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  const p = editSchema.safeParse(input);
  if (!p.success) return bad(p.error);
  const { id, ...rest } = p.data;
  const r = await editSalesType(me, id, rest);
  refresh();
  return r;
}

export async function archiveSalesTypeAction(id: string): Promise<Result> {
  const me = await actor();
  if (!me) return DENIED;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "The pool was not found." };
  const r = await archiveSalesType(me, id);
  refresh();
  return r;
}
