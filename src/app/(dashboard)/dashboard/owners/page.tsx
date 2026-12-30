import Link from "next/link";
import { FigureStrip, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { showTotals } from "@/features/finance/totals";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listOwnersForCrm, listOwnershipShares } from "@/features/owners/services";
import { OnboardOwnerLauncher } from "@/components/owners/onboard-owner-launcher";
import { listVillas } from "@/features/villas/services";
import { canManageEntity } from "@/features/auth/permissions";
import { isSuperAdminContext } from "@/features/auth/require-super-admin";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { startImpersonatingOwner } from "@/features/owner-portal/impersonation-actions";
import { formatMoneyMinor } from "@/lib/money";
import { listSavedViews } from "@/features/crm/saved-views/services";
import { listAppUsers } from "@/features/auth/users-service";
import { listTagsForSubjects, listOrgTags } from "@/features/crm-custom-fields/services";
import { OwnersListClient, type OwnerRowVM } from "./_owners-list-client";
import type { FilterFieldDef } from "@/features/crm/saved-views/filter-types";

export const metadata = { title: "Owners" };
export const dynamic = "force-dynamic";

async function viewAsOwnerAction(formData: FormData) {
  "use server";
  const ownerId = (formData.get("ownerId") as string) ?? "";
  if (!ownerId) return;
  await startImpersonatingOwner(ownerId);
}

/** Advanced-filter fields offered on the owners list. */
const OWNER_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: "status",
    label: "Status",
    type: "select",
    options: [
      { value: "active", label: "Active" },
      { value: "onboarding", label: "Onboarding" },
      { value: "archived", label: "Archived" },
    ],
  },
  {
    key: "type",
    label: "Type",
    type: "select",
    options: [
      { value: "individual", label: "Individual" },
      { value: "company", label: "Company" },
      { value: "family_office", label: "Family office" },
    ],
  },
  {
    key: "tier",
    label: "Tier",
    type: "select",
    options: [
      { value: "platinum", label: "Platinum" },
      { value: "gold", label: "Gold" },
      { value: "silver", label: "Silver" },
    ],
  },
  {
    key: "riskLevel",
    label: "Relationship",
    type: "select",
    options: [
      { value: "ok", label: "All good" },
      { value: "watch", label: "Keep an eye on it" },
      { value: "flag", label: "Needs attention" },
    ],
  },
  {
    key: "portalStatus",
    label: "Owner's cabinet",
    type: "select",
    options: [
      { value: "active", label: "Open" },
      { value: "invited", label: "Invited" },
      { value: "not-invited", label: "Not invited" },
    ],
  },
  { key: "nationality", label: "Nationality", type: "text" },
  { key: "taxResidency", label: "Tax residency", type: "text" },
  { key: "email", label: "Email", type: "text" },
  { key: "displayName", label: "Name", type: "text" },
];

export default async function OwnersPage() {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owners" />;
  // canImpersonate gates a PLATFORM-operator capability (allowlist-gated start
  // action) — a tenant admin holds super_admin too, so use isSuperAdminContext
  // (the allowlist) rather than the raw role, and hide the cross-tenant button.
  const [
    owners,
    { ok: canImpersonate },
    villas,
    savedViews,
    appUsers,
    canManage,
    orgTags,
  ] = await Promise.all([
    listOwnersForCrm(),
    isSuperAdminContext(),
    listVillas(),
    listSavedViews("owners"),
    listAppUsers(),
    canManageEntity("owner"),
    listOrgTags(),
  ]);

  // CRM-CUSTOM-FIELDS-TAGS — tags-per-owner in one round-trip for the
  // list column + filter (the merge-deferred follow-on from #172).
  const tagsBySubject = await listTagsForSubjects(
    "owner",
    owners.map((o) => o.id),
  );
  // A villa that already has an owner is shared through Ownership shares, not here.
  const taken = new Set((await listOwnershipShares()).filter((s) => s.status === "active").map((s) => s.villaId));
  const availableVillas = villas.filter((v) => !taken.has(v.id)).map((v) => ({
    id: v.id,
    label: v.name ? `${v.unitCode} · ${v.name}` : v.unitCode,
  }));
  const assignOptions = appUsers
    .filter((u) => u.status === "active")
    .map((u) => ({ id: u.id, label: u.fullName || u.email }));
  // Resolve the relationship-manager label (migration 0178) for the list
  // column. Map over ALL app users (not just active) so an owner assigned to a
  // since-deactivated manager still renders a name rather than a blank cell.
  const appUserLabelById = new Map(
    appUsers.map((u) => [u.id, u.fullName || u.email]),
  );

  const activeCount = owners.filter((o) => o.status === "active").length;
  const onboardingCount = owners.filter((o) => o.status === "onboarding").length;

  const needCare = owners.filter((o) => o.riskLevel !== "ok").length;
  const withCabinet = owners.filter((o) => o.portalStatus === "active").length;
  const villaTotal = new Set(owners.flatMap((o) => o.villaIds)).size;
  const income = showTotals(owners.map((o) => ({ amountMinor: o.ytdNetMinor, currency: o.currency })));
  const photos = await getVillaHeroUrls([...new Set(owners.flatMap((o) => o.villaIds))]).catch((): Record<string, string> => ({}));

  const rows: OwnerRowVM[] = owners.map((o) => ({
    id: o.id,
    displayName: o.displayName,
    legalName: o.legalName,
    type: o.type,
    tier: o.tier,
    ytdNetLabel: o.ytdNetMinor === 0n ? "" : formatMoneyMinor(o.ytdNetMinor, o.currency),
    photo: o.villaIds.map((v) => photos[v]).find(Boolean),
    villas: o.villaCodes.join(", "),
    riskLevel: o.riskLevel,
    riskSignalCount: o.riskSignalCount,
    portalStatus: o.portalStatus,
    villaCount: o.villaCount,
    lastContact: o.lastContact,
    status: o.status,
    email: o.email,
    phone: o.phone,
    nationality: o.nationality,
    taxResidency: o.taxResidency,
    assignedTo: o.assignedAppUserId
      ? (appUserLabelById.get(o.assignedAppUserId) ?? null)
      : null,
    tags: (tagsBySubject.get(o.id) ?? []).map((t) => ({
      id: t.id,
      label: t.label,
      color: t.color,
    })),
  }));

  // The tags filter field offers the org's tag vocabulary as select options;
  // `is`/`is_not` match against an owner's assigned tag ids (OR semantics).
  const filterFields: FilterFieldDef[] = [
    ...OWNER_FILTER_FIELDS,
    {
      key: "tags",
      label: "Tag",
      type: "select",
      options: orgTags.map((t) => ({ value: t.id, label: t.label })),
    },
  ];

  const add = <OnboardOwnerLauncher availableVillas={availableVillas} />;
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Owners"
        lead="People and companies whose villas you manage: what they earned, whether they see it online, and who needs a call."
        actions={
          <>
            <Link href="/dashboard/owners/agreements" className="btn btn-secondary btn-sm">Agreements</Link>
            <Link href="/dashboard/owners/weekly" className="btn btn-secondary btn-sm">Weekly letter</Link>
            {add}
          </>
        }
      />
      <DbStatusNotice />

      {owners.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No owners yet" actions={add}>
          Add the people and companies whose villas you manage. After that you can link villas, send statements and open the owner&rsquo;s cabinet.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Active owners", value: activeCount, sub: onboardingCount > 0 ? `${onboardingCount} more are joining` : `${villaTotal} ${villaTotal === 1 ? "villa" : "villas"} together` }}
            rest={[
              { label: `Earned in ${new Date().getFullYear()}`, value: income || "Nothing yet", sub: "after fees and costs" },
              { label: "See their cabinet", value: `${withCabinet} of ${owners.length}`, sub: withCabinet < owners.length ? "invite the others" : "everyone has access" },
              { label: "Need attention", value: needCare, sub: needCare > 0 ? "income, disputes or repairs" : "nothing worries us", tone: needCare > 0 ? "danger" : undefined },
            ]}
          />
          <OwnersListClient
            rows={rows}
            fields={filterFields}
            savedViews={savedViews}
            assignOptions={assignOptions}
            canManage={canManage}
            canImpersonate={canImpersonate}
            viewAsOwnerAction={viewAsOwnerAction}
          />
        </>
      )}
    </div>
  );
}
