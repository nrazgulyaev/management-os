"use client";

import { ActButton } from "@/components/finance/finance-form";
import { reviewCheckinCheckoutRequestAction } from "@/features/front-office/actions";
import { canTransitionRequestStatus } from "@/features/front-office/transitions";

const STEPS = [
  { to: "approved", label: "Agree", className: "btn btn-primary btn-sm" },
  { to: "completed", label: "Done", className: "btn btn-primary btn-sm" },
  { to: "rejected", label: "Say no", className: "btn btn-ghost btn-sm" },
  { to: "cancelled", label: "Withdraw", className: "btn btn-ghost btn-sm", sure: "Withdraw this request? Use it when the guest changed their mind." },
] as const;

export function CheckinCheckoutRequestRowActions({ id, status }: { id: string; status: string }) {
  // "Done" only after somebody agreed: one main button at a time.
  const steps = STEPS.filter((s) => canTransitionRequestStatus(status, s.to) && !(s.to === "completed" && canTransitionRequestStatus(status, "approved")));
  return steps.map((s) => (
    <ActButton
      key={s.to}
      label={s.label}
      className={s.className}
      sure={"sure" in s ? s.sure : undefined}
      act={async () => {
        const fd = new FormData();
        fd.set("id", id);
        fd.set("decision", s.to);
        const res = await reviewCheckinCheckoutRequestAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  ));
}
