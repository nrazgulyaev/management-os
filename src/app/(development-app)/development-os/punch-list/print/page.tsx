import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import { DevelopmentShell } from "@/components/development/development-shell";
import { PrintButton } from "@/components/development/punch-list/punch-client";
import { requireOrgId } from "@/features/auth/require-org";
import { listPunchItems, todayIso } from "@/lib/development/server/punch-list/punch-queries";
import { isOverdue } from "@/lib/development/punch-list/punch-pure";
import { formatDate } from "@/lib/utils";

/** Printable snag list, grouped by contractor, to hand to a contractor on paper. */
export const metadata: Metadata = { title: "Printable punch list · Development OS" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function PunchPrintPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const rows = await listPunchItems(orgId, {
    projectId: one(sp.project), villaId: one(sp.unit), trade: one(sp.trade), vendorId: one(sp.vendor),
    status: one(sp.status) ?? "open_all", overdue: one(sp.overdue) === "1",
  }, 3000);
  const today = todayIso();
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = r.vendor_name ?? "No contractor assigned";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return (
    <DevelopmentShell>
      <div className="flex items-center justify-between print:hidden mb-4">
        <h1 className="text-[20px]">Printable punch list</h1>
        <PrintButton />
      </div>
      <p className="text-[12px] text-ink-3 mb-4">Printed {formatDate(today, "short")}. Open snags only unless a status filter is set.</p>
      {groups.size === 0 && <p className="text-sm text-ink-3">No snags match.</p>}
      {[...groups.entries()].map(([vendor, items]) => (
        <section key={vendor} className="mb-8 break-inside-avoid">
          <h2 className="text-[16px] font-medium mb-2">{vendor} ({items.length})</h2>
          <table className="data">
            <thead><tr><th>Code</th><th>Unit / location</th><th>Trade</th><th>Snag</th><th>Priority</th><th>Due</th><th>Done</th></tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="text-[12px]">{r.code}</td>
                  <td className="text-[12px]">{[r.unit_label, r.location].filter(Boolean).join(" / ") || "Common areas"}</td>
                  <td className="text-[12px]">{r.trade.replace(/_/g, " ")}</td>
                  <td className="text-[12px]">{r.description}</td>
                  <td className="text-[12px]">{humanize(r.priority)}</td>
                  <td className="text-[12px]">{r.due_date ? formatDate(r.due_date, "short") : "-"}{isOverdue(r.due_date, r.status, today) ? " (overdue)" : ""}</td>
                  <td className="text-[12px]">[ ]</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </DevelopmentShell>
  );
}
