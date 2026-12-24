import { createHash, timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { channelTransportAccounts } from "@/lib/db/schema/channel-delivery";
import { openSecret } from "@/lib/channel-manager/delivery/accounts";
import { pullChanges } from "@/lib/channel-manager/delivery/intake";
import { pullMessages } from "@/lib/channel-manager/delivery/messages";
import { safeErrorText } from "@/lib/channel-manager/delivery/transport";
import { logger } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * "Something changed": nothing in the body is read or trusted. Bookings come from
 * the change feed, now, or with the next minute's job if this attempt fails.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const db = getDb();
  if (!db || !/^[0-9a-f-]{36}$/i.test(accountId)) return NextResponse.json({ ok: false }, { status: 404 });
  const [account] = await db.select().from(channelTransportAccounts).where(eq(channelTransportAccounts.id, accountId)).limit(1);
  const given = request.headers.get("x-arconique-signal") ?? "";
  const expected = account?.webhookSecret ? openSecret(account.webhookSecret) : null;
  if (!expected || !timingSafeEqual(digest(given), digest(expected))) return NextResponse.json({ ok: false }, { status: 401 });

  await db.update(channelTransportAccounts).set({ feedSignalAt: sql`now()` }).where(eq(channelTransportAccounts.id, accountId));
  after(async () => {
    try {
      await pullChanges(accountId);
      await pullMessages(accountId);
    } catch (err) {
      logger.error("channel signal not handled", { area: "channel.webhook", accountId, organizationId: account.organizationId, error: safeErrorText(err) });
    }
  });
  return NextResponse.json({ ok: true });
}
