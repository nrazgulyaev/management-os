"use client";

import { useState } from "react";

export interface TargetOption {
  id: string;
  label: string;
}

export interface AssignmentDraft {
  /** Exactly one of villaId / projectId is set. */
  villaId: string | null;
  projectId: string | null;
  weight: number;
}

interface Row extends AssignmentDraft {
  /** "villa" | "project" — drives which picker shows. */
  kind: "villa" | "project";
}

/**
 * Multi-target assignment editor. Lets you attach a staff member to N villas
 * and/or projects, each with a per_villa fan-out weight. Serialises its rows
 * into a single hidden input named `assignments` (JSON) that the server action
 * parses with `assignmentInputSchema`.
 *
 * For per_villa_fixed staff the monthly cost = per_villa_rate × Σ(weights) and
 * one expense line is posted PER row. For salaried staff the first row is the
 * single target (fallback allocation scope applies when there are no rows).
 */
export function AssignmentEditor({
  villas,
  projects,
  initial,
  weightRelevant,
  empty,
}: {
  villas: TargetOption[];
  projects: TargetOption[];
  initial: AssignmentDraft[];
  /** When true (per_villa_fixed) the weight column matters; otherwise hint it. */
  weightRelevant: boolean;
  /** What it means that no place is chosen. */
  empty: string;
}) {
  const [rows, setRows] = useState<Row[]>(
    initial.map((a) => ({
      ...a,
      kind: a.projectId ? "project" : "villa",
    })),
  );

  function update(i: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }
  function addRow(kind: "villa" | "project") {
    setRows((prev) => [...prev, { kind, villaId: null, projectId: null, weight: 1 }]);
  }
  function removeRow(i: number) {
    setRows((prev) => prev.filter((_, idx) => idx !== i));
  }

  // Only emit rows that picked a target.
  const payload: AssignmentDraft[] = rows
    .filter((r) => (r.kind === "villa" ? r.villaId : r.projectId))
    .map((r) => ({
      villaId: r.kind === "villa" ? r.villaId : null,
      projectId: r.kind === "project" ? r.projectId : null,
      weight: r.weight > 0 ? r.weight : 1,
    }));

  return (
    <div className="places">
      <input type="hidden" name="assignments" value={JSON.stringify(payload)} />
      {rows.length === 0 && <p className="case-none">{weightRelevant ? "Nothing chosen yet. A person paid by villa needs at least one villa here." : empty}</p>}
      {rows.map((r, i) => (
        <div key={i} className="place" data-count={weightRelevant || undefined}>
          {r.kind === "villa" ? (
            <label>
              <span>Villa</span>
              <select value={r.villaId ?? ""} onChange={(e) => update(i, { villaId: e.target.value || null })}>
                <option value="">Choose a villa</option>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              <span>Project</span>
              <select value={r.projectId ?? ""} onChange={(e) => update(i, { projectId: e.target.value || null })}>
                <option value="">Choose a project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {weightRelevant && (
            <label>
              <span>Times the rate</span>
              <input type="number" min="0.001" step="0.001" value={r.weight} onChange={(e) => update(i, { weight: Number(e.target.value) })} />
            </label>
          )}
          <button type="button" onClick={() => removeRow(i)} className="rule-off" aria-label={`Remove ${r.kind} ${i + 1}`}>
            Remove
          </button>
        </div>
      ))}
      <div className="place-add">
        <button type="button" onClick={() => addRow("villa")} className="btn btn-secondary">
          Add a villa
        </button>
        <button type="button" onClick={() => addRow("project")} className="btn btn-secondary">
          Add a project
        </button>
        {weightRelevant && payload.length > 0 && <span>Paid for {Math.round(payload.reduce((a, r) => a + r.weight, 0) * 1000) / 1000} in total</span>}
      </div>
    </div>
  );
}
