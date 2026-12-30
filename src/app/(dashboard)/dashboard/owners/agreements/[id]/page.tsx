import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { AgreementButton, CabinetAccessButton, DeleteDraftButton, EndAgreementButton, PaperButton, SendButton, TakeBackButton } from "@/components/owners/agreement-forms";
import { AgreementPaper } from "@/components/owners/agreement-paper";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { draftOf } from "@/features/owner-agreements/defaults";
import { STATE_WORDS, lastDay, missingForAgreement, type AgreementState } from "@/features/owner-agreements/pure";
import { getAgreement, ownersOnPath } from "@/features/owner-agreements/queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { showDate, showMoment } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Agreement" };
export const dynamic = "force-dynamic";

const TONE: Record<AgreementState, Tone> = { draft: "quiet", sent: "warn", upcoming: "ok", active: "ok", ended: "quiet" };

export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owners" />;
  const organizationId = await requireOrgId();
  const [found, ctx] = await Promise.all([getAgreement(organizationId, id), getCurrentUserContext()]);
  if (!found) notFound();
  const { row, state, terms, ownerName } = found;
  const [[owner], photos] = await Promise.all([ownersOnPath(organizationId, row.ownerId), getVillaHeroUrls(terms.villas.map((v) => v.id)).catch((): Record<string, string> => ({}))]);
  const today = baliDate();
  const canEdit = hasPermission(ctx, "owners.write");
  const missing = state === "draft" ? missingForAgreement(terms) : [];
  const noAc = state === "draft" ? terms.villas.filter((v) => v.ac.length === 0).map((v) => v.code) : [];
  const photo = photos[terms.villas[0]?.id];
  const last = lastDay(row);
  const history = [
    row.createdAt && ["Prepared", showMoment(row.createdAt)],
    row.sentAt && ["Sent to the owner", showMoment(row.sentAt)],
    row.confirmedAt && ["Confirmed", showMoment(row.confirmedAt)],
    row.terminatedOn && ["Last day", showDate(row.terminatedOn)],
  ].filter(Boolean) as string[][];

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/owners/agreements">Agreements</Link>
        <span>{row.number}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <span className="glass">
            <b>{terms.villas.map((v) => v.code).join(", ") || "No villa"}</b>
            {terms.villas[0]?.complex}
          </span>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{ownerName}</h1>
              <p>
                <StateDot tone={TONE[state]}>{STATE_WORDS[state]}</StateDot>
                <span>
                  From {showDate(row.startsOn)}
                  {last ? ` to ${showDate(last)}` : ""}
                </span>
              </p>
            </div>
            <div className="sum">
              <b>{terms.feePct}%</b>
              <span>our fee</span>
            </div>
          </div>
          {missing.length > 0 && (
            <p className="agr-missing">
              Before it can be sent, add {missing.join("; ")}.{" "}
              {(!terms.company.legalName || !terms.company.signatoryName) && <Link href="/dashboard/settings/company">Fill in our company</Link>}{" "}
              {terms.villas.some((v) => !v.areaSqm) && <Link href={`/dashboard/owners/agreements#${row.ownerId}`}>Fill in the villas</Link>}
            </p>
          )}
          {canEdit && (
            <div className="acts">
              {state === "draft" && (
                <>
                  <SendButton id={id} blocked={missing.length > 0} />
                  <AgreementButton id={id} owner={{ id: row.ownerId, name: ownerName }} homes={owner?.homes ?? []} initial={draftOf(row, terms.villas.map((v) => v.id))} fileName={terms.file?.name} label="Edit" className="btn btn-ghost" />
                </>
              )}
              {owner && owner.access !== "open" && state === "sent" && hasPermission(ctx, "owner_access.manage") && <CabinetAccessButton owner={owner} invited={owner.access === "invited"} className="btn btn-primary" />}
              {(state === "draft" || state === "sent") && missing.length === 0 && <PaperButton id={id} ownerName={terms.owner.name} today={today} />}
              {state === "draft" && <DeleteDraftButton id={id} />}
              {state === "sent" && <TakeBackButton id={id} />}
              {(state === "active" || state === "upcoming") && !row.terminatedOn && <EndAgreementButton id={id} today={today} />}
            </div>
          )}
        </div>
      </section>
      <div className="case-cols">
        <main>
          <AgreementPaper terms={terms} fileHref={row.documentId ? `/api/documents/${row.documentId}/download` : null} />
        </main>
        <aside className="case-side">
          <section>
            <h2>Confirmation</h2>
            {row.confirmedAt ? (
              <>
                <b>{row.confirmedName}</b>
                <p>
                  {row.confirmedVia === "paper" ? `Signed on paper on ${showDate(row.signedOn!)}, the scan is attached.` : `Confirmed in the owner cabinet on ${showMoment(row.confirmedAt)}${row.confirmedIp ? ` from ${row.confirmedIp}` : ""}.`}
                </p>
              </>
            ) : state === "sent" ? (
              <>
                <b>Waiting for the owner</b>
                <p>{owner?.access === "open" ? "They see it on the first page of their cabinet." : "They cannot open their cabinet yet. Give them access."}</p>
              </>
            ) : (
              <p>Send the agreement first. The owner then reads it and confirms it in their cabinet.</p>
            )}
          </section>
          <section>
            <h2>Owner</h2>
            <b>
              <Link href={`/dashboard/owners/${row.ownerId}`}>{ownerName}</Link>
            </b>
            <p>{owner?.access === "open" ? "Cabinet is open" : owner?.access === "invited" ? "Invited, not signed in yet" : "No access to the cabinet"}</p>
            <p>
              <Link href={`/dashboard/finance/owner-terms#${row.ownerId}`}>How they own and pay tax</Link>
            </p>
          </section>
          {noAc.length > 0 && (
            <section>
              <h2>Worth adding</h2>
              <p>Air conditioners in {noAc.join(", ")} are not counted. You can send the agreement without them.</p>
            </section>
          )}
          <section>
            <h2>History</h2>
            {history.map(([what, when]) => (
              <p key={what}>
                {what} {when}
              </p>
            ))}
            {row.terminationReason && <p>{row.terminationReason}</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
