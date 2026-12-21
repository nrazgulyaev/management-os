"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { startInspectionAction } from "@/features/operations/inspection-actions";
import { selectCls } from "@/components/admin/form-shell";

interface Props {
  /** Start for an existing turnover (villa implied). */
  turnoverId?: string;
  /** Re-inspect a completed inspection. */
  reinspectOf?: string;
  label?: string;
  /** Ad-hoc: let the user pick a villa. */
  villas?: Array<{ id: string; label: string }>;
  templates?: Array<{ id: string; name: string }>;
}

export function StartInspectionButton({ turnoverId, reinspectOf, label = "Start inspection", villas, templates }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [villaId, setVillaId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const needsVilla = !turnoverId && !reinspectOf;

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {needsVilla && (
        <select className={selectCls} value={villaId} onChange={(e) => setVillaId(e.target.value)} aria-label="Villa">
          <option value="">Select villa…</option>
          {villas?.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      )}
      {needsVilla && templates && templates.length > 1 && (
        <select className={selectCls} value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-label="Template">
          <option value="">Default template</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      <button
        type="button"
        className="btn btn-primary btn-sm"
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
      {err && <span className="text-[12px] text-danger" role="alert">{err}</span>}
    </span>
  );
}
