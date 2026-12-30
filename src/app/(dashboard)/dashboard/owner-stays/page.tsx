import Link from "next/link";
import { DateTile, FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ApproveButton, DeclineButton } from "@/components/owner-stays/stay-buttons";
import { WAITING, nightsSplit, nightsWord, peopleWord, stateOf } from "@/components/owner-stays/words";
import { listOwnerStayRequests, type OwnerStayRequestRow } from "@/features/owner-stays/services";
import { showTotals } from "@/features/finance/totals";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";
import { HOME, StaysHead, loadVillas } from "./_parts";

export const metadata = { title: "Owner stays" };
export const dynamic = "force-dynamic";

const open = (r: OwnerStayRequestRow) => `${HOME}/requests/${r.id}`;
const dates = (r: OwnerStayRequestRow) => `${stayDay(r.requestedStart)} to ${stayDay(r.requestedEnd)}`;
const nights = (r: OwnerStayRequestRow) => nightsBetween(r.requestedStart, r.requestedEnd);
const SHOWN = 12;

export default async function OwnerStaysPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const [{ all }, rows, { photos, nameOf, canApprove }] = await Promise.all([searchParams, listOwnerStayRequests({ limit: 500 }), loadVillas()]);
  const today = baliDate();
  const year = Number(today.slice(0, 4));
  const waiting = rows.filter((r) => WAITING.includes(r.status)).sort((a, b) => a.requestedStart.localeCompare(b.requestedStart));
  const agreed = rows.filter((r) => r.status === "approved").sort((a, b) => a.requestedStart.localeCompare(b.requestedStart));
  const past = rows.filter((r) => !WAITING.includes(r.status) && r.status !== "approved").sort((a, b) => b.requestedStart.localeCompare(a.requestedStart));
  const kept = rows.filter((r) => r.allowanceYear === year && !["rejected", "cancelled"].includes(r.status));
  const toCharge = [...agreed, ...past].filter((r) => ["approved", "completed"].includes(r.status) && !["bridged", "skipped_no_charge", "not_applicable", "reversed"].includes(r.financeBridgeStatus) && r.estimatedTotalOwnerChargeMinor > 0);
  const shownPast = all ? past : past.slice(0, SHOWN);

  const Row = ({ r }: { r: OwnerStayRequestRow }) => {
    const state = stateOf(r, today);
    return (
      <li>
        <VillaThumb url={photos[r.villaId]} code={r.villaCode} />
        <div className="who">
          <Link href={open(r)}>{nameOf(r.villaId, r.villaCode)}</Link>
          <small>{r.ownerName ?? "Owner"}</small>
        </div>
        <div className="when">
          <b>{dates(r)}</b>
          <small>
            {nightsWord(nights(r))}, {nightsSplit(r.allowanceNightsApplied, r.billableNights).toLowerCase()}
          </small>
        </div>
        <span className="sum">{r.estimatedTotalOwnerChargeMinor > 0 && !["rejected", "cancelled"].includes(r.status) ? formatMoneyMinor(r.estimatedTotalOwnerChargeMinor, r.currency) : ""}</span>
        <StateDot tone={state.tone}>{state.words}</StateDot>
      </li>
    );
  };

  return (
    <div className="work">
      <StaysHead on="" title="Owner stays" lead="Owners ask for nights in their own villa. You answer, the calendar closes, and the rules set the price." />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No owner has asked yet" actions={<Link href={`${HOME}/policies`} className="btn btn-primary">Set the rules</Link>}>
          Owners ask in their cabinet, on the calendar page. Set how many free nights they have before the first one does.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Wait for your answer", value: waiting.length, sub: waiting.length === 0 ? "Every request is answered" : `The nearest is from ${stayDay(waiting[0]!.requestedStart)}` }}
            rest={[
              { label: "Agreed and coming", value: agreed.filter((r) => r.requestedStart > today).length, sub: agreed.some((r) => r.requestedStart <= today && today < r.requestedEnd) ? "One is staying now" : "Nobody is staying now" },
              { label: `Free nights in ${year}`, value: kept.reduce((s, r) => s + r.allowanceNightsApplied, 0), sub: "taken or asked for" },
              { label: "Not in finance yet", value: showTotals(toCharge.map((r) => ({ currency: r.currency, amountMinor: BigInt(r.estimatedTotalOwnerChargeMinor) }))), sub: `${toCharge.length} ${toCharge.length === 1 ? "stay" : "stays"}` },
            ]}
          />
          {waiting.length > 0 && (
            <WorkCard title="Answer the owners" count={waiting.length}>
              <ul className="near asks">
                {waiting.map((r) => {
                  const blocked = r.status === "requires_relocation";
                  const name = nameOf(r.villaId, r.villaCode);
                  return (
                    <li key={r.id}>
                      <div className="pic" style={photos[r.villaId] ? { backgroundImage: `url(${JSON.stringify(photos[r.villaId])})` } : undefined}>
                        <DateTile iso={r.requestedStart} />
                      </div>
                      <div className="txt">
                        <h3>
                          <Link href={open(r)}>{name}</Link>
                        </h3>
                        <p className="far">{[r.ownerName, `until ${stayDay(r.requestedEnd)}`, nightsWord(nights(r)), peopleWord(r.guestsCount)].filter(Boolean).join(", ")}</p>
                        {r.purpose && <p>“{r.purpose}”</p>}
                        <p className="pays">
                          <b>{r.estimatedTotalOwnerChargeMinor > 0 ? formatMoneyMinor(r.estimatedTotalOwnerChargeMinor, r.currency) : "Nothing to pay"}</b>
                          <span>{nightsSplit(r.allowanceNightsApplied, r.billableNights)}</span>
                        </p>
                        {blocked && <StateDot tone="danger">A guest is booked on some of these nights</StateDot>}
                        <footer>
                          {canApprove && !blocked && <ApproveButton id={r.id} who={`${r.ownerName ?? "the owner"} in ${name}`} />}
                          <Link href={open(r)} className={blocked ? "btn btn-primary" : "btn"}>
                            {blocked ? "Move the guest" : "Open"}
                          </Link>
                          {canApprove && <DeclineButton id={r.id} className="btn btn-ghost" />}
                        </footer>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
          {agreed.length > 0 && (
            <WorkCard title="Agreed" count={agreed.length} note="The nights are closed for guests">
              <ul className="stays own-asks">
                {agreed.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </ul>
            </WorkCard>
          )}
          {past.length > 0 && (
            <WorkCard title="Earlier" count={past.length}>
              <ul className="stays own-asks">
                {shownPast.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </ul>
              {past.length > shownPast.length && (
                <p className="case-none">
                  <Link href="?all=1" scroll={false}>
                    Show all {past.length}
                  </Link>
                </p>
              )}
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
