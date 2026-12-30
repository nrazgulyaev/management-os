import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { byVillaAndMonth, conditionOf, monthWord, scoreOf } from "@/components/owner-intelligence/condition";
import { CheckVillaButton } from "@/components/owner-intelligence/insight-buttons";
import { ValueLine } from "@/components/portal/portal-blocks";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { HEALTH_WEIGHTS } from "@/features/owner-intelligence/health-pure";
import { computeVillaHealth, listOwnerVillaHealthSnapshots } from "@/features/owner-intelligence/health-services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "How the villa is doing" };
export const dynamic = "force-dynamic";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export default async function VillaScorePage({ params }: { params: Promise<{ villaId: string }> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const { villaId } = await params;
  notFoundUnlessUuid(villaId);
  const organizationId = await requireOrgId();
  const periodEnd = baliDate();
  const periodStart = `${periodEnd.slice(0, 7)}-01`;
  const [snapshots, now, villas, photos] = await Promise.all([
    listOwnerVillaHealthSnapshots({ villaId, organizationId }),
    computeVillaHealth(villaId, periodStart, periodEnd, organizationId),
    listVillas(),
    getVillaHeroUrls([villaId]).catch((): Record<string, string> => ({})),
  ]);
  if (!now) notFound();
  const villa = villas.find((v) => v.id === villaId);
  const { inputs: is, outcome } = now;
  const score = Math.round(outcome.score);
  const state = conditionOf(outcome.status);
  const months = [...(byVillaAndMonth(snapshots).get(villaId) ?? new Map())].sort(([a], [b]) => a.localeCompare(b)).slice(-8);
  const saved = snapshots.find((s) => String(s.periodStart).startsWith(periodEnd.slice(0, 7)));
  const photo = photos[villaId];
  const lost = Math.min(20, Math.max(0, is.negativeReviewCount) * 4);

  const parts = [
    { key: "occupancy", label: "Nights booked", said: is.availableNights > 0 ? `${is.bookedNights} of ${is.availableNights} nights so far` : "The month has just begun" },
    {
      key: "reviews",
      label: "Guest reviews",
      said: is.averageReviewRating === null ? "No reviews this month, so half of the points" : `${is.averageReviewRating.toFixed(1)} on average${is.negativeReviewCount > 0 ? `, ${many(is.negativeReviewCount, "unhappy guest")}` : ""}`,
    },
    { key: "maintenance", label: "Repairs", said: is.maintenanceTicketsOpen > 0 ? `${many(is.maintenanceTicketsOpen, "repair")} open` : is.maintenanceTicketsCompleted > 0 ? `${many(is.maintenanceTicketsCompleted, "repair")} finished, none open` : "Nothing is broken" },
    { key: "preventive", label: "Planned care", said: is.preventiveTasksDue > 0 ? `${many(is.preventiveTasksDue, "job")} due this month` : "Nothing is waiting" },
    { key: "utilities", label: "Warnings", said: is.utilityRiskCount > 0 ? `${many(is.utilityRiskCount, "open warning")} about bills or equipment` : "No open warnings" },
  ] as const;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/owner-intelligence">Owner insights</Link>
        <Link href="/dashboard/owner-intelligence/health">Villas by month</Link>
        <span>{villa?.unitCode ?? now.villaName}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <div className="glass">
            <b>{villa?.unitCode ?? now.villaName}</b>
            <span>{villa?.projectName}</span>
          </div>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{now.villaName ?? "Villa"}</h1>
              <p>
                <StateDot tone={state.tone}>{state.words}</StateDot>
                <span>
                  {stayDay(periodStart)} to {stayDay(periodEnd)}
                </span>
              </p>
            </div>
            <div className="sum">
              <b>{score} of 100</b>
              <span data-due={state.tone === "danger" || undefined}>{saved ? `The owner sees ${scoreOf(saved) ?? "no score"}` : "The owner has no score for this month"}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>Guests</dt>
              <dd>{many(is.bookedNights, "night")}</dd>
            </div>
            <div>
              <dt>The owner stayed</dt>
              <dd>{many(is.ownerStayNights, "night")}</dd>
            </div>
            <div>
              <dt>Closed for repairs</dt>
              <dd>{many(is.maintenanceBlockedNights, "night")}</dd>
            </div>
            <div>
              <dt>Last saved</dt>
              <dd>{saved ? stayMoment(saved.generatedAt) : "Not this month"}</dd>
            </div>
          </dl>
          <div className="acts">
            <CheckVillaButton villaId={villaId} periodStart={periodStart} periodEnd={periodEnd} />
            <Link href={`/dashboard/villas/${villaId}`} className="btn">
              Open the villa
            </Link>
            <Link href={`/dashboard/owner-intelligence/reviews?villa=${villaId}`} className="btn">
              Its reviews
            </Link>
          </div>
        </div>
      </section>

      <div className="work-pair" data-single={months.length < 2 || undefined}>
        <WorkCard title="What the score is made of">
          <ul className="score-parts">
            {parts.map((p) => {
              const most = HEALTH_WEIGHTS[p.key];
              const got = Math.round(outcome.components[p.key] * most);
              return (
                <li key={p.key} data-low={outcome.components[p.key] < 0.5 || undefined}>
                  <div>
                    <b>{p.label}</b>
                    <small>{p.said}</small>
                  </div>
                  <span>
                    <b>{got}</b> of {most}
                  </span>
                  <i aria-hidden>
                    <u style={{ width: `${outcome.components[p.key] * 100}%` }} />
                  </i>
                </li>
              );
            })}
          </ul>
          {lost > 0 && <p className="case-none">Minus {lost} for unhappy guests.</p>}
        </WorkCard>
        {months.length > 1 && (
          <WorkCard title="Score by month" note="As the owner saw it">
            <ValueLine label="Score by month" points={months.map(([m, s]) => ({ label: monthWord(m), value: scoreOf(s) ?? 0, display: String(scoreOf(s) ?? "?") }))} />
          </WorkCard>
        )}
      </div>
    </div>
  );
}
