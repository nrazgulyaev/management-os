"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seedDefaultInspectionTemplateAction } from "@/features/operations/inspection-actions";

export function SeedDefaultTemplateButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => start(async () => {
        const r = await seedDefaultInspectionTemplateAction();
        if (!r.ok) setErr(r.error); else router.refresh();
      })}>{pending ? "Adding…" : "Add the default villa template"}</button>
      {err && <span className="text-[12px] text-danger">{err}</span>}
    </span>
  );
}
