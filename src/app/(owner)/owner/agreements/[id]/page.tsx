import { notFound, redirect } from "next/navigation";
import { AgreementPaper } from "@/components/owners/agreement-paper";
import { ConfirmAgreement } from "@/components/owner-portal/confirm-agreement";
import { lastDay } from "@/features/owner-agreements/pure";
import { agreementsForOwner } from "@/features/owner-agreements/queries";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { showDate, showMoment } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Agreement" };
export const dynamic = "force-dynamic";

export default async function OwnerAgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const [found] = await agreementsForOwner(owner.ownerId, id);
  if (!found) notFound();
  const { row, state, terms } = found;
  const last = lastDay(row);
  return (
    <div className="work agr-read">
      <header className="page-header">
        <div className="left">
          <h1>{state === "sent" ? "Please read and confirm" : "Your agreement"}</h1>
          <p>
            {state === "sent" && "Your agreement with us starts to work once you confirm it at the end of this page."}
            {state === "upcoming" && `Confirmed. It starts on ${showDate(row.startsOn)}.`}
            {state === "active" && `Confirmed and in force since ${showDate(row.startsOn)}.`}
            {state === "ended" && `This agreement ended${last ? ` on ${showDate(last)}` : ""}.`}
          </p>
        </div>
      </header>
      <AgreementPaper terms={terms} fileHref={row.documentId ? `/api/owner/documents/${row.documentId}/download` : null} />
      {state === "sent" && row.termsHash ? (
        <ConfirmAgreement id={row.id} termsHash={row.termsHash} ownerName={terms.owner.name} hasFile={Boolean(terms.file)} readOnly={owner.isImpersonating} />
      ) : row.confirmedAt ? (
        <section className="agr-yes">
          <h2>Confirmed by {row.confirmedName}</h2>
          <p>{row.confirmedVia === "paper" ? `Signed on paper on ${showDate(row.signedOn ?? row.confirmedAt)}.` : `In this cabinet, ${showMoment(row.confirmedAt)} Bali time.`}</p>
        </section>
      ) : null}
    </div>
  );
}
