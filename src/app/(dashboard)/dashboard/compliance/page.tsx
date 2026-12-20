import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DbStatusNotice } from "@/components/admin/db-status";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listPickerOptions, listRadarEntries } from "@/features/compliance/server";
import {
  BUCKETS,
  BUCKET_LABEL,
  CATEGORIES,
  CATEGORY_LABEL,
  groupByBucket,
  summariseByVilla,
  type Bucket,
  type ComplianceCategory,
} from "@/lib/compliance/compliance-pure";
import { ComplianceRow, NewItemButton } from "@/components/compliance/compliance-client";

export const metadata = { title: "Compliance radar" };
export const dynamic = "force-dynamic";

const TONE: Record<Bucket, "danger" | "warn" | "amber" | "info" | "soft" | "ok"> = {
  overdue: "danger", d30: "warn", d60: "amber", d90: "info", later: "ok", none: "soft",
};

export default async function CompliancePage({
  searchParams,
}: {
  searchParams: Promise<{ villa?: string; category?: string }>;
}) {
  await requirePermission("documents.read");
  const orgId = await requireOrgId();
  const sp = await searchParams;
  const [all, options] = await Promise.all([listRadarEntries(orgId), listPickerOptions(orgId)]);

  const villaFilter = sp.villa ?? "";
  const catFilter = (CATEGORIES as readonly string[]).includes(sp.category ?? "") ? (sp.category as ComplianceCategory) : null;
  const entries = all.filter(
    (e) => (!villaFilter || (villaFilter === "company" ? e.villaId === null : e.villaId === villaFilter)) && (!catFilter || e.category === catFilter),
  );
  const grouped = groupByBucket(entries);
  const summary = summariseByVilla(all);
  const href = (villa: string, category: string) => {
    const q = new URLSearchParams();
    if (villa) q.set("villa", villa);
    if (category) q.set("category", category);
    const s = q.toString();
    return `/dashboard/compliance${s ? `?${s}` : ""}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Dashboard</Link> / <span>Compliance radar</span>
          </div>
          <h1>Compliance radar</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Every permit, licence, lease, insurance, visa and contract with a date, in one place. Items from your register
            sit next to dates already recorded elsewhere (documents, project leaseholds, owner shares, staff contracts).
            A daily alert goes to the responsible person at 60, 30, 7 and 0 days.
          </p>
        </div>
        <NewItemButton options={options} />
      </div>
      <DbStatusNotice />

      <div className="flex flex-wrap gap-2">
        {summary.map((s) => (
          <Link
            key={s.villaId ?? "company"}
            href={href(s.villaId ?? "company", catFilter ?? "")}
            className="card px-3 py-2 text-[12px] flex items-center gap-2"
          >
            <span className="row-title">{s.villaName}</span>
            {s.overdue > 0 && <HandoffBadge tone="danger">{s.overdue} overdue</HandoffBadge>}
            {s.d30 > 0 && <HandoffBadge tone="warn">{s.d30} within 30d</HandoffBadge>}
            <span className="text-ink-3">{s.total} tracked</span>
          </Link>
        ))}
      </div>

      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-[12px] text-ink-3">
          Villa
          <select name="villa" defaultValue={villaFilter} className="h-9 px-2 rounded-sm border border-line-soft bg-canvas text-sm text-ink">
            <option value="">All</option>
            <option value="company">Company-wide</option>
            {options.villas.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-ink-3">
          Category
          <select name="category" defaultValue={catFilter ?? ""} className="h-9 px-2 rounded-sm border border-line-soft bg-canvas text-sm text-ink">
            <option value="">All</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
        <button type="submit" className="h-9 px-3 rounded-sm border border-line-soft text-sm">Filter</button>
        {(villaFilter || catFilter) && <Link href="/dashboard/compliance" className="text-sm text-ink-3 underline h-9 flex items-center">Clear</Link>}
      </form>

      {all.length === 0 && (
        <div className="card p-6 text-[13px] text-ink-3">
          Nothing is tracked yet. Add your first permit, licence, lease or insurance policy with the button above.
        </div>
      )}

      {BUCKETS.map((b) =>
        grouped[b].length === 0 ? null : (
          <section key={b} className="card overflow-hidden">
            <div className="px-5 py-3 flex items-center gap-3 border-b border-line-soft">
              <HandoffBadge tone={TONE[b]}>{BUCKET_LABEL[b]}</HandoffBadge>
              <span className="text-[12px] text-ink-3">{grouped[b].length} item{grouped[b].length === 1 ? "" : "s"}</span>
            </div>
            <table className="data">
              <thead>
                <tr><th>Item</th><th>Villa</th><th>Category</th><th>Expires</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {grouped[b].map((e) => (
                  <ComplianceRow key={e.key} entry={e} options={options} />
                ))}
              </tbody>
            </table>
          </section>
        ),
      )}
    </div>
  );
}
