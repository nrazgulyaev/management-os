"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, selectCls } from "@/components/admin/form-shell";
import { ActButton } from "@/components/finance/finance-form";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { Sheet, type SheetProps } from "@/components/utilities/sheet";
import { createStatementPeriodAction, setPeriodStatusAction } from "@/features/finance/actions";
import { monthEnd, monthName } from "@/features/finance/month-pure";

const HOME = "/dashboard/finance/periods";

interface MonthChoice {
  /** Months that are not in the list yet. */
  months: string[];
  first: string;
}

export function MonthForm({ months, first, onSuccess, onCancel }: SheetProps & MonthChoice) {
  const router = useRouter();
  const [month, setMonth] = React.useState(first);
  return (
    <Sheet
      action={createStatementPeriodAction}
      values={{ periodStart: `${month}-01`, periodEnd: monthEnd(month), label: monthName(month) }}
      save="Add the month"
      onCancel={onCancel}
      onDone={() => (onSuccess ? onSuccess() : router.push(HOME))}
    >
      <Field label="Month" required hint="Statements of owners are made for the whole month">
        <select value={month} onChange={(e) => setMonth(e.target.value)} className={selectCls}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
      </Field>
    </Sheet>
  );
}

export function MonthAddButton(props: MonthChoice) {
  return <ModalFirstAddButton label="Add a month" modalTitle="Add a month" formComponent={MonthForm} formProps={props} newRouteHref={`${HOME}/new`} size="sm" testId="period-add-trigger" />;
}

type Status = "open" | "closing" | "closed" | "locked";
const STEPS: Partial<Record<Status, { next: Status; label: string; main?: boolean; sure?: (month: string) => string }[]>> = {
  open: [{ next: "closed", label: "Close the month", main: true, sure: (m) => `Close ${m}? Income, costs, fees and taxes of that month can no longer be added or taken back. It cannot be opened again.` }],
  closing: [
    { next: "open", label: "Not yet, keep it open" },
    { next: "closed", label: "Close the month", main: true, sure: (m) => `Close ${m}? Income, costs, fees and taxes of that month can no longer be added or taken back. It cannot be opened again.` },
  ],
  closed: [{ next: "locked", label: "Lock for good", sure: (m) => `Lock ${m} for good? Do it once the accountant has finished with the month. This cannot be undone.` }],
};

export function MonthSteps({ id, month, status, left = null }: { id: string; month: string; status: Status; left?: string | null }) {
  return (
    <>
      {STEPS[status]?.map((s) => (
        <ActButton
          key={s.next}
          label={s.label}
          className={s.main && !left ? "btn btn-primary" : "btn btn-secondary"}
          sure={s.sure && `${s.next === "closed" && left ? `${left}. ` : ""}${s.sure(month)}`}
          act={async () => {
            const form = new FormData();
            form.set("id", id);
            form.set("next", s.next);
            const res = await setPeriodStatusAction(null, form);
            return res.ok ? { ok: true } : { ok: false, error: res.error ?? "That did not work. Try again." };
          }}
        />
      ))}
    </>
  );
}
