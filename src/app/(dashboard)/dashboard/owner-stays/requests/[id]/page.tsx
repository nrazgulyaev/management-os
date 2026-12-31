import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, VillaThumb, WorkCard } from "@/components/dashboard/work-page";
import { ApproveButton, CancelButton, DeclineButton, FindVillaButton, FinishButton, MoveGuestButton, NotThisVillaButton, TakeBackButton, ToFinanceButton } from "@/components/owner-stays/stay-buttons";
import { WAITING, financeState, nightsWord, peopleWord, stateOf } from "@/components/owner-stays/words";
import { listGuestsInTheWay, listRelocationCandidates } from "@/features/owner-stays/relocation";
import { getApplicableOwnerStayPolicy, getOwnerStayRequestByIdForOrg } from "@/features/owner-stays/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, nightsBetween, stayDay, stayMoment } from "@/lib/stay-dates";
import { HOME, loadVillas } from "../../_parts";

export const metadata = { title: "Owner stay" };
export const dynamic = "force-dynamic";

export default async function OwnerStayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const r = await getOwnerStayRequestByIdForOrg(id);
  if (!r) notFound();
  const waits = WAITING.includes(r.status);
  const [candidates, inTheWay, policy, { photos, nameOf, canApprove, canMove }] = await Promise.all([
    listRelocationCandidates(id),
    waits ? listGuestsInTheWay(id) : [],
    getApplicableOwnerStayPolicy(r.villaId, r.projectId),
    loadVillas(),
  ]);
  const today = baliDate();
  // The saved word may be old: the guest can be moved or cancelled since.
  const state = waits ? (inTheWay.length > 0 ? stateOf({ ...r, status: "requires_relocation" }, today) : stateOf({ ...r, status: "requested" }, today)) : stateOf(r, today);
  const name = nameOf(r.villaId, r.villaCode);
  const nights = nightsBetween(r.requestedStart, r.requestedEnd);
  const money = (minor: number) => formatMoneyMinor(minor, r.currency);
  const photo = photos[r.villaId];
  const inFinance = financeState(r);
  const agreed = r.status === "approved" || r.status === "completed";
  const closed = r.status === "rejected" || r.status === "cancelled";
  const toFinance = agreed && r.estimatedTotalOwnerChargeMinor > 0 && !["bridged", "skipped_no_charge", "not_applicable"].includes(r.financeBridgeStatus);
  const canFinish = r.status === "approved" && r.requestedStart <= today;
  const free = nights - r.billableNights;
  const steps = [
    { what: "The owner asked", at: r.createdAt },
    ...(r.approvedAt ? [{ what: "Approved", at: r.approvedAt }] : []),
    ...(r.rejectedAt ? [{ what: "Declined", at: r.rejectedAt }] : []),
    ...(r.completedAt ? [{ what: "Finished", at: r.completedAt }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const moved = candidates.filter((c) => c.candidateStatus === "applied");

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/owners">Owners</Link>
        <Link href={HOME}>Owner stays</Link>
        <span>{name}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <div className="glass">
            <b>{r.villaCode}</b>
            <span>{r.projectName}</span>
          </div>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>
                {r.ownerName ?? "The owner"} in {name}
              </h1>
              <p>
                <StateDot tone={state.tone}>{state.words}</StateDot>
                {agreed && <StateDot tone={inFinance.tone}>{inFinance.words}</StateDot>}
              </p>
            </div>
            {!closed && <div className="sum">
              <b>{r.estimatedTotalOwnerChargeMinor > 0 ? money(r.estimatedTotalOwnerChargeMinor) : "Free"}</b>
              <span>{r.estimatedTotalOwnerChargeMinor > 0 ? "the owner pays" : "nothing to pay"}</span>
            </div>}
          </div>
          <dl className="case-facts">
            <div>
              <dt>Dates</dt>
              <dd>
                {stayDay(r.requestedStart)} to {stayDay(r.requestedEnd)}
              </dd>
            </div>
            <div>
              <dt>Nights</dt>
              <dd>{nights}</dd>
            </div>
            <div>
              <dt>Who comes</dt>
              <dd>{peopleWord(r.guestsCount) ?? "Not said"}</dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd>
                <Link href={`/dashboard/owners/${r.ownerId}`}>{r.ownerName ?? "Open"}</Link>
              </dd>
            </div>
          </dl>
          {canApprove && (waits || canFinish || toFinance || r.financeBridgeStatus === "bridged") && (
            <div className="acts">
              {waits && inTheWay.length === 0 && <ApproveButton id={r.id} who={`${r.ownerName ?? "the owner"} in ${name}`} />}
              {waits && <DeclineButton id={r.id} />}
              {waits && <CancelButton id={r.id} />}
              {canFinish && <FinishButton id={r.id} />}
              {toFinance && <ToFinanceButton id={r.id} />}
              {r.financeBridgeStatus === "bridged" && <TakeBackButton id={r.id} />}
            </div>
          )}
        </div>
      </section>

      {(inTheWay.length > 0 || moved.length > 0) && (
        <WorkCard
          title={inTheWay.length > 0 ? "First move the guest" : "The guest is moved"}
          note={inTheWay.length > 0 ? "Then you can approve the stay" : undefined}
          aside={inTheWay.length > 0 && canMove && <FindVillaButton id={r.id} again={candidates.some((c) => c.candidateStatus === "candidate")} />}
        >
          {inTheWay.map((g) => {
            const options = candidates.filter((c) => c.bookingId === g.id && ["candidate", "approved"].includes(c.candidateStatus));
            return (
              <div key={g.id} className="moving">
                <p>
                  <Link href={`/dashboard/bookings/${g.id}`}>{g.guestName ?? g.code ?? "Guest"}</Link> stays {stayDay(g.checkIn)} to {stayDay(g.checkOut)}.
                </p>
                {options.length === 0 ? (
                  <p className="case-none">
                    We look among <Link href={`${HOME}/equivalence-groups`}>similar villas</Link> that are free on all of these nights.
                  </p>
                ) : (
                  <ul className="stays swaps">
                    {options.map((c) => (
                      <li key={c.id}>
                        <VillaThumb url={photos[c.toVillaId]} code={c.toVillaCode} />
                        <div className="who">
                          <b>{nameOf(c.toVillaId, c.toVillaCode)}</b>
                          <small>{c.reason === "upgrade" ? "A better villa" : "The same level"}</small>
                        </div>
                        {canMove && (
                          <span className="acts">
                            <MoveGuestButton id={c.id} chosen={c.candidateStatus === "approved"} to={nameOf(c.toVillaId, c.toVillaCode)} guest={g.guestName ?? "the guest"} />
                            <NotThisVillaButton id={c.id} />
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          {moved.length > 0 && (
            <ul className="money-lines">
              {moved.map((c) => (
                <li key={c.id}>
                  <b>
                    <Link href={`/dashboard/bookings/${c.bookingId}`}>{c.bookingCode ?? "Booking"}</Link> moved from {nameOf(c.fromVillaId, c.fromVillaCode)} to {nameOf(c.toVillaId, c.toVillaCode)}
                  </b>
                  <span>{c.appliedAt && stayMoment(c.appliedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
      )}

      <div className="work-pair">
        <WorkCard title={closed ? "What it would cost" : "What the owner pays"}>
          <ul className="money-lines">
            {free > 0 && (
              <li data-muted>
                <b>{nightsWord(free)} for free</b>
                <span>{money(0)}</span>
              </li>
            )}
            {r.billableNights > 0 && (
              <li>
                <b>
                  {nightsWord(r.billableNights)} over the free ones
                  {r.estimatedGrossRevenueMinor > 0 && <small>A guest would pay {money(r.estimatedGrossRevenueMinor)}</small>}
                </b>
                <span>{money(r.estimatedManagementCompensationMinor)}</span>
              </li>
            )}
            <li>
              <b>
                Cleaning and utilities
                {policy?.operationalCostModel === "actual_costs" && <small>Charged by the real cost after the stay</small>}
                {policy?.operationalCostModel === "none" && <small>In the Service Charge of the month, which is paid as usual</small>}
              </b>
              <span>{policy?.operationalCostModel === "actual_costs" && r.estimatedOperationalCostMinor === 0 ? "Later" : money(r.estimatedOperationalCostMinor)}</span>
            </li>
            <li>
              <b>Total</b>
              <span>
                <strong>{money(r.estimatedTotalOwnerChargeMinor)}</strong>
              </span>
            </li>
          </ul>
        </WorkCard>
        <WorkCard title="What happened">
          {r.purpose && (
            <blockquote className="wish">{r.purpose}</blockquote>
          )}
          <ul className="money-lines">
            {steps.map((s) => (
              <li key={s.what}>
                <b>
                  {s.what}
                  {s.what === "Declined" && r.adminNotes && <small>{r.adminNotes}</small>}
                </b>
                <span>{stayMoment(s.at)}</span>
              </li>
            ))}
          </ul>
        </WorkCard>
      </div>
    </div>
  );
}
