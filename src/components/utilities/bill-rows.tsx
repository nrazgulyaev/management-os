import Link from "next/link";
import { StateDot } from "@/components/dashboard/work-page";
import { billSaid, isOpenBill, kindName, type Bearer } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { CancelBillButton, PayBillButton } from "./bill-forms";

export interface BillRow {
  id: string;
  utilityAccountId: string;
  utilityType: string | null;
  place: string;
  bearer: Bearer;
  dueDate: string;
  amountMinor: number | null;
  currency: string;
  status: string;
  paidAt: string | null;
  notes: string | null;
  inExpenses: boolean;
}

/** Bills of power, water and the rest. `own` leaves out the account, on its own page. */
export function BillRows({ bills, today, canPay, canWrite, own = false }: { bills: BillRow[]; today: string; canPay: boolean; canWrite: boolean; own?: boolean }) {
  return (
    <ul className="stays ut-bills" data-own={own || undefined} data-closed={bills.some(isOpenBill) ? undefined : true}>
      {bills.map((b) => {
        const state = billSaid(b, today);
        const open = isOpenBill(b);
        const day = b.status === "paid" && b.paidAt ? `Paid ${stayDay(baliDate(new Date(b.paidAt)))}` : `Pay by ${stayDay(b.dueDate)}`;
        const into = b.status !== "paid" ? "" : b.inExpenses ? "In expenses" : "Not in expenses";
        const name = kindName(b.utilityType);
        return (
          <li key={b.id} data-past={!open || undefined}>
            <div className="who">
              {own ? <b>{day}</b> : <Link href={`/dashboard/utilities/accounts/${b.utilityAccountId}`}>{name}</Link>}
              <small>{[own ? into : b.place, b.notes].filter(Boolean).join(", ")}</small>
            </div>
            {!own && (
              <div className="when">
                <b>{day}</b>
                {into && <small>{into}</small>}
              </div>
            )}
            <span className="sum">{b.amountMinor === null ? "No sum yet" : formatMoneyMinor(b.amountMinor, b.currency)}</span>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            {open && (canPay || canWrite) && (
              <div className="row-acts">
                {canPay && <PayBillButton id={b.id} amountMinor={b.amountMinor} currency={b.currency} today={today} bearer={b.bearer} />}
                {canWrite && <CancelBillButton id={b.id} />}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
