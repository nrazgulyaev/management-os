import Link from "next/link";
import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AllToFinanceButton, TakeBackButton, ToFinanceButton } from "@/components/owner-stays/stay-buttons";
import { financeState } from "@/components/owner-stays/words";
import { listFinanceLinks } from "@/features/owner-stays/finance-bridge";
import { listOwnerStayRequests, type OwnerStayRequestRow } from "@/features/owner-stays/services";
import { showTotals } from "@/features/finance/totals";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";
import { HOME, StaysHead, loadVillas } from "../_parts";

export const metadata = { title: "Charges for owner stays" };
export const dynamic = "force-dynamic";

const LEFT = ["pending", "failed", "skipped_locked_period"];
const WHY: Record<string, string> = {
  skipped_locked_period: "The month of this stay is closed. Open it again or add the sum by hand.",
  failed: "Finance did not take it. Try once more.",
};

export default async function OwnerStayChargesPage() {
  const [stays, links, { photos, nameOf, canApprove }] = await Promise.all([listOwnerStayRequests({ status: ["approved", "completed"], limit: 500 }), listFinanceLinks({ limit: 500 }), loadVillas()]);
  const charge = new Map(links.map((l) => [l.ownerStayRequestId, l]));
  const sorted = [...stays].sort((a, b) => b.requestedEnd.localeCompare(a.requestedEnd));
  const left = sorted.filter((r) => LEFT.includes(r.financeBridgeStatus) && r.estimatedTotalOwnerChargeMinor > 0);
  const done = sorted.filter((r) => r.financeBridgeStatus === "bridged");
  const rest = sorted.filter((r) => !left.includes(r) && !done.includes(r));
  const sumOf = (r: OwnerStayRequestRow) => charge.get(r.id)?.amountMinor || r.estimatedTotalOwnerChargeMinor;
  const total = (rows: OwnerStayRequestRow[]) => showTotals(rows.map((r) => ({ currency: r.currency, amountMinor: BigInt(sumOf(r)) })));

  const Rows = ({ rows, act }: { rows: OwnerStayRequestRow[]; act?: (r: OwnerStayRequestRow) => React.ReactNode }) => (
    <ul className="stays own-asks">
      {rows.map((r) => {
        const state = financeState(r);
        return (
          <li key={r.id}>
            <VillaThumb url={photos[r.villaId]} code={r.villaCode} />
            <div className="who">
              <Link href={`${HOME}/requests/${r.id}`}>{r.ownerName ?? "Owner"}</Link>
              <small>{nameOf(r.villaId, r.villaCode)}</small>
            </div>
            <div className="when">
              <b>
                {stayDay(r.requestedStart)} to {stayDay(r.requestedEnd)}
              </b>
              {WHY[r.financeBridgeStatus] && <small>{WHY[r.financeBridgeStatus]}</small>}
            </div>
            <span className="sum">{sumOf(r) > 0 ? formatMoneyMinor(sumOf(r), r.currency) : ""}</span>
            <StateDot tone={state.tone}>{state.words}</StateDot>
            {act && canApprove && <span className="acts">{act(r)}</span>}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="work">
      <StaysHead on="/finance-bridge" title="Charges for owner stays" lead="What owners pay for their own nights goes into finance and then into their statement. Nothing is added twice." actions={canApprove && left.length > 0 && <AllToFinanceButton />} />
      {stays.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No charges yet">
          Once you approve an owner&apos;s stay, its cost waits here to be added to finance.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Not in finance yet", value: left.length ? total(left) : "Nothing", sub: left.length ? `${left.length} ${left.length === 1 ? "stay" : "stays"}` : "Every charge is added" }}
            rest={[
              { label: "In finance", value: done.length ? total(done) : "0", sub: `${done.length} ${done.length === 1 ? "stay" : "stays"}` },
              { label: "Closed month", value: left.filter((r) => r.financeBridgeStatus === "skipped_locked_period").length, sub: "need your decision" },
            ]}
          />
          {left.length > 0 && (
            <WorkCard title="To add" count={left.length}>
              <Rows rows={left} act={(r) => <ToFinanceButton id={r.id} className="btn btn-ghost btn-sm" />} />
            </WorkCard>
          )}
          {done.length > 0 && (
            <WorkCard title="In finance" count={done.length}>
              <Rows rows={done} act={(r) => <TakeBackButton id={r.id} />} />
            </WorkCard>
          )}
          {rest.length > 0 && (
            <WorkCard title="Nothing to add" count={rest.length}>
              <Rows rows={rest} />
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
