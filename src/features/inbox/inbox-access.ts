import "server-only";

import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { INBOX_KINDS, type InboxKind } from "./inbox-pure";

/** Which conversation sources the current staff member may read / reply to (mirrors each source's own gate). */
export async function inboxAccess(): Promise<{ read: InboxKind[]; write: InboxKind[]; isInternal: boolean }> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode !== "demo" && !ctx.isInternal) return { read: [], write: [], isInternal: false };
  const guestWrite = hasPermission(ctx, "guests.write");
  const ownerWrite = hasPermission(ctx, "owners.write");
  const directRead = hasPermission(ctx, "direct_booking.guest_messages.read");
  const directWrite = hasPermission(ctx, "direct_booking.guest_messages.write");
  const read: InboxKind[] = ["thread"];
  const write: InboxKind[] = ["thread"];
  if (guestWrite) { read.push("concierge"); write.push("concierge"); }
  if (directRead || directWrite) read.push("direct");
  if (directWrite) write.push("direct");
  if (ownerWrite) { read.push("owner"); write.push("owner"); }
  return { read: INBOX_KINDS.filter((k) => read.includes(k)), write: INBOX_KINDS.filter((k) => write.includes(k)), isInternal: true };
}
