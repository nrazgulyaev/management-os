"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startInspectionAction } from "@/features/operations/inspection-actions";

interface Props {
  /** Start for an existing turnover (villa implied). */
  turnoverId?: string;
  /** Re-inspect a completed inspection. */
  reinspectOf?: string;
  label?: string;
  /** Ad-hoc: let the user pick a villa. */
  villas?: Array<{ id: string; label: string }>;
  templates?: Array<{ id: string; name: string }>;
  /** Inside a list row: no filled button. */
  quiet?: boolean;
}

export function StartInspectionButton({ turnoverId, reinspectOf, label = "Start inspection", villas, templates, quiet }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [villaId, setVillaId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const needsVilla = !turnoverId && !reinspectOf;

  return (
    <span className="start-check">
      {needsVilla && (
        <select value={villaId} onChange={(e) => setVillaId(e.target.value)} aria-label="Villa">
          <option value="">Choose a villa</option>
          {villas?.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      )}
      {needsVilla && templates && templates.length > 1 && (
        <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-label="List of points">
          <option value="">The usual list</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      <button
        type="button"
        className={`btn ${quiet ? "btn-ghost" : "btn-primary"}`}
        disabled={pending || (needsVilla && !villaId)}
        onClick={() =>
          start(async () => {
            setErr(null);
            const r = await startInspectionAction({
              turnoverId: turnoverId ?? null,
              reinspectOf: reinspectOf ?? null,
              villaId: needsVilla ? villaId : null,
              templateId: templateId || null,
            });
            if (!r.ok) setErr(r.error);
            else router.push(`/dashboard/operations/inspections/${r.id}`);
          })
        }
      >
        {pending ? "Starting…" : label}
      </button>
      {err && <em role="alert">{err}</em>}
    </span>
  );
}
