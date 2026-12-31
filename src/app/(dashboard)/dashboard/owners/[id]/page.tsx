import { humanize, showDate } from "@/lib/display";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getOwnerById, listOwnershipShares } from "@/features/owners/services";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { loadOwnerCommission } from "@/features/owners/commission-rates";
import { commissionAsOf, nextScheduledCommission } from "@/features/owners/commission-pure";
import { listOwnerStatements } from "@/features/finance/services";
import { formatMoneyMinor } from "@/lib/money";
import { listAccessGrantsForOwner } from "@/features/access-grants/services";
import { getOwnerRetentionRisk } from "@/features/owners/retention-risk-service";
import { listVillas } from "@/features/villas/services";
import { canManageEntity } from "@/features/auth/permissions";
import { type OwnerInsight } from "@/components/owners/insight-card";
import { getOwnerChurnView } from "@/features/owners/retention-churn-service";
import { OwnerChurnPanel } from "./_churn-panel";
import { RecordTimeline } from "@/components/ui/primitives";
import { listCrmActivities } from "@/features/crm-activity/services";
import { LogActivityComposer } from "@/components/crm/log-activity-composer";
import { StateDot, WorkCard, type Tone } from "@/components/dashboard/work-page";
import { ValueLine } from "@/components/portal/portal-blocks";
import { OWNER_ANSWER, STATEMENT_STATE, isStatementCancelled, isStatementOut } from "@/components/finance/statement-words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { OwnerDetailTabs } from "./_detail-client";
import { OwnerHeaderActions, OwnerInsightPanel } from "./_owner-actions-client";
import { RecordTasks } from "@/components/crm-tasks/record-tasks";
import {
  listTasksForSubject,
  listAssignableUsers,
} from "@/features/crm-tasks/services";
import { CrmAnnotationsPanel } from "@/components/crm/crm-annotations-panel";
import { kindWords } from "@/features/owners/kinds";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Owner" };
export const dynamic = "force-dynamic";

export default async function OwnerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const { tab } = await searchParams;
  const owner = await getOwnerById(id);
  if (!owner) notFound();
  const allShares = await listOwnershipShares();
  const shares = allShares.filter((s) => s.ownerId === id);
  const grants = await listAccessGrantsForOwner(id);
  const activeGrants = grants.filter((g) => g.status === "active");
  const canManage = await canManageEntity("owner");

  // CRM follow-ups / reminders for this owner (HighLevel-style tasks).
  const [crmTasks, assignableUsers] = await Promise.all([
    listTasksForSubject("owner", id),
    canManage ? listAssignableUsers() : Promise.resolve([]),
  ]);

  // Retention-risk intelligence — run the (previously orphaned) engine over
  // this owner's real statements / anomalies / maintenance.
  const villaIds = [
    ...new Set(shares.map((s) => s.villaId).filter(Boolean)),
  ] as string[];
  const risk = await getOwnerRetentionRisk(id, villaIds).catch(() => null);

  // Villa mini-cards — enrich the owner's villa shares with bedrooms +
  // management model for the side panel chips.
  const allVillas = villaIds.length ? await listVillas() : [];
  const villaById = new Map(allVillas.map((v) => [v.id, v]));
  const ownerVillas = villaIds
    .map((vid) => {
      const v = villaById.get(vid);
      const share = shares.find((s) => s.villaId === vid);
      if (!v) return null;
      return {
        id: vid,
        href: `/dashboard/villas/${v.id}`,
        code: v.unitCode,
        name: v.name ?? undefined,
        bedrooms: v.bedrooms,
        managementModel: share?.model ?? v.managementModel,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Operator commission % for the editor — the persisted per-owner rate
  // (owners.commission_pct, migration 0169). recordCommissionChangeAction
  // writes it and the statement engines read it (else the 20% default). It is
  // a real operator-commission value, NOT the owner's ownership-share percent.
  // Effective-dated (mig 0202): the rate in force today + the next scheduled
  // change. Unset → statements use the 20% default, so show that (not 0%).
  const commissionDb = getDb();
  const commissionOrgId = await requireOrgId();
  const commissionInfo = commissionDb
    ? await loadOwnerCommission(commissionDb, commissionOrgId, id)
    : { rates: [], legacy: owner.commissionPct !== null ? owner.commissionPct / 100 : null, found: true };
  const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE }).format(new Date());
  const currentFraction = commissionAsOf(commissionInfo.rates, todayIso, commissionInfo.legacy);
  const commissionIsDefault = currentFraction === null;
  const commissionPct = Math.round((currentFraction ?? 0.2) * 10000) / 100;
  const nextCommission = nextScheduledCommission(commissionInfo.rates, todayIso);
  // Promote the worst risk signal into the rich AI insight card.
  const topSignal =
    risk && risk.signals.length > 0
      ? [...risk.signals].sort((a, b) =>
          a.level === b.level ? 0 : a.level === "flag" ? -1 : b.level === "flag" ? 1 : a.level === "watch" ? -1 : 1,
        )[0]
      : null;
  const insight: OwnerInsight | null = topSignal
    ? {
        id: `${id}:${topSignal.kind}`,
        kind: topSignal.kind,
        level: topSignal.level,
        message: topSignal.reason,
        firedAt: new Date().toISOString().slice(0, 10),
      }
    : null;

  // Owner-CHURN drill-in — score breakdown, signals timeline, save-plan,
  // intervention feed (all on top of the same retention engine).
  const churn = await getOwnerChurnView(id, villaIds).catch(() => null);

  // STATEMENTS tab — the real per-owner statement ledger. listOwnerStatements
  // is org-scoped internally (requireOrgId() + eq(ownerStatements.organizationId));
  // passing { ownerId: id } narrows to this owner. A foreign id simply returns
  // no rows (the inner-join owner filter + org filter cannot cross tenants).
  const statements = await listOwnerStatements({ ownerId: id }).catch(() => []);

  // CRM ACTIVITY TIMELINE (#169) — the real unified feed. Reads the
  // org-scoped `crm_activities` stream (notes, status changes, calls,
  // emails) recorded by operators across the platform. When it is empty
  // (e.g. demo mode, or a brand-new owner) we still surface the few
  // structural signals (shares + grants) below so the brick is never
  // blank — but the live stream is the primary content.
  const crmActivity = await listCrmActivities("owner", id).catch(() => []);

  const photos: Record<string, string> = villaIds.length ? await getVillaHeroUrls(villaIds).catch(() => ({})) : {};
  const active = shares.filter((s) => s.status === "active");
  const former = shares.filter((s) => s.status !== "active");
  const lead = active.find((s) => s.villaId && photos[s.villaId]) ?? active[0] ?? shares[0];
  const place = (s: (typeof shares)[number]) => (s.villaId && villaById.get(s.villaId)?.name) || s.villaCode || s.projectName || "Project";

  // One currency at a time: the one the latest statement is in.
  const valid = statements.filter((s) => !isStatementCancelled(s.status));
  const currency = valid[0]?.currency ?? "IDR";
  const year = todayIso.slice(0, 4);
  const yearNet = valid
    .filter((s) => s.currency === currency && s.periodStart.startsWith(year))
    .reduce((total, s) => total + s.netPayoutMinor, 0n);
  const byMonth = new Map<string, bigint>();
  for (const s of valid) {
    if (s.currency !== currency) continue;
    const month = s.periodStart.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0n) + s.netPayoutMinor);
  }
  const months = [...byMonth].sort(([a], [b]) => a.localeCompare(b)).slice(-8);
  const monthName = (iso: string) => new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" }).format(new Date(`${iso}-01T00:00:00Z`));
  const short = (v: bigint) => formatMoneyMinor(v, currency, { compact: true }).replace(/^IDR\s/, "");

  const state: { tone: Tone; words: string } =
    owner.status === "active"
      ? { tone: "ok", words: "Active" }
      : owner.status === "archived"
        ? { tone: "quiet", words: "In the archive" }
        : { tone: "warn", words: String(humanize(owner.status)) };
  const since = [owner.createdAt.slice(0, 10), ...shares.map((s) => s.startsOn)].sort()[0]!;
  const waiting = valid.filter((s) => !isStatementOut(s.status)).length;

  const overviewPanel = (
    <div className="case-stack">
      {insight && <OwnerInsightPanel ownerId={id} insight={insight} canManage={canManage} />}
      {months.length > 1 && (
        <WorkCard title="Income by month" note={`After fees and costs, ${currency}`}>
          <ValueLine label="Income by month" points={months.map(([m, v]) => ({ label: monthName(m), value: Number(v), display: short(v) }))} />
        </WorkCard>
      )}
      <WorkCard title="Villas and shares" count={active.length}>
        {shares.length === 0 ? (
          <p className="case-none">Nothing is linked to this owner yet. Add a share in the villa&rsquo;s card or on the Shares page.</p>
        ) : (
          <>
            <div className="holdings">
              {active.map((s) => {
                const photo = s.villaId ? photos[s.villaId] : undefined;
                const beds = s.villaId ? villaById.get(s.villaId)?.bedrooms : undefined;
                const href = s.villaId ? `/dashboard/villas/${s.villaId}` : "/dashboard/shares";
                return (
                  <Link key={s.id} href={href} style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                    <span className="glass">
                      <b>{Number(s.sharePercent.toFixed(2))}%</b>
                      <span>
                        {place(s)}
                        <small>{[beds ? `${beds} bedrooms` : null, `since ${showDate(s.startsOn)}`].filter(Boolean).join(", ")}</small>
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
            {former.length > 0 && (
              <p className="case-none">
                Before: {former.map((s) => `${place(s)}, ${Number(s.sharePercent.toFixed(2))}%${s.endsOn ? ` until ${showDate(s.endsOn)}` : ""}`).join("; ")}.
              </p>
            )}
          </>
        )}
      </WorkCard>
      <section className="work-card notes-card">
        <CrmAnnotationsPanel subjectType="owner" subjectId={owner.id} canManage={canManage} />
      </section>
    </div>
  );

  const statementsPanel = (
    <WorkCard title="Statements" count={statements.length} aside={<Link href="/dashboard/finance/statements">All statements</Link>}>
      {statements.length === 0 ? (
        <p className="case-none">No statements yet. They are created once a month on the Statements page.</p>
      ) : (
        <ul className="stays owner-sheets">
          {statements.map((s) => {
            const st = STATEMENT_STATE[s.status] ?? { tone: "quiet" as const, words: String(humanize(s.status)) };
            return (
              <li key={s.id}>
                <div className="who">
                  <Link href={`/dashboard/finance/statements/${s.id}`}>{s.periodLabel}</Link>
                  <small>{[s.villaCode ?? s.projectName, s.statementCode].filter(Boolean).join(" · ")}</small>
                </div>
                <StateDot tone={st.tone}>{st.words}</StateDot>
                <span className="said">{isStatementOut(s.status) || s.ownerState === "disputed" ? (OWNER_ANSWER[s.ownerState] ?? "") : ""}</span>
                <span className="sum">{formatMoneyMinor(s.netPayoutMinor, s.currency)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </WorkCard>
  );

  const activityPanel = (
    <WorkCard title="History" aside={<LogActivityComposer subjectType="owner" subjectId={owner.id} canManage={canManage} triggerLabel="Write down" />}>
      {crmActivity.length > 0 ? (
        <RecordTimeline activities={crmActivity} />
      ) : (
        <p className="case-none">Nothing written down yet. Calls, letters and agreements with this owner can be kept here.</p>
      )}
    </WorkCard>
  );

  const churnPanel = churn ? (
    <OwnerChurnPanel ownerId={owner.id} view={churn} />
  ) : (
    <WorkCard title="Relationship">
      <p className="case-none">There is nothing to judge by yet.</p>
    </WorkCard>
  );

  const tasksPanel = (
    <section className="work-card notes-card">
      <RecordTasks subjectType="owner" subjectId={owner.id} tasks={crmTasks} assignableUsers={assignableUsers} canManage={canManage} />
    </section>
  );

  const phone = owner.phone?.replace(/[^\d+]/g, "");
  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Breadcrumb">
        <Link href="/dashboard/owners">Owners</Link>
        <span>{owner.displayName}</span>
      </nav>

      <section className="case">
        <Link
          className="shot"
          href={lead?.villaId ? `/dashboard/villas/${lead.villaId}` : "/dashboard/shares"}
          style={{ backgroundImage: `url(${JSON.stringify((lead?.villaId && photos[lead.villaId]) || "/os/bands/villa-courtyard.webp")})` }}
        >
          <span className="glass">
            <b>{lead ? (lead.villaCode ?? lead.projectName) : "No villa yet"}</b>
            {active.length > 1 ? `and ${active.length - 1} more` : ""}
          </span>
        </Link>
        <div className="body">
          <div className="top">
            <div>
              <h1>{owner.displayName}</h1>
              <p>
                <StateDot tone={state.tone}>{state.words}</StateDot>
                <span>{owner.kind === "individual" ? "Private person" : kindWords(owner.kind)}</span>
                {owner.legalName && owner.legalName !== owner.displayName && <span>{owner.legalName}</span>}
              </p>
            </div>
            {valid.length > 0 && (
              <div className="sum">
                <b>{formatMoneyMinor(yearNet, currency)}</b>
                <span>Income in {year}</span>
              </div>
            )}
          </div>

          <dl className="case-facts">
            <div>
              <dt>Commission</dt>
              <dd>
                {commissionPct}%{commissionIsDefault ? ", the usual rate" : ""}
                {nextCommission ? `, ${Math.round(nextCommission.commissionPct * 10000) / 100}% from ${showDate(nextCommission.effectiveFrom)}` : ""}
              </dd>
            </div>
            <div>
              <dt>Statements</dt>
              <dd>{waiting > 0 ? <Link href="/dashboard/finance/statements">{waiting} not sent yet</Link> : valid.length > 0 ? "All sent" : "None yet"}</dd>
            </div>
            <div>
              <dt>Owner&rsquo;s cabinet</dt>
              <dd>{activeGrants.length > 0 ? "Open" : "No access yet"}</dd>
            </div>
            <div>
              <dt>With us since</dt>
              <dd>{showDate(since)}</dd>
            </div>
          </dl>

          <div className="acts">
            <OwnerHeaderActions
              ctx={{
                ownerId: owner.id,
                ownerName: owner.displayName,
                ownerEmail: owner.email,
                commissionPct,
                canManage,
                hasCabinet: activeGrants.length > 0,
              }}
            />
            <Link className="btn btn-sm" href={`/dashboard/finance/balances/${owner.id}`}>Balance</Link>
            <Link className="btn btn-sm" href={`/dashboard/finance/owner-terms#${owner.id}`}>Taxes and scheme</Link>
            {canManage && <Link className="btn btn-sm" href={`/dashboard/owners/${owner.id}/edit`}>Edit details</Link>}
          </div>
        </div>
      </section>

      <div className="case-cols">
        <OwnerDetailTabs
          initialId={["statements", "churn", "tasks", "activity"].find((t) => t === tab)}
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "statements", label: "Statements", count: statements.length || undefined },
            { id: "churn", label: "Relationship", count: churn?.breakdown.contributions.length || undefined },
            { id: "tasks", label: "Tasks", count: crmTasks.filter((t) => t.status === "open").length || undefined },
            { id: "activity", label: "History", count: crmActivity.length || undefined },
          ]}
          panels={{
            overview: overviewPanel,
            statements: statementsPanel,
            churn: churnPanel,
            tasks: tasksPanel,
            activity: activityPanel,
          }}
        />
        <aside className="case-side">
          <section>
            <h2>Contact</h2>
            <b>{owner.legalName ?? owner.displayName}</b>
            {owner.phone && <p>{owner.phone}</p>}
            {owner.email && <p>{owner.email}</p>}
            {!owner.phone && !owner.email && <p>No phone or email yet</p>}
            {(phone || owner.email) && (
              <p className="ways">
                {phone && <a href={`tel:${phone}`}>Call</a>}
                {phone && <a href={`https://wa.me/${phone.replace("+", "")}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
                {owner.email && <a href={`mailto:${owner.email}`}>Email</a>}
              </p>
            )}
          </section>
          <section>
            <h2>Who can open the cabinet</h2>
            {activeGrants.length === 0 ? (
              <p>Nobody yet. The owner does not see statements online.</p>
            ) : (
              activeGrants.map((g) => (
                <p key={g.id}>
                  {g.appUserName ?? g.appUserEmail}
                  {g.appUserName && g.appUserEmail ? `, ${g.appUserEmail}` : ""}
                </p>
              ))
            )}
            <p className="ways"><Link href={`/dashboard/owners/${owner.id}/access`}>Manage access</Link></p>
          </section>
          <section>
            <h2>Taxes</h2>
            <p>{owner.taxResidency ? `Tax resident of ${owner.taxResidency}` : "Tax residency is not filled in"}</p>
            <p className="ways"><Link href={`/dashboard/finance/owner-terms#${owner.id}`}>How they own and pay tax</Link></p>
          </section>
        </aside>
      </div>
    </div>
  );
}
