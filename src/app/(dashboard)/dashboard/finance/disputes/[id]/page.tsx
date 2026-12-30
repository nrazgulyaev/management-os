import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { DisputeReplyForm, NewStatementButton } from "@/components/finance/dispute-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getDisputeThread } from "@/features/finance/dispute-queries";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Dispute" };
export const dynamic = "force-dynamic";

export default async function DisputeThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [t, me] = await Promise.all([getDisputeThread(id), getCurrentUserContext()]);
  if (!t) notFound();
  const settled = t.ownerState === "superseded" || t.threadStatus !== "open";
  const from = (kind: string) => (kind === "owner" ? t.ownerName : kind === "mgmt_staff" ? "Our team" : kind === "concierge_agent" ? "Concierge" : "Automatic");

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/finance/disputes", label: "Owner disputes" }}
        title={t.ownerName}
        lead={`${t.periodLabel}${t.villaCode ? `, ${t.villaCode}` : ""}. ${t.reasonKind ? t.reasonLabel : "The owner gave no reason"}.`}
        actions={!settled && t.ownerState === "disputed" && hasPermission(me, "finance.issue_statement") && <NewStatementButton statementId={t.statementId} />}
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Talk" aside={settled && <StateDot tone="quiet">Settled</StateDot>}>
            {t.messages.length === 0 ? (
              <p className="case-none">No messages yet.</p>
            ) : (
              <ol className="talk">
                {t.messages.map((m) => (
                  <li key={m.id} data-them={m.actorKind !== "mgmt_staff" || undefined}>
                    <small>
                      <b>{from(m.actorKind)}</b> {stayMoment(m.sentAt)}
                    </small>
                    <p>{m.body}</p>
                  </li>
                ))}
              </ol>
            )}
            {settled ? <p className="case-none">This talk is closed. A new statement was made instead of the old one.</p> : <DisputeReplyForm threadId={t.threadId} />}
          </WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>The owner gets</h2>
            <b>{formatMoneyMinor(t.netPayoutMinor, t.currency)}</b>
            <p>{settled ? "This statement no longer counts." : "Not paid out until you settle it."}</p>
          </section>
          <section>
            <h2>Statement</h2>
            <p>{t.statementCode}</p>
            <div className="ways">
              <Link href={`/dashboard/finance/statements/${t.statementId}`}>Open the statement</Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
