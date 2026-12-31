"use client";

/** Owners list: filters, saved views, choosing several rows and changing them together. */

import { humanize } from "@/lib/display";
import * as React from "react";
import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, type Tone } from "@/components/dashboard/work-page";
import { kindWords, typeOfKind, type OwnerKind } from "@/features/owners/kinds";
import { OwnersRowActions } from "@/components/dashboard/owners/owners-row-actions";
import { CrmFilterBar } from "@/components/crm/crm-filter-bar";
import { OwnerTagsCell, type OwnerRowTag } from "./_owner-tags-cell";
import { SavedViewsBar, ALL_VIEW_ID } from "@/components/crm/saved-views-bar";
import { BulkActionBar } from "@/components/crm/bulk-action-bar";
import {
  matchAllConditions,
  type FilterCondition,
  type FilterFieldDef,
} from "@/features/crm/saved-views/filter-types";
import { matchTagCondition } from "./_owner-tag-filter";
import {
  bulkOwnerStatusAction,
  bulkOwnerTagAction,
  bulkOwnerAssignAction,
} from "@/features/owners/bulk-actions";
import type { SavedViewListItem } from "@/features/crm/saved-views/services";
import type { OwnerTier } from "@/components/owners/tier-ring";
import type { RiskLevel } from "@/components/owners/risk-pill";
import type { PortalStatus } from "@/components/owners/portal-dot";

/** Serializable owner row (no bigint / Date crosses the RSC boundary). */
export interface OwnerRowVM {
  id: string;
  displayName: string;
  legalName: string | null;
  kind: OwnerKind;
  tier: OwnerTier;
  ytdNetLabel: string;
  riskLevel: RiskLevel;
  riskSignalCount: number;
  portalStatus: PortalStatus;
  villaCount: number;
  lastContact: string | null;
  status: string;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  taxResidency: string | null;
  /** Photo of one of the owner's villas. */
  photo?: string;
  /** Villa codes in one line. */
  villas: string;
  /** Relationship-manager display label (migration 0178), or null when
   *  unassigned. Resolved from owners.assigned_app_user_id on the server. */
  assignedTo: string | null;
  /** CRM tags assigned to this owner (column + filter). */
  tags: OwnerRowTag[];
}

const RISK: Record<RiskLevel, { tone: Tone; words: string }> = {
  ok: { tone: "ok", words: "All good" },
  watch: { tone: "warn", words: "Keep an eye on it" },
  flag: { tone: "danger", words: "Needs attention" },
};

const CABINET: Record<PortalStatus, string> = {
  active: "Cabinet is open",
  invited: "Invited to the cabinet",
  "not-invited": "No cabinet yet",
};

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "onboarding", label: "Onboarding" },
  { value: "archived", label: "Archived" },
];

/** Maps each filter field key → the raw cell value on a row. */
function cellFor(row: OwnerRowVM, field: string): unknown {
  switch (field) {
    case "status":
      return row.status;
    case "type":
      return typeOfKind(row.kind);
    case "tier":
      return row.tier;
    case "riskLevel":
      return row.riskLevel;
    case "portalStatus":
      return row.portalStatus;
    case "nationality":
      return row.nationality;
    case "taxResidency":
      return row.taxResidency;
    case "email":
      return row.email;
    case "displayName":
      return row.displayName;
    default:
      return "";
  }
}

function toCsv(rows: OwnerRowVM[]): string {
  const header = [
    "Name",
    "Legal name",
    "Type",
    "Tier",
    "YTD net",
    "Retention",
    "Portal",
    "Tags",
    "Owner manager",
    "Status",
    "Nationality",
    "Tax residency",
    "Email",
    "Phone",
  ];
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [
      r.displayName,
      r.legalName ?? "",
      kindWords(r.kind),
      r.tier,
      r.ytdNetLabel,
      r.riskLevel,
      r.portalStatus,
      r.tags.map((t) => t.label).join("; "),
      r.assignedTo ?? "",
      r.status,
      r.nationality ?? "",
      r.taxResidency ?? "",
      r.email ?? "",
      r.phone ?? "",
    ]
      .map((v) => esc(String(v)))
      .join(","),
  );
  return [header.map(esc).join(","), ...lines].join("\r\n");
}

export interface OwnersListClientProps {
  rows: OwnerRowVM[];
  fields: FilterFieldDef[];
  savedViews: SavedViewListItem[];
  assignOptions: { id: string; label: string }[];
  canManage: boolean;
  canImpersonate: boolean;
  /** Server action passed from the page (impersonation form). */
  viewAsOwnerAction: (formData: FormData) => void | Promise<void>;
}

export function OwnersListClient({
  rows,
  fields,
  savedViews,
  assignOptions,
  canManage,
  canImpersonate,
  viewAsOwnerAction,
}: OwnersListClientProps) {
  const [conditions, setConditions] = React.useState<FilterCondition[]>([]);
  const [activeViewId, setActiveViewId] = React.useState<string>(ALL_VIEW_ID);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, startTransition] = React.useTransition();
  const [message, setMessage] = React.useState<string | null>(null);

  // Tag conditions need multi-membership semantics (an owner carries MANY
  // tags), so they are matched separately from the single-value cell fields
  // the shared <matchCondition> understands.
  const tagConditions = React.useMemo(
    () => conditions.filter((c) => c.field === "tags"),
    [conditions],
  );
  const scalarConditions = React.useMemo(
    () => conditions.filter((c) => c.field !== "tags"),
    [conditions],
  );

  const filtered = React.useMemo(() => {
    if (conditions.length === 0) return rows;
    return rows.filter((r) => {
      const scalarOk =
        scalarConditions.length === 0 ||
        matchAllConditions(scalarConditions, (f) => cellFor(r, f));
      if (!scalarOk) return false;
      const tagIds = r.tags.map((t) => t.id);
      return tagConditions.every((c) => matchTagCondition(tagIds, c));
    });
  }, [rows, conditions, scalarConditions, tagConditions]);

  // Keep selection in sync with the currently-visible rows.
  const visibleIds = React.useMemo(() => filtered.map((r) => r.id), [filtered]);
  const selectedVisible = visibleIds.filter((id) => selected.has(id));
  const allVisibleSelected =
    visibleIds.length > 0 && selectedVisible.length === visibleIds.length;

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  }
  function clearSelection() {
    setSelected(new Set());
  }

  function applyView(view: SavedViewListItem | null) {
    if (!view) {
      setActiveViewId(ALL_VIEW_ID);
      setConditions([]);
      return;
    }
    setActiveViewId(view.id);
    setConditions(view.conditions);
  }

  function runBulk(fn: () => Promise<{ ok: boolean; error?: string; affected?: number }>, verb: string) {
    setMessage(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) {
        setMessage(res.error ?? "Bulk action failed.");
        return;
      }
      setMessage(`${verb} ${res.affected ?? selectedVisible.length} owner${(res.affected ?? 1) === 1 ? "" : "s"}.`);
      clearSelection();
    });
  }

  function exportCsv() {
    const target = selectedVisible.length > 0 ? rows.filter((r) => selected.has(r.id)) : filtered;
    const csv = toCsv(target);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `owners-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <WorkCard
        title="All owners"
        count={filtered.length}
        aside={
          <SavedViewsBar
            entity="owners"
            views={savedViews}
            activeViewId={activeViewId}
            conditions={conditions}
            canManage={canManage}
            onSelectView={applyView}
          />
        }
      >
        <div className="owner-tools">
          <label className="all">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} /> Choose all
          </label>
          <CrmFilterBar
            fields={fields}
            conditions={conditions}
            onChange={(next) => {
              setConditions(next);
              setActiveViewId(ALL_VIEW_ID);
            }}
          />
        </div>
        {filtered.length === 0 && <p className="empty-note">No owners match these filters.</p>}
        <ul className="stays owners">
          {filtered.map((o) => (
            <li key={o.id} data-picked={selected.has(o.id) || undefined}>
              <label className="pick">
                <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggleRow(o.id)} aria-label={`Select ${o.displayName}`} />
              </label>
              <VillaThumb url={o.photo} code={null} />
              <div className="who">
                <Link href={`/dashboard/owners/${o.id}`}>{o.displayName}</Link>
                <small>
                  {[
                    o.status !== "active" ? String(humanize(o.status)) : null,
                    o.legalName && o.legalName !== o.displayName ? o.legalName : null,
                    o.villas || "No villa linked yet",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              <div className="state">
                <StateDot tone={RISK[o.riskLevel].tone}>{RISK[o.riskLevel].words}</StateDot>
                <small>{CABINET[o.portalStatus]}</small>
              </div>
              <div className="with">
                {o.assignedTo ? <span>{o.assignedTo}</span> : <span data-none>No manager yet</span>}
                {o.tags.length > 0 && <OwnerTagsCell tags={o.tags} />}
              </div>
              <span className="sum">{o.ytdNetLabel || <small>No income yet</small>}</span>
              <div className="more">
                {canImpersonate && (
                  <form action={viewAsOwnerAction}>
                    <input type="hidden" name="ownerId" value={o.id} />
                    <button type="submit" className="btn btn-ghost btn-sm" title="Open this owner's cabinet">
                      View as owner
                    </button>
                  </form>
                )}
                <OwnersRowActions
                  kind="owner"
                  row={{
                    id: o.id,
                    displayName: o.displayName,
                    detailHref: `/dashboard/owners/${o.id}`,
                    values: {
                      kind: o.kind,
                      displayName: o.displayName,
                      legalName: o.legalName ?? "",
                      email: o.email ?? "",
                      phone: o.phone ?? "",
                      nationality: o.nationality ?? "",
                      taxResidency: o.taxResidency ?? "",
                      status: o.status,
                    },
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      </WorkCard>

      <BulkActionBar
        selectedCount={selectedVisible.length}
        onClear={clearSelection}
        statusOptions={STATUS_OPTIONS}
        assignOptions={assignOptions}
        busy={busy}
        message={message}
        onStatusChange={(status) =>
          runBulk(() => bulkOwnerStatusAction({ ids: selectedVisible, status: status as "active" | "onboarding" | "archived" }), "Updated")
        }
        onTag={(tag) => runBulk(() => bulkOwnerTagAction({ ids: selectedVisible, tag }), "Tagged")}
        onAssign={(assigneeId) =>
          runBulk(() => bulkOwnerAssignAction({ ids: selectedVisible, assigneeAppUserId: assigneeId }), "Assigned")
        }
        onExportCsv={exportCsv}
      />
    </>
  );
}
