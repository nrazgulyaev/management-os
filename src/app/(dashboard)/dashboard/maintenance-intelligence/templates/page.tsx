import { WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { KindStatusButton } from "@/components/maintenance-intelligence/service-buttons";
import { KindButton } from "@/components/maintenance-intelligence/service-forms";
import { guestsWord, kindName, lasts } from "@/components/maintenance-intelligence/words";
import { isSuperAdminContext } from "@/features/auth/require-super-admin";
import { listMaintenanceTemplates, listVillaMaintenancePlans, type MaintenanceTemplateRow } from "@/features/maintenance-intelligence/services";
import { everySaid } from "@/features/operations/ops-words";
import { ServiceHead } from "../_parts";

export const metadata = { title: "Kinds of service" };
export const dynamic = "force-dynamic";

export default async function KindsOfServicePage() {
  // The catalog is shared by all companies, so only the platform's own admin changes it.
  const [kinds, plans, { ok: canManage }] = await Promise.all([listMaintenanceTemplates(), listVillaMaintenancePlans({ status: "active" }), isSuperAdminContext()]);
  const on = kinds.filter((k) => k.status === "active");
  const off = kinds.filter((k) => k.status !== "active");

  const card = (k: MaintenanceTemplateRow) => {
    const villas = new Set(plans.filter((p) => p.templateId === k.id).map((p) => p.villaId)).size;
    return (
      <li key={k.id} data-off={k.status !== "active" || undefined}>
        <small>{kindName(k.category)}</small>
        <h3>{k.name}</h3>
        <div className="text">
          <p>{k.description}</p>
          <p>
            <strong>{everySaid(k.defaultFrequency, k.defaultIntervalDays)}</strong>, {lasts(k.defaultDurationMinutes)}. {guestsWord(k)}.
          </p>
        </div>
        <footer>
          <span>{villas === 0 ? "No villa uses it" : villas === 1 ? "In one villa" : `In ${villas} villas`}</span>
          {canManage && (
            <span className="acts">
              <KindStatusButton id={k.id} off={k.status !== "active"} />
            </span>
          )}
        </footer>
      </li>
    );
  };

  return (
    <div className="work">
      <ServiceHead on="/templates" title="Kinds of service" lead="Ready lists of what to do and how often. A plan of a villa starts from one of them, and you can change the days." actions={canManage && kinds.length > 0 && <KindButton />} />
      {kinds.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="The list is empty" actions={canManage && <KindButton />}>
          {canManage ? "Add the first kind, for example AC service every two months." : "The Arconique team fills this list. Write to us if you need a kind of service."}
        </WorkEmpty>
      ) : (
        <>
          {on.length > 0 && (
            <WorkCard title="In use" count={on.length}>
              <ul className="guide-pages">{on.map(card)}</ul>
            </WorkCard>
          )}
          {off.length > 0 && (
            <WorkCard title="Removed" count={off.length}>
              <ul className="guide-pages">{off.map(card)}</ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
