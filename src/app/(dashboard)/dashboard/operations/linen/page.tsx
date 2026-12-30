import type { Metadata } from "next";
import { FigureStrip, WorkHead } from "@/components/dashboard/work-page";
import { LinenDesk } from "@/components/operations/linen-desk";
import { loadView } from "@/components/operations/linen-view";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { LAUNDRY_DAYS, loadLinen } from "@/features/operations/linen";
import { linenMissing, linenTotal, linenWords } from "@/features/operations/linen-pure";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata: Metadata = { title: "Linen and laundry · Operations" };
export const dynamic = "force-dynamic";

export default async function LinenPage() {
  const [ctx, linen] = await Promise.all([getCurrentUserContext(), safeQuery("operations.linen", requireOrgId().then(loadLinen), { dirty: {}, away: [], returned: [], laundry: null })]);
  const away = linen.away.map((l) => loadView(l, "en"));
  const out = linen.away.reduce((n, l) => n + linenTotal(l.items), 0);
  const late = away.filter((l) => l.late).length;
  const lost = linen.returned.reduce((n, l) => n + linenTotal(linenMissing(l.items, l.back)), 0);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/housekeeping", label: "Housekeeping" }} title="Linen and laundry" lead="Cleaners count dirty linen on their phones. The senior cleaner sends it and counts what comes back." />
      <FigureStrip
        lead={{ label: "To send", value: linenTotal(linen.dirty), sub: linenTotal(linen.dirty) > 0 ? "pieces of dirty linen" : "nothing is waiting" }}
        rest={[
          { label: "At the laundry", value: out, sub: linen.away.length === 1 ? "in 1 load" : `in ${linen.away.length} loads` },
          { label: "Late", value: late, sub: `more than ${LAUNDRY_DAYS} days away`, tone: late > 0 ? "danger" : undefined },
          { label: "Missing", value: lost, sub: "from the last loads", tone: lost > 0 ? "danger" : undefined },
        ]}
      />
      <LinenDesk lang="en" dirty={linen.dirty} away={away} laundry={linen.laundry} canSend={hasPermission(ctx, "operations.assign")}>
        {linen.returned.length > 0 && (
          <section className="linen-back">
            <h2>Came back</h2>
            {linen.returned.map((l) => {
              const missing = linenMissing(l.items, l.back);
              return (
                <p key={l.id}>
                  <b>{loadView(l, "en").since}</b>
                  <span>{`${linenTotal(l.items)} pieces${l.laundry ? `, ${l.laundry}` : ""}`}</span>
                  <span data-bad={linenTotal(missing) > 0 ? "" : undefined}>{linenTotal(missing) > 0 ? `Missing ${linenWords(missing)}` : "All came back"}</span>
                </p>
              );
            })}
          </section>
        )}
      </LinenDesk>
    </div>
  );
}
