"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { runPayrollAction } from "@/features/payroll/actions";
import type { ActionResult } from "@/features/projects/actions";

/**
 * "Run payroll for <month>" control. Posts one expense line per active staff
 * member through the finance pipeline. Idempotent server-side (one run per
 * org+month); the button surfaces the real result, not a fake success.
 */
export function RunPayroll({ defaultMonth }: { defaultMonth: string }) {
  const router = useRouter();
  const [month, setMonth] = useState(defaultMonth);
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    runPayrollAction,
    null,
  );

  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);

  return (
    <form action={formAction} className="pay-run">
      <input type="hidden" name="periodMonth" value={`${month}-01`} />
      <label>
        <span className="sr-only">Month to pay</span>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="input"
        />
      </label>
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Posting…" : "Post this month"}
      </button>
      {state && !state.ok && (
        <span role="alert" className="text-danger">{state.error}</span>
      )}
      {state && state.ok && (
        <span role="status" className="text-ok">Posted to expenses.</span>
      )}
    </form>
  );
}
