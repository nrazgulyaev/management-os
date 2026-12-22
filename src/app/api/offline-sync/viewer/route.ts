import { NextResponse } from "next/server";
import { getCurrentAppUser } from "@/features/auth/current-user";

export const dynamic = "force-dynamic";

/**
 * Who is signed in on this device, for the offline queue: `{ viewerId: null }`
 * means signed out. A plain GET, so an ended session answers instead of being
 * redirected to the login page like a server action would be.
 */
export async function GET() {
  const me = await getCurrentAppUser();
  return NextResponse.json({ viewerId: me?.id ?? null }, { headers: { "Cache-Control": "no-store" } });
}
