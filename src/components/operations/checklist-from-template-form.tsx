"use client";

import { useTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { createChecklistFromTemplateAction } from "@/features/operations/actions";

interface Option {
  id: string;
  label: string;
}

export function ChecklistFromTemplateForm({
  taskId,
  templates,
}: {
  taskId: string;
  templates: Option[];
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");

  if (templates.length === 0) {
    return (
      <p className="case-none">
        There are no checklists yet. <Link href="/dashboard/operations/checklists">Write the first one</Link>
      </p>
    );
  }

  const onClick = () => {
    if (!templateId) return;
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("taskId", taskId);
      fd.set("templateId", templateId);
      const res = await createChecklistFromTemplateAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <div className="start-check">
        <select
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          aria-label="Checklist"
        >
          <option value="">Choose a checklist</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <Button disabled={!templateId || pending} onClick={onClick}>
          Add to the task
        </Button>
      {error && <em role="alert">{error}</em>}
    </div>
  );
}
