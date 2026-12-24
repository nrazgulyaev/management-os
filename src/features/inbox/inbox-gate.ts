import "server-only";

import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { inboxAccess } from "./inbox-access";
import { INBOX_KINDS, type InboxKind } from "./inbox-pure";
import { conversationInOrg } from "./inbox-queries";

const target = z.object({ kind: z.enum(INBOX_KINDS as unknown as [InboxKind, ...InboxKind[]]), id: z.string().uuid() });

export type Fail = { ok: false; error: string };
export const NOT_FOUND: Fail = { ok: false, error: "Conversation not found." };
const FORBIDDEN: Fail = { ok: false, error: "Your role cannot use this channel." };

/** Every inbox action starts here: staff, a source the role may use, a conversation of this company. */
export async function gate(
  raw: unknown,
  need: "read" | "write",
): Promise<{ ok: true; org: string; kind: InboxKind; id: string; userId: string | null } | Fail> {
  const ctx = await requireInternalUser();
  const p = target.safeParse(raw);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const acc = await inboxAccess();
  if (!(need === "read" ? acc.read : acc.write).includes(p.data.kind)) return FORBIDDEN;
  const org = await requireOrgId();
  if (!(await conversationInOrg(org, p.data.kind, p.data.id))) return NOT_FOUND;
  return { ok: true, org, kind: p.data.kind, id: p.data.id, userId: ctx.appUser?.id ?? null };
}
