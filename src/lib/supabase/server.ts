import "server-only";

import { cache } from "react";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { env, isSupabaseAuthConfigured } from "@/lib/env";
import { sessionCookieName, requestHost } from "@/lib/platform-hosts";

/**
 * Server-side Supabase client bound to the current request's cookies.
 * Returns null when Supabase env is missing — callers should check.
 *
 * Every platform address keeps its own session: the cookie has no `Domain`, so
 * the browser sends it only to the address that set it, and its name differs
 * per address (see platform-hosts.ts).
 */
export async function getSupabaseServer(): Promise<SupabaseClient | null> {
  if (!isSupabaseAuthConfigured()) return null;
  const cookieStore = await cookies();
  const cookieName = sessionCookieName(requestHost(await headers()));
  return createServerClient(
    env.public.NEXT_PUBLIC_SUPABASE_URL!,
    env.public.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      ...(cookieName ? { cookieOptions: { name: cookieName, secure: true } } : {}),
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot mutate cookies — ignore safely.
            // Sign-in/out flows must run inside a Server Action or Route Handler.
          }
        },
      },
    },
  );
}

/**
 * Returns the current session's user, or null if Supabase is not configured
 * or the visitor is anonymous.
 *
 * PERF: wrapped in React `cache()` so the underlying `supabase.auth.getUser()`
 * network round-trip to Supabase Auth runs at most ONCE per request render,
 * even though the layout guard, products-access, the dashboard shell and the
 * page body each resolve the user. Previously this fired 2–4× per page render
 * — pure latency on every navigation. `cache()` dedup is request-scoped only
 * (no cross-request staleness).
 */
export const getCurrentAuthUser = cache(async () => {
  const supabase = await getSupabaseServer();
  if (!supabase) return null;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});
