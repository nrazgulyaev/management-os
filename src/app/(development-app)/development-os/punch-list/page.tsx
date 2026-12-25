import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { AddPunch, PunchStatusButtons, PunchSyncBanner } from "@/components/development/punch-list/punch-client";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { safeQuery } from "@/lib/development/safe-query";
import { listPunchItems, punchCounts, punchOptions, todayIso, unitSummaries } from "@/lib/development/server/punch-list/punch-queries";
import { PUNCH_STATUSES, PUNCH_TRADES, STATUS_LABEL, isOverdue } from "@/lib/development/punch-list/punch-pure";
import { selectCls } from "@/components/admin/form-shell";
import { formatDate } from "@/lib/utils";

/** Punch list (snag list): per project and unit, with filters, counts, bulk add and CSV export. */
export const metadata: Metadata = { title: "Punch list · Development OS" };
export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const PRIO_TONE = { critical: "danger", high: "warn", medium: "soft", low: "soft" } as const;
const STATUS_TONE = { open: "warn", in_progress: "info", ready_for_review: "gold", closed: "ok" } as const;

export default async function PunchListPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const viewerId = (await requireInternalUser()).appUser?.id ?? "";
  const f = {
    projectId: one(sp.project), villaId: one(sp.unit), status: one(sp.status), trade: one(sp.trade),
    vendorId: one(sp.vendor), overdue: one(sp.overdue) === "1",
  };
  const empty = { projects: [], villas: [], vendors: [], users: [], drawings: [] };
  const [opts, rows, counts, units] = await Promise.all([
    safeQuery("punch.options", punchOptions(orgId), empty),
    safeQuery("punch.list", listPunchItems(orgId, f), []),
    safeQuery("punch.counts", punchCounts(orgId, { projectId: f.projectId, villaId: f.villaId }), { total: 0, open: 0, in_progress: 0, ready_for_review: 0, closed: 0, overdue: 0 }),
    safeQuery("punch.units", unitSummaries(orgId, f.projectId), []),
  ]);
  const today = todayIso();
  const qs = new URLSearchParams();
  if (f.projectId) qs.set("project", f.projectId);
  if (f.villaId) qs.set("unit", f.villaId);
  if (f.status) qs.set("status", f.status);
  if (f.trade) qs.set("trade", f.trade);
  if (f.vendorId) qs.set("vendor", f.vendorId);
  if (f.overdue) qs.set("overdue", "1");
  const q = qs.toString();
  const villasForProject = f.projectId ? opts.villas.filter((v) => v.project_id === f.projectId) : opts.villas;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb"><Link href="/development-os">Development OS</Link> / <span>Punch list</span></div>
          <h1>Punch list</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Snags found at walk-throughs, per project and unit. Each moves from open to in progress to ready for review to closed,
            and a villa should not be handed over to management while snags are open. Internal only: buyers and investors do not see this.
          </p>
        </div>
        <div className="flex gap-2">
          <a className="btn btn-ghost btn-sm" href={`/api/development/punch/export${q ? `?${q}` : ""}`}>Export CSV</a>
          <Link className="btn btn-ghost btn-sm" href={`/development-os/punch-list/print${q ? `?${q}` : ""}`}>Printable list</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        {[
          ["Open", counts.open], ["In progress", counts.in_progress], ["Ready for review", counts.ready_for_review],
          ["Closed", counts.closed], ["Overdue", counts.overdue],
        ].map(([l, n]) => (
          <Card key={String(l)} padding="default"><div className="label">{l}</div><div className={`num text-[22px] ${l === "Overdue" && Number(n) > 0 ? "text-danger" : ""}`}>{n}</div></Card>
        ))}
      </div>

      <div className="mb-3"><PunchSyncBanner viewerId={viewerId} /></div>
      <h2 className="section-title">Add snags</h2>
      <Card padding="default"><AddPunch opts={opts} viewerId={viewerId} defaultProjectId={f.projectId} defaultVillaId={f.villaId} /></Card>

      {units.length > 0 && (
        <>
          <div className="label mt-6 mb-2.5">By unit</div>
          <Card padding="none" overflowHidden>
            <table className="data">
              <thead><tr><th>Unit</th><th>Open</th><th>Overdue</th><th>Closed</th></tr></thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.villa_id}>
                    <td className="row-title"><Link href={`/development-os/punch-list?unit=${u.villa_id}`}>{u.unit_label}</Link></td>
                    <td className="num">{u.open}</td>
                    <td className={`num ${u.overdue ? "text-danger" : ""}`}>{u.overdue}</td>
                    <td className="num">{u.closed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      <div className="label mt-6 mb-2.5">Snags</div>
      <form method="get" className="flex flex-wrap items-end gap-2 mb-3">
        <select name="project" defaultValue={f.projectId ?? ""} className={`${selectCls} !w-auto`}>
          <option value="">All projects</option>{opts.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select name="unit" defaultValue={f.villaId ?? ""} className={`${selectCls} !w-auto`}>
          <option value="">All units</option>{villasForProject.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
        <select name="status" defaultValue={f.status ?? ""} className={`${selectCls} !w-auto`}>
          <option value="">Any status</option><option value="open_all">Not closed</option>
          {PUNCH_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select name="trade" defaultValue={f.trade ?? ""} className={`${selectCls} !w-auto`}>
          <option value="">Any trade</option>{PUNCH_TRADES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
        </select>
        <select name="vendor" defaultValue={f.vendorId ?? ""} className={`${selectCls} !w-auto`}>
          <option value="">Any contractor</option>{opts.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-[12px] h-10"><input type="checkbox" name="overdue" value="1" defaultChecked={f.overdue} /> Overdue only</label>
        <button className="btn btn-ghost btn-sm" type="submit">Filter</button>
        {q && <Link className="btn btn-ghost btn-sm" href="/development-os/punch-list">Clear</Link>}
      </form>

      {rows.length === 0 ? (
        <Card padding="default"><EmptyState title="No snags" description={q ? "Nothing matches these filters." : "Add the first snags above, one line per defect."} /></Card>
      ) : (
        <Card padding="none" overflowHidden>
          <table className="data">
            <thead>
              <tr><th>Snag</th><th>Unit / location</th><th>Trade</th><th>Priority</th><th>Contractor</th><th>Due</th><th>Status</th><th aria-label="Actions" /></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const late = isOverdue(r.due_date, r.status, today);
                return (
                  <tr key={r.id}>
                    <td className="row-title max-w-[320px]">
                      <Link href={`/development-os/punch-list/${r.id}`}>{r.description.length > 90 ? `${r.description.slice(0, 90)}…` : r.description}</Link>
                      <div className="text-[11px] text-ink-3">{r.code} · {r.project_name}</div>
                    </td>
                    <td className="text-[12px]">{r.unit_label ?? "Common areas"}{r.location ? <div className="text-ink-3">{r.location}</div> : null}</td>
                    <td className="text-[12px]">{r.trade.replace(/_/g, " ")}</td>
                    <td><HandoffBadge tone={PRIO_TONE[r.priority as keyof typeof PRIO_TONE] ?? "soft"}>{humanize(r.priority)}</HandoffBadge></td>
                    <td className="text-[12px]">{r.vendor_name ?? <span className="text-ink-3">-</span>}</td>
                    <td className={`text-[12px] ${late ? "text-danger" : ""}`}>{r.due_date ? formatDate(r.due_date, "short") : "-"}{late ? " (overdue)" : ""}</td>
                    <td>
                      <HandoffBadge tone={STATUS_TONE[r.status as keyof typeof STATUS_TONE] ?? "soft"}>{STATUS_LABEL[r.status as keyof typeof STATUS_LABEL] ?? r.status}</HandoffBadge>
                      {r.rejection_reason && r.status === "open" && <div className="text-[11px] text-danger mt-1">Sent back: {r.rejection_reason}</div>}
                    </td>
                    <td><PunchStatusButtons id={r.id} status={r.status} viewerId={viewerId} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </DevelopmentShell>
  );
}
