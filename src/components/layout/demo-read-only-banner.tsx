import "server-only";

import { getCurrentAuthUser } from "@/lib/supabase/server";

/** Stage 5 — strip shown to read-only demo logins in both product shells. */
export async function DemoReadOnlyBanner() {
  const user = await getCurrentAuthUser().catch(() => null);
  if (user?.app_metadata?.demo_read_only !== true) return null;
  return (
    <div
      role="status"
      className="w-full text-center text-[12px] py-1.5 px-4 bg-[var(--gold-soft,#f3ead7)] text-ink border-b border-line-soft"
    >
      Demo company · view only — you can explore everything; saving is turned off.
    </div>
  );
}
