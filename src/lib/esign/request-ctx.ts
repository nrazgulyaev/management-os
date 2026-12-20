import "server-only";

import { headers } from "next/headers";

/** IP + user agent of the current request; nulls outside a request scope. */
export async function readRequestCtx(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    return {
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null,
      userAgent: h.get("user-agent")?.slice(0, 400) ?? null,
    };
  } catch {
    return { ip: null, userAgent: null };
  }
}
