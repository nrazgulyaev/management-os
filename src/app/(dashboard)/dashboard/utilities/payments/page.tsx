import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { BillRows } from "@/components/utilities/bill-rows";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { sumsSaid } from "@/features/guest-services/service-words";
import { sums } from "@/features/utilities/overview";
import { listUtilityPaymentReminders } from "@/features/utilities/services";
import { billSaid, isOpenBill } from "@/features/utilities/words";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Utility bills" };
export const dynamic = "force-dynamic";

export default async function UtilityBills() {
  const [open, all, villas, me] = await Promise.all([
    listUtilityPaymentReminders({ status: ["open", "overdue"], limit: 500 }),
    listUtilityPaymentReminders({ status: ["paid", "cancelled"], newest: true, limit: 100 }),
    listVillas(),
    getCurrentUserContext(),
  ]);
  const names = new Map(villas.map((v) => [v.id, v.name || v.unitCode]));
  const row = (b: (typeof open)[number]) => ({
    ...b,
    place: (b.villaId && names.get(b.villaId)) || b.villaCode || b.projectName || "Shared",
    shared: !b.villaId,
    inExpenses: Boolean(b.linkedExpenseLineId),
  });
  const today = baliDate();
  const toPay = open.filter(isOpenBill).map(row);
  const closed = all.map(row);
  const late = toPay.filter((b) => billSaid(b, today).label === "Late");
  const paidNow = closed.filter((b) => b.status === "paid" && b.paidAt && baliDate(new Date(b.paidAt)).slice(0, 7) === today.slice(0, 7));
  const acts = { today, canPay: hasPermission(me, "utilities.pay"), canWrite: hasPermission(me, "utilities.write") };

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/utilities", label: "Utilities" }} title="Bills" lead="Power, water, gas and internet. When a bill is paid it goes into expenses by itself." />
      {toPay.length + closed.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No bills yet" actions={<Link href="/dashboard/utilities/accounts" className="btn btn-primary">Open accounts</Link>}>
          Open an account and add its bill. It stays here until somebody pays it.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To pay", value: toPay.length === 0 ? "Nothing" : sumsSaid(sums(toPay)), sub: toPay.length === 1 ? "1 bill" : `${toPay.length} bills` }}
            rest={[
              { label: "Late", value: late.length, sub: late.length === 0 ? "Nothing is late" : sumsSaid(sums(late)), tone: late.length > 0 ? "danger" : undefined },
              { label: "Paid this month", value: paidNow.length === 0 ? "Nothing yet" : sumsSaid(sums(paidNow)), sub: paidNow.length === 1 ? "1 bill" : `${paidNow.length} bills` },
            ]}
          />
          <WorkCard title="To pay" count={toPay.length}>
            {toPay.length === 0 ? <p className="case-none">Everything is paid.</p> : <BillRows bills={toPay} {...acts} />}
          </WorkCard>
          {closed.length > 0 && (
            <WorkCard title="Paid and cancelled" count={closed.length}>
              <BillRows bills={closed.slice(0, 12)} {...acts} />
              {closed.length > 12 && (
                <details className="ut-older">
                  <summary>Show earlier bills</summary>
                  <BillRows bills={closed.slice(12)} {...acts} />
                </details>
              )}
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
