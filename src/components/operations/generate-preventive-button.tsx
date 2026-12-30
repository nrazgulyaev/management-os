"use client";

import { useTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import { generateDuePreventiveTasksAction } from "@/features/operations/actions";

export function GeneratePreventiveButton() {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  const onClick = () => {
    setMessage(null);
    startTransition(async () => {
      const res = await generateDuePreventiveTasksAction();
      if (!res.ok) {
        setMessage(res.error);
      } else {
        const n = (res as { generated?: number }).generated ?? 0;
        setMessage(n > 0 ? `${n} ${n === 1 ? "task" : "tasks"} made` : "Nothing is due today");
      }
    });
  };

  return (
    <div className="act">
      <Button variant="secondary" disabled={pending} onClick={onClick}>
        {pending ? "One moment…" : "Make tasks due today"}
      </Button>
      {message && <em role="status">{message}</em>}
    </div>
  );
}
