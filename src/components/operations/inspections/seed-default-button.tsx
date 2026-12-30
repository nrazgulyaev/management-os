"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seedDefaultInspectionTemplateAction } from "@/features/operations/inspection-actions";

export function SeedDefaultTemplateButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="act">
      <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
        const r = await seedDefaultInspectionTemplateAction();
        if (!r.ok) setErr(r.error); else router.refresh();
      })}>{pending ? "Adding…" : "Take the ready list"}</button>
      {err && <em role="alert" data-bad>{err}</em>}
    </span>
  );
}
