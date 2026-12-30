import { FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { SetStateButton } from "@/components/readiness/set-state-button";
import { readyState } from "@/components/readiness/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listArrivals } from "@/features/front-office/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listCurrentReadiness } from "@/features/readiness/services";
import { listVillas } from "@/features/villas/services";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Villa readiness" };
export const dynamic = "force-dynamic";

const ORDER = ["out_of_order", "maintenance_block", "dirty", "cleaning", "inspection", "unknown", "ready", "occupied"];
const COMES_WELL = new Set(["ready", "occupied", "cleaning", "inspection"]);

export default async function ReadinessPage() {
  const [current, villas, arrivals, ctx] = await Promise.all([listCurrentReadiness(), listVillas(), listArrivals(new Date()), getCurrentUserContext()]);
  const canWrite = hasPermission(ctx, "readiness.write");
  const photos = await getVillaHeroUrls(villas.map((v) => v.id));
  const options = villas.map((v) => ({ id: v.id, label: [v.name ?? v.unitCode, v.projectName].filter(Boolean).join(", ") }));
  const rows = villas
    .map((v) => ({ villa: v, state: current.find((c) => c.villaId === v.id), guest: arrivals.find((a) => a.villaId === v.id) }))
    .sort((a, b) => Number(!!b.guest) - Number(!!a.guest) || ORDER.indexOf(a.state?.readinessStatus ?? "unknown") - ORDER.indexOf(b.state?.readinessStatus ?? "unknown"));
  const count = (...s: string[]) => current.filter((c) => s.includes(c.readinessStatus)).length;
  const late = rows.filter((r) => r.guest && !COMES_WELL.has(r.state?.readinessStatus ?? "unknown"));
  const ready = count("ready", "occupied");

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/front-office", label: "Front desk" }} title="Are the villas ready" lead="The state of each villa now. Villas with guests arriving today come first." actions={canWrite && villas.length > 0 && <SetStateButton villas={options} />} />
      {villas.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No villas yet">
          Add a villa, and its state appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Ready or with guests", value: `${ready} of ${villas.length}`, share: ready / villas.length }}
            rest={[
              { label: "Guests arrive today", value: arrivals.length, sub: late.length ? `${late.length} to a villa that is not ready` : arrivals.length ? "all villas are ready or almost" : "nobody", tone: late.length ? "danger" : undefined },
              { label: "Cleaning", value: count("dirty", "cleaning", "inspection") },
              { label: "Closed or under repair", value: count("out_of_order", "maintenance_block"), tone: count("out_of_order", "maintenance_block") ? "warn" : undefined },
            ]}
          />
          <WorkCard title="Villas" count={villas.length}>
            <ul className="stays alarms">
              {rows.map(({ villa, state, guest }) => {
                const s = readyState(state?.readinessStatus ?? "unknown");
                return (
                  <li key={villa.id}>
                    <VillaThumb url={photos[villa.id]} code={villa.unitCode} />
                    <div className="who">
                      <b>{villa.name ?? villa.unitCode}</b>
                      <small>{villa.projectName}</small>
                    </div>
                    <div className="said">
                      {guest ? `Guests arrive today, booking ${guest.bookingCode}` : state?.notes}
                      <small>{[guest && state?.notes, state && `Since ${stayMoment(state.effectiveFrom)}`].filter(Boolean).join(". ")}</small>
                    </div>
                    <StateDot tone={guest && !COMES_WELL.has(state?.readinessStatus ?? "unknown") ? "danger" : s.tone}>{s.label}</StateDot>
                    <div className="acts">{canWrite && <SetStateButton villas={options} villaId={villa.id} now={state?.readinessStatus} label="Change" className="btn btn-sm btn-ghost" />}</div>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
          <WorkLinks
            label="Next to it"
            links={[
              { href: "/dashboard/operations/turnovers", label: "Cleaning between guests" },
              { href: "/dashboard/front-office/arrivals", label: "Arrivals" },
              { href: "/dashboard/operations/maintenance", label: "Repairs" },
            ]}
          />
        </>
      )}
    </div>
  );
}
