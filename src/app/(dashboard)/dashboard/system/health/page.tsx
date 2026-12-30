import { sql } from "drizzle-orm";
import { FigureStrip, StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { SystemHead } from "@/components/system/system-head";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getApproximateRowCounts } from "@/features/system/db-health";
import { getDb, rowsOf } from "@/lib/db/client";
import { backupRunbookUrl, env, isDbConfigured, isNotificationsDryRun, isSecurityEncryptionConfigured, isStayLinkKmsConfigured, isSupabaseAuthConfigured } from "@/lib/env";

export const metadata = { title: "System health" };
export const dynamic = "force-dynamic";

/** Tables by part of the platform: a missing one names the part whose migration has not run. */
const TRACKED_TABLE_GROUPS: Array<{ group: string; tables: string[] }> = [
  {
    group: "Identity & access",
    tables: ["app_users", "roles", "permissions", "user_roles", "role_access_overrides"],
  },
  {
    group: "Owners & villas",
    tables: ["owners", "villas", "ownership_shares"],
  },
  {
    group: "Bookings",
    tables: ["bookings", "booking_channels", "direct_booking_holds", "rate_plans"],
  },
  {
    group: "Direct booking",
    tables: [
      "direct_booking_holds",
      "direct_booking_requests",
      "direct_booking_finance_links",
      "direct_booking_guest_messages",
    ],
  },
  {
    group: "Finance & statements",
    tables: [
      "owner_statements",
      "statement_lines",
      "statement_source_groups",
      "statement_explanation_snapshots",
      "owner_booking_summaries",
    ],
  },
  {
    group: "Operations",
    tables: ["operation_tasks", "maintenance_tickets", "task_checklist_items"],
  },
  {
    group: "Guest experience",
    tables: [
      "guest_stay_tokens",
      "guest_service_orders",
      "guest_ai_concierge_sessions",
      "guest_ai_handoffs",
    ],
  },
  {
    group: "Notifications",
    tables: [
      "notifications",
      "notification_deliveries",
      "notification_templates",
    ],
  },
  {
    group: "Jobs & cron",
    tables: ["job_runs", "job_locks"],
  },
  {
    group: "Security baseline",
    tables: [
      "auth_mfa_factors",
      "auth_mfa_recovery_codes",
      "auth_login_attempts",
      "auth_security_events",
    ],
  },
];

const TRACKED_TABLES = TRACKED_TABLE_GROUPS.flatMap((g) => g.tables);

export default async function SystemHealthPage() {
  // Platform-ops gate (super_admin / director). The pg_stat_user_tables
  // catalog stat below is cross-tenant by nature and cannot be org-filtered,
  // so only platform operators may reach this page.
  const { allowed } = await requireCabinetAccess("system");
  if (!allowed) return <CabinetGate cabinet="System" />;
  const db = getDb();
  const exec = db ? async (s: string): Promise<unknown[]> => rowsOf<unknown>(await db.execute(sql.raw(s))) : null;
  // One round trip through pg_stat_user_tables, not a COUNT(*) per table.
  const counts = await getApproximateRowCounts(exec, TRACKED_TABLES);
  const parts = TRACKED_TABLE_GROUPS.map((g) => {
    const missing = g.tables.filter((t) => !counts.get(t)?.ok);
    return { name: g.group, total: g.tables.length, missing, rows: g.tables.reduce((n, t) => n + (counts.get(t)?.value ?? 0), 0) };
  }).sort((a, b) => b.missing.length - a.missing.length);
  const missing = parts.reduce((n, p) => n + p.missing.length, 0);
  const backup = backupRunbookUrl();
  const settings: { label: string; ok: boolean; hint: string }[] = [
    { label: "The database", ok: isDbConfigured(), hint: "DATABASE_URL" },
    { label: "Sign-in", ok: isSupabaseAuthConfigured(), hint: "The Supabase address and key" },
    { label: "Background jobs", ok: Boolean(env.server.CRON_SECRET), hint: "CRON_SECRET" },
    { label: "Address of the site", ok: Boolean(env.server.APP_BASE_URL), hint: "APP_BASE_URL" },
    { label: "Protection of two-step sign-in", ok: isSecurityEncryptionConfigured(), hint: "SECURITY_ENCRYPTION_SECRET" },
    { label: "Protection of Wi-Fi passwords", ok: isStayLinkKmsConfigured(), hint: "STAY_LINK_KMS_SECRET" },
    { label: "Messages go to real people", ok: !isNotificationsDryRun(), hint: isNotificationsDryRun() ? "Now nobody gets them. Set NOTIFICATIONS_DRY_RUN to 0" : "NOTIFICATIONS_DRY_RUN is 0" },
    { label: "Guide for restoring a copy", ok: Boolean(backup), hint: backup ? "" : "Add a link to your guide" },
  ];
  const ready = settings.filter((s) => s.ok).length;

  return (
    <div className="work">
      <SystemHead on="/dashboard/system/health" title="Database and settings" lead="Every part of the platform keeps its records in the database. Here you see if any part is missing." />
      <FigureStrip
        lead={{ label: "Parts in place", value: `${parts.filter((p) => p.missing.length === 0).length} of ${parts.length}`, share: parts.filter((p) => p.missing.length === 0).length / parts.length, sub: missing ? "some tables are not there" : "all of the main ones" }}
        rest={[
          { label: "Tables missing", value: missing, tone: missing ? "danger" : undefined },
          { label: "Settings ready", value: `${ready} of ${settings.length}`, tone: ready < settings.length ? "warn" : undefined },
        ]}
      />
      <WorkCard title="Parts of the platform">
        <ul className="stays runs">
          {parts.map((p) => (
            <li key={p.name}>
              <div className="who">
                <b>{p.name}</b>
              </div>
              <div className="said">
                {`${p.rows.toLocaleString("en-US")} records`}
                {p.missing.length > 0 && <small>{`Not found: ${p.missing.join(", ")}`}</small>}
              </div>
              <StateDot tone={p.missing.length ? "warn" : "ok"}>{p.missing.length ? `${p.missing.length} of ${p.total} missing` : "In place"}</StateDot>
              <span className="at">{`${p.total} tables`}</span>
            </li>
          ))}
        </ul>
      </WorkCard>
      <WorkCard title="Settings">
        <ul className="stays runs">
          {settings.map((s) => (
            <li key={s.label}>
              <div className="who">
                <b>{s.label}</b>
              </div>
              <div className="said">
                {s.hint}
                {s.label === "Guide for restoring a copy" && backup && (
                  <a href={backup} target="_blank" rel="noreferrer">
                    Open the guide
                  </a>
                )}
              </div>
              <StateDot tone={s.ok ? "ok" : "warn"}>{s.ok ? "Ready" : "Missing"}</StateDot>
              <span className="at" />
            </li>
          ))}
        </ul>
      </WorkCard>
    </div>
  );
}
