"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import {
  bookingInOrg,
  listCommitmentsForBooking,
  listCommitmentsForSession,
  scanOrgCommitments,
  sessionInOrg,
  setCommitmentStatus,
  type CommitmentRow,
} from "./commitments-service";

type ListResult = { ok: true; items: CommitmentRow[]; aiConfigured?: boolean } | { ok: false; error: string };
type Result = { ok: true } | { ok: false; error: string };

const idSchema = z.string().uuid();
const target = z.object({ bookingId: idSchema.optional(), sessionId: idSchema.optional() }).refine(
  (v) => Boolean(v.bookingId) !== Boolean(v.sessionId),
  "Pick a booking or a session.",
);

async function load(input: { bookingId?: string; sessionId?: string }, org: string): Promise<ListResult> {
  const p = target.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  if (p.data.bookingId) {
    if (!(await bookingInOrg(org, p.data.bookingId))) return { ok: false, error: "Booking not found." };
    return { ok: true, items: await listCommitmentsForBooking(org, p.data.bookingId) };
  }
  if (!(await sessionInOrg(org, p.data.sessionId!))) return { ok: false, error: "Session not found." };
  return { ok: true, items: await listCommitmentsForSession(org, p.data.sessionId!) };
}

export async function listCommitmentsAction(input: { bookingId?: string; sessionId?: string }): Promise<ListResult> {
  await requireInternalUser();
  return load(input, await requireOrgId());
}

/** Scan recent staff messages now (heuristic always; AI when a provider is configured), then return the list. */
export async function scanCommitmentsNowAction(input: { bookingId?: string; sessionId?: string }): Promise<ListResult> {
  await requireInternalUser();
  const org = await requireOrgId();
  const first = await load(input, org);
  if (!first.ok) return first;
  const r = await scanOrgCommitments(org, { sinceDays: 14, limit: 100, maxAiCalls: 10 });
  const list = await load(input, org);
  return list.ok ? { ...list, aiConfigured: r.aiConfigured } : list;
}

export async function setCommitmentStatusAction(input: {
  id: string;
  status: "open" | "done" | "dismissed";
}): Promise<Result> {
  const p = z.object({ id: idSchema, status: z.enum(["open", "done", "dismissed"]) }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const user = await requireInternalUser();
  const org = await requireOrgId();
  const actor = user.appUser?.id ?? null;
  const ok = await setCommitmentStatus(org, p.data.id, p.data.status, actor);
  if (!ok) return { ok: false, error: "Commitment not found." };
  await recordAuditEvent({
    organizationId: org,
    actorUserId: actor,
    action: `concierge_commitment.${p.data.status}`,
    entityType: "concierge_commitment",
    entityId: p.data.id,
    metadata: { status: p.data.status },
  });
  revalidatePath("/dashboard/attention");
  return { ok: true };
}
