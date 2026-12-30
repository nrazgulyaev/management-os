import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { AgreementButton, CabinetAccessButton } from "@/components/owners/agreement-forms";
import { VillaFactsButton } from "@/components/villas/villa-facts";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { newDraft } from "@/features/owner-agreements/defaults";
import { STATE_WORDS, pathSteps } from "@/features/owner-agreements/pure";
import { ownersOnPath, type OwnerOnPath } from "@/features/owner-agreements/queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { acOfVillas } from "@/features/villas/ac";
import type { AcCount } from "@/features/villas/ac-pure";
import { requireDb } from "@/lib/db/client";
import { showDate } from "@/lib/display";
import { getInvoiceSettings } from "@/lib/development/server/invoice-settings";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owner agreements" };
export const dynamic = "force-dynamic";

function Path({ o, photo, ac, today, can }: { o: OwnerOnPath; photo?: string; ac: Map<string, AcCount[]>; today: string; can: { edit: boolean; villas: boolean; access: boolean } }) {
  const steps = pathSteps(o);
  const now = steps.find((s) => !s.done);
  const current = o.agreements[0];
  const facts = <VillaFactsButton label="Fill in area and AC" className={now?.key === "villa" ? "btn btn-primary" : "btn btn-ghost"} villas={o.homes.map((h) => ({ id: h.id, code: h.code, name: h.name, areaSqm: h.areaSqm, ac: ac.get(h.id) ?? [] }))} />;
  const prepare = <AgreementButton owner={o} homes={o.homes} initial={newDraft(today, o.homes.map((h) => h.id))} label={o.agreement === "ended" ? "New agreement" : "Prepare agreement"} className={o.incomplete.length ? "btn btn-ghost" : "btn btn-primary"} />;
  return (
    <li className="stay-panel" id={o.id}>
      <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
        <span className="glass">
          <b>{o.homes.length === 0 ? "No villa" : o.homes.slice(0, 3).map((h) => h.code).join(", ")}</b>
          {o.homes.length > 3 && `and ${o.homes.length - 3} more`}
        </span>
      </div>
      <div className="body">
        <div className="top">
          <div className="who">
            <h3>
              <Link href={`/dashboard/owners/${o.id}`}>{o.name}</Link>
            </h3>
            <p>
              {current ? (
                <>
                  <Link href={`/dashboard/owners/agreements/${current.id}`}>{current.number}</Link>, {STATE_WORDS[current.state].toLowerCase()}, {current.feePct}% fee, from {showDate(current.startsOn)}
                </>
              ) : (
                "No agreement yet"
              )}
            </p>
          </div>
          <div className="acts">
            {can.edit && o.homes.length === 0 && (
              <Link href={`/dashboard/shares/new?ownerId=${o.id}`} className="btn btn-primary">
                Link a villa
              </Link>
            )}
            {can.villas && o.incomplete.length > 0 && facts}
            {can.edit && o.homes.length > 0 && (!current || current.state === "ended") && prepare}
            {can.access && o.access !== "open" && current && current.state !== "draft" && <CabinetAccessButton owner={o} invited={o.access === "invited"} className={now?.key === "access" ? "btn btn-primary" : "btn btn-ghost"} />}
            {current && current.state !== "ended" && (
              <Link href={`/dashboard/owners/agreements/${current.id}`} className={current.state === "draft" && o.incomplete.length === 0 ? "btn btn-primary" : "btn btn-ghost"}>
                {current.state === "draft" ? "Check and send" : "Open agreement"}
              </Link>
            )}
          </div>
        </div>
        <ol className="agr-path" aria-label="Steps">
          {steps.map((s) => (
            <li key={s.key} data-done={s.done || undefined} data-now={s === now || undefined}>
              <b>{s.label}</b>
              <span>{s.note}</span>
            </li>
          ))}
        </ol>
      </div>
    </li>
  );
}

export default async function AgreementsPage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owners" />;
  const organizationId = await requireOrgId();
  const [owners, ctx, company] = await Promise.all([ownersOnPath(organizationId), getCurrentUserContext(), getInvoiceSettings(organizationId)]);
  const homes = owners.flatMap((o) => o.homes.map((h) => h.id));
  const [photos, ac] = await Promise.all([getVillaHeroUrls(homes).catch((): Record<string, string> => ({})), acOfVillas(requireDb(), homes)]);
  const today = baliDate();
  const can = { edit: hasPermission(ctx, "owners.write"), villas: hasPermission(ctx, "villas.write"), access: hasPermission(ctx, "owner_access.manage") };
  const live = (o: OwnerOnPath) => o.agreement === "active" || o.agreement === "upcoming";
  const inForce = owners.filter(live).length;
  const left = (o: OwnerOnPath) => pathSteps(o).filter((s) => !s.done).length;
  const sorted = [...owners].sort((a, b) => left(b) - left(a));
  const noCompany = !company?.legalName || !company.signatoryName;
  const waiting = owners.filter((o) => o.agreement === "sent").length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/owners", label: "Owners" }} title="Agreements" lead="From a villa to an owner who has confirmed the agreement and sees their own cabinet." />
      <DbStatusNotice />
      {noCompany && (
        <section className="fin-notice">
          <p>An agreement needs our side: the legal name of our Indonesian company and the person who signs for it.</p>
          <Link href="/dashboard/settings/company" className="btn btn-primary">
            Fill in our company
          </Link>
        </section>
      )}
      {owners.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No owners yet"
          actions={
            <Link href="/dashboard/owners" className="btn btn-primary">
              Add an owner
            </Link>
          }
        >
          Add the owner and their villa, prepare the agreement, and the owner confirms it in their own cabinet.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Agreements in force", value: `${inForce} of ${owners.length}`, share: inForce / owners.length }}
            rest={[
              { label: "Waiting for the owner", value: waiting, sub: "sent, not confirmed" },
              { label: "To prepare", value: owners.length - inForce - waiting, sub: "no agreement sent yet", tone: owners.length - inForce - waiting ? "danger" : undefined },
              { label: "Cabinets open", value: owners.filter((o) => o.access === "open").length, sub: `of ${owners.length} owners` },
              { label: "Villas to measure", value: new Set(owners.flatMap((o) => o.incomplete)).size, sub: "no area or AC count", tone: owners.some((o) => o.incomplete.length) ? "danger" : undefined },
            ]}
          />
          <ul className="stay-panels">
            {sorted.map((o) => (
              <Path key={o.id} o={o} photo={photos[o.homes[0]?.id]} ac={ac} today={today} can={can} />
            ))}
          </ul>
        </>
      )}
      <WorkLinks
        label="More about owners"
        links={[
          { href: "/dashboard/owners", label: "All owners" },
          { href: "/dashboard/finance/owner-terms", label: "Owner schemes" },
          { href: "/dashboard/settings/company", label: "Our company" },
        ]}
      />
    </div>
  );
}
