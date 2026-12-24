import "server-only";

import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { INBOX_KINDS, type InboxKind } from "./inbox-pure";

/** Which conversation sources the current staff member may read / reply to (mirrors each source's own gate). */
export async function inboxAccess(): Promise<{ read: InboxKind[]; write: InboxKind[]; isInternal: boolean }> {
  const ctx = await getCurrentUserContext();
  if (ctx.mode !== "demo" && !ctx.isInternal) return { read: [], write: [], isInternal: false };
  const guestWrite = hasPermission(ctx, "guests.write");
  const ownerWrite = hasPermission(ctx, "owners.write");
  const directRead = hasPermission(ctx, "direct_booking.guest_messages.read");
  const directWrite = hasPermission(ctx, "direct_booking.guest_messages.write");
  // With the guest inbox on, conversations hold guests' bookings and Wi-Fi passwords:
  // only roles that work with guests or bookings see them. Switched off, all staff do, as before.
  const guestInbox = ctx.mode !== "demo" && (await getWorkTools(await requireOrgId())).guestInbox;
  const threads = !guestInbox || guestWrite || hasPermission(ctx, "bookings.write");
  const read: InboxKind[] = threads ? ["thread"] : [];
  const write: InboxKind[] = threads ? ["thread"] : [];
  if (guestWrite) { read.push("concierge"); write.push("concierge"); }
  if (directRead || directWrite) read.push("direct");
  if (directWrite) write.push("direct");
  if (ownerWrite) { read.push("owner"); write.push("owner"); }
  return { read: INBOX_KINDS.filter((k) => read.includes(k)), write: INBOX_KINDS.filter((k) => write.includes(k)), isInternal: true };
}
