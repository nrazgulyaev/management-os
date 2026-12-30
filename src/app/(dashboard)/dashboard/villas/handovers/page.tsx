import type { Metadata } from "next";
import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { AcceptHandoverForm } from "@/components/villa-handover/handover-row-actions";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { ownersSummary, type HandoverVillaSnapshot } from "@/features/villa-handover/handover-pure";
import { getOrgCode, listIncomingHandovers, listOrgProjects } from "@/features/villa-handover/queries";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata: Metadata = { title: "Villas from developers" };
export const dynamic = "force-dynamic";

const STATE: Record<string, { label: string; tone: Tone }> = {
  accepted: { label: "Taken", tone: "ok" },
  declined: { label: "Refused", tone: "danger" },
  cancelled: { label: "Taken back", tone: "quiet" },
};

const named = (v: HandoverVillaSnapshot) => v.name || v.unitCode;

export default async function IncomingHandoversPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const isAdmin = Boolean(ctx.isOrgAdmin || ctx.isSuperAdmin);
  const [rows, projects, code] = await Promise.all([listIncomingHandovers(orgId), isAdmin ? listOrgProjects(orgId) : Promise.resolve([]), getOrgCode(orgId)]);
  const pending = rows.filter((r) => r.status === "pending");
  const history = rows.filter((r) => r.status !== "pending");

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/villas", label: "Villas" }} title="Villas from developers" lead="A developer hands finished villas over to you here, together with the owners and their shares." />
      {pending.length === 0 ? (
        <WorkEmpty photo="project-aerial" title="Nothing to take over now">
          {code ? (
            <>
              Give the developer the code of your company: <b>{code}</b>. The villa then appears here, and you take it with one press.
            </>
          ) : (
            "When a developer hands a villa over, it appears here, and you take it with one press."
          )}
        </WorkEmpty>
      ) : (
        <ul className="handed">
          {pending.map((r) => (
            <li key={r.id}>
              <WorkCard title={named(r.payload.villa)} note={`From ${r.counterpartyName}, ${stayDay(baliDate(new Date(r.createdAt)))}`}>
                <dl className="case-facts">
                  <div>
                    <dt>Villa</dt>
                    <dd>{[r.payload.villa.name && r.payload.villa.unitCode, `${r.payload.villa.bedrooms} ${r.payload.villa.bedrooms === 1 ? "bedroom" : "bedrooms"}`, r.payload.villa.location].filter(Boolean).join(", ")}</dd>
                  </div>
                  <div>
                    <dt>Owners</dt>
                    <dd>{ownersSummary(r.payload.owners)}</dd>
                  </div>
                  {r.note && (
                    <div>
                      <dt>Note</dt>
                      <dd>{r.note}</dd>
                    </div>
                  )}
                </dl>
                {isAdmin ? <AcceptHandoverForm id={r.id} defaultProjectName={r.payload.villa.projectName} projects={projects} /> : <p className="case-none">The administrator of your company can take this villa.</p>}
              </WorkCard>
            </li>
          ))}
        </ul>
      )}
      {history.length > 0 && (
        <WorkCard title="Earlier" count={history.length}>
          <ul className="stays runs">
            {history.map((r) => {
              const state = STATE[r.status] ?? STATE.cancelled!;
              return (
                <li key={r.id}>
                  <div className="who">
                    {r.targetVillaId ? <Link href={`/dashboard/villas/${r.targetVillaId}`}>{named(r.payload.villa)}</Link> : <b>{named(r.payload.villa)}</b>}
                    <small>{`${r.payload.villa.projectName}, from ${r.counterpartyName}`}</small>
                  </div>
                  <div className="said">{ownersSummary(r.payload.owners)}</div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                  <span className="at">{r.decidedAt && stayDay(baliDate(new Date(r.decidedAt)))}</span>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
