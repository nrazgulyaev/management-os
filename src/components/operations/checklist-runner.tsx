"use client";

import { useTransition, useState } from "react";
import { ChecklistStatusPill } from "./task-status-pill";
import { Button } from "@/components/ui/button";
import {
  approveChecklistAction,
  completeChecklistAction,
  updateChecklistItemAction,
} from "@/features/operations/actions";
import type { TaskChecklistRow } from "@/features/operations/services";

type ItemStatus = "pending" | "done" | "failed" | "skipped" | "not_applicable";

const STATUS_LABEL: Record<ItemStatus, string> = {
  pending: "Pending",
  done: "Done",
  failed: "Problem",
  skipped: "Skipped",
  not_applicable: "Not here",
};

export function ChecklistRunner({
  checklist,
  canApprove = false,
  variant = "internal",
}: {
  checklist: TaskChecklistRow;
  canApprove?: boolean;
  variant?: "internal" | "field";
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Group items by section preserving original order.
  const sections: { name: string; items: TaskChecklistRow["items"] }[] = [];
  for (const item of checklist.items) {
    const last = sections[sections.length - 1];
    if (last && last.name === item.section) {
      last.items.push(item);
    } else {
      sections.push({ name: item.section, items: [item] });
    }
  }

  const isLocked = checklist.status === "approved";
  const isCompleted = checklist.status === "completed";

  const requiredOutstanding = checklist.items.filter(
    (i) => i.isRequired && i.status === "pending",
  ).length;

  const update = (itemId: string, status: ItemStatus) => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("itemId", itemId);
      fd.set("status", status);
      const res = await updateChecklistItemAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  const complete = () => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("checklistId", checklist.id);
      const res = await completeChecklistAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("checklistId", checklist.id);
      const res = await approveChecklistAction(null, fd);
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <div className="steps" data-field={variant === "field" || undefined}>
      <p className="sum">
        <ChecklistStatusPill status={checklist.status} />
        {`${checklist.items.filter((i) => i.status !== "pending").length} of ${checklist.items.length} answered`}
      </p>
      {sections.map((section, i) => (
        <section key={`${section.name}-${i}`}>
          <h3>{section.name}</h3>
          {section.items.map((item) => (
            <ItemRow key={item.id} item={item} disabled={isLocked || pending} onChange={update} />
          ))}
        </section>
      ))}
      {error && (
        <p className="said" role="alert" data-bad>
          {error}
        </p>
      )}
      {!isLocked && (
        <footer>
          {!isCompleted && (
            <Button onClick={complete} disabled={pending || requiredOutstanding > 0}>
              Send for a check
            </Button>
          )}
          {canApprove && isCompleted && (
            <Button onClick={approve} disabled={pending}>
              Everything is right
            </Button>
          )}
          {!isCompleted && requiredOutstanding > 0 && <span>{`${requiredOutstanding} ${requiredOutstanding === 1 ? "step" : "steps"} left`}</span>}
        </footer>
      )}
    </div>
  );
}

function ItemRow({
  item,
  disabled,
  onChange,
}: {
  item: TaskChecklistRow["items"][number];
  disabled: boolean;
  onChange: (id: string, status: ItemStatus) => void;
}) {
  const extra = [item.photoRequired && "photo needed", !item.isRequired && "if there is time", item.notes].filter(Boolean).join(", ");
  return (
    <div className="step" data-state={item.status}>
      <div>
        <b>{item.label}</b>
        {extra && <small>{extra}</small>}
      </div>
      <div className="picks" role="group" aria-label={item.label}>
        {(["done", "failed", "skipped", "not_applicable"] as const).map((s) => (
          <button key={s} type="button" onClick={() => onChange(item.id, s)} disabled={disabled || item.status === s} aria-pressed={item.status === s} data-pick={s}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
    </div>
  );
}
