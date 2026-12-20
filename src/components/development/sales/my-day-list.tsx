"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { CallDebrief } from "./call-debrief";
import { completeTask } from "@/features/crm-tasks/actions";
import { MY_DAY_KIND_LABEL, type MyDayItem } from "@/lib/development/sales/my-day-pure";

const TONE: Record<MyDayItem["kind"], "danger" | "warn" | "info" | "gold" | "ok" | "amber"> = {
  lead_waiting: "danger",
  replied: "ok",
  task: "warn",
  offer_viewed: "gold",
  deal_deadline: "amber",
  hold_expiring: "info",
};

export function MyDayList({ items }: { items: MyDayItem[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function done(taskId: string) {
    setError(null);
    start(async () => {
      const r = await completeTask({ id: taskId, done: true });
      if (!r.ok) setError(r.error ?? "Could not complete the task.");
      router.refresh();
    });
  }

  if (items.length === 0) {
    return <div className="card px-4 py-6 text-[13px] text-ink-2">Nothing needs you right now.</div>;
  }
  return (
    <div className="flex flex-col gap-2">
      {error && <div className="rounded-sm border border-danger/30 bg-danger-weak/40 px-3 py-2 text-xs text-ink">{error}</div>}
      {items.map((i) => (
        <div key={i.key} className="card px-4 py-3 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <HandoffBadge tone={i.late ? "danger" : TONE[i.kind]}>{MY_DAY_KIND_LABEL[i.kind]}</HandoffBadge>
                {i.unassigned && <HandoffBadge tone="soft">Unassigned</HandoffBadge>}
              </div>
              <div className="row-title mt-1.5">
                {i.href ? <Link href={i.href} className="hover:underline underline-offset-2">{i.title}</Link> : i.title}
              </div>
              <div className="text-[12px] text-ink-3 mt-0.5">{i.detail}</div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {i.taskId && (
                <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => done(i.taskId!)}>
                  <Check className="w-3.5 h-3.5" strokeWidth={1.75} /> Done
                </Button>
              )}
              {i.href && (
                <Link href={i.href} className="btn btn-secondary btn-sm">Open</Link>
              )}
            </div>
          </div>
          {i.leadRoleId && (
            <CallDebrief contactRoleId={i.leadRoleId} leadName={i.leadName ?? "this lead"} leadStatus={i.leadStatus} />
          )}
        </div>
      ))}
    </div>
  );
}
