import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { z, type ZodRawShape } from "zod";
import { getDb, rowsOf } from "@/lib/db/client";
import { PLAYBOOKS, PLAYBOOK_TOPICS } from "@/lib/mcp/playbook";
import { getBookingsActivityForDate } from "@/features/bookings/bookings-cabinet-queries";
import { getFinancialActivityForDate } from "@/features/finance/finance-cabinet-queries";
import { getOperationalIncidentsForDate } from "@/features/operations/operations-cabinet-queries";
import { getConstructionExpensesForDate } from "@/lib/development/server/cabinets/cfo-cabinet-queries";
import { getMilestoneChangesForDate } from "@/lib/development/server/cabinets/project-manager-cabinet-queries";
import { getSiteReportsActivityForDate } from "@/lib/development/server/cabinets/site-supervisor-cabinet-queries";
import type { AnyToolDefinition, ToolContext, ToolDefinition, ToolProduct, ToolSurface } from "./core";

/**
 * Tool DEFINITIONS for the shared read-only registry (see ./core.ts for the
 * safety contract). These were previously inlined in src/lib/mcp/tools.ts
 * (16 connector tools) and src/lib/agents/tools/** (6 digest tools).
 * Every query filters on ctx.organizationId through the tenancy anchors used
 * by src/lib/tenancy/ownership.ts (villas -> projects.organization_id; rows
 * with a nullable stamped organization_id fall back to their villa/project).
 * Guest contact details are never returned — names only.
 */

const MAX_LIMIT = 100;
const TZ = "Asia/Makassar";

const limitArg = z
  .number()
  .int()
  .min(1)
  .max(MAX_LIMIT)
  .optional()
  .describe(`Max rows to return (1-${MAX_LIMIT}, default 25).`);
const dateArg = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional()
    .describe(`${what} (YYYY-MM-DD, Bali time).`);

/** Today's date in Bali as a SQL expression. */
const todayBali = sql`(now() AT TIME ZONE ${TZ})::date`;

const ok = <T,>(data: T): T => data;

async function rows<T = Record<string, unknown>>(query: SQL): Promise<T[]> {
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  return rowsOf<T>(await db.execute(query));
}

function like(term: string | undefined): string | null {
  const t = term?.trim();
  if (!t) return null;
  // Escape LIKE wildcards so user text is matched literally.
  return `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

interface ToolMeta {
  product: ToolProduct;
  permissions?: string[];
  surfaces?: ToolSurface[];
}

/** Product scope + required app permissions per tool (MCP uses the key scope instead). */
const META: Record<string, ToolMeta> = {
  who_am_i: { product: "both" },
  get_playbook: { product: "both" },
  list_villas: { product: "both", permissions: ["villas.read"] },
  search_bookings: { product: "mgmt", permissions: ["bookings.read"] },
  get_day_movements: { product: "mgmt", permissions: ["bookings.read"] },
  find_booking_conflicts: { product: "mgmt", permissions: ["bookings.read"] },
  list_turnovers: { product: "mgmt", permissions: ["operations.read"] },
  list_maintenance_tickets: { product: "mgmt", permissions: ["maintenance.read"] },
  list_tasks: { product: "mgmt", permissions: ["operations.read"] },
  list_owner_statements: { product: "mgmt", permissions: ["owner_statement.read"] },
  list_payouts: { product: "mgmt", permissions: ["finance.read"] },
  get_attention_list: { product: "mgmt", permissions: ["operations.read", "maintenance.read", "owner_statement.read", "finance.read"] },
  list_units: { product: "dev", permissions: ["projects.read"] },
  list_leads: { product: "dev", permissions: ["crm_tasks.read"] },
  list_payment_schedule: { product: "dev", permissions: ["finance.read"] },
  list_capital_calls: { product: "dev", permissions: ["finance.read"] },
};

const defs: AnyToolDefinition[] = [];

function tool<S extends ZodRawShape = Record<string, never>>(
  name: string,
  cfg: { title: string; description: string; inputSchema?: S },
  execute: (ctx: ToolContext, input: z.infer<z.ZodObject<S>>) => Promise<unknown>,
) {
  const meta = META[name];
  if (!meta) throw new Error(`tool ${name} has no META entry`);
  defs.push({
    name,
    title: cfg.title,
    description: cfg.description,
    inputShape: (cfg.inputSchema ?? {}) as ZodRawShape,
    product: meta.product,
    permissions: meta.permissions,
    surfaces: meta.surfaces,
    readOnly: true,
    execute: execute as ToolDefinition["execute"],
  });
}


// Org predicate for a villa alias `v` joined to its project `vp`.
// (villas have no organization_id; ownership is via the project.)

tool(
  "who_am_i",
  {
    title: "Who am I connected to",
    description:
      "Returns the organization this connector reads from, the products it uses, the API key's scopes and today's date in Bali. Call this first.",
        },
  async (ctx) => {
    const org = ctx.organizationId;
    const [o] = await rows<Record<string, unknown>>(sql`
      SELECT name, display_name, products_enabled, primary_currency, timezone
        FROM organizations WHERE id = ${org}`);
    const [d] = await rows<{ today: string }>(
      sql`SELECT ${todayBali}::text AS today`,
    );
    return ok({
      organization: o ?? null,
      scopes: ctx.principal.kind === "mcp" ? ctx.principal.scopes : undefined,
      today_bali: d?.today,
      access:
        ctx.principal.kind === "mcp" && ctx.principal.scopes.includes("mcp:draft")
          ? "read + drafts (drafts are never applied until a person approves them in the app)"
          : "read-only",
    });
  },
);

tool(
  "get_playbook",
  {
    title: "Get playbook",
    description:
      "How to use this connector: which tool answers which question and the rules for reading Arconique OS data. Topics: overview, daily-ops, owner-reporting, dev-sales.",
    inputSchema: { topic: z.enum(PLAYBOOK_TOPICS).optional() },
        },
  async (_ctx, { topic }) => ({ topic: topic ?? "overview", text: PLAYBOOKS[topic ?? "overview"] }),
);

tool(
  "list_villas",
  {
    title: "List villas",
    description:
      "Villas/units in this organization with project, status, bedrooms, management model and current nightly rate (USD).",
    inputSchema: {
      search: z.string().max(80).optional().describe("Part of the villa name or unit code."),
      limit: limitArg,
    },
        },
  async (ctx, { search, limit }) => {
    const org = ctx.organizationId;
    const s = like(search);
    const data = await rows(sql`
      SELECT v.id, v.name, v.unit_code, v.status, v.bedrooms, v.bathrooms,
             v.management_model, v.current_nightly_rate_usd::float8 AS nightly_rate_usd,
             p.name AS project
        FROM villas v
        JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${org}
         ${s ? sql`AND (v.name ILIKE ${s} OR v.unit_code ILIKE ${s})` : sql``}
       ORDER BY p.name, v.name
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, villas: data });
  },
);

tool(
  "search_bookings",
  {
    title: "Search bookings",
    description:
      "Guest bookings that overlap a date range, optionally filtered by villa name, guest name or status (confirmed, checked_in, checked_out, cancelled...). Returns guest names only, no contact details.",
    inputSchema: {
      from: dateArg("Range start, default today"),
      to: dateArg("Range end, default from + 30 days"),
      villa: z.string().max(80).optional(),
      guest: z.string().max(80).optional(),
      status: z.string().max(40).optional(),
      limit: limitArg,
    },
        },
  async (ctx, { from, to, villa, guest, status, limit }) => {
    const org = ctx.organizationId;
    const f = from ? sql`${from}::date` : todayBali;
    const t = to ? sql`${to}::date` : sql`(${f} + 30)`;
    const vl = like(villa);
    const gl = like(guest);
    const data = await rows(sql`
      SELECT b.booking_code, b.status, v.name AS villa,
             g.full_name AS guest, b.is_vip,
             b.check_in::text AS check_in, b.check_out::text AS check_out,
             b.nights, b.adults, b.children, b.currency,
             b.gross_amount::float8 AS gross_amount
        FROM bookings b
        JOIN villas v ON v.id = b.villa_id
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN guests g ON g.id = b.guest_id
       WHERE p.organization_id = ${org}
         AND b.check_in <= ${t} AND b.check_out >= ${f}
         ${vl ? sql`AND v.name ILIKE ${vl}` : sql``}
         ${gl ? sql`AND g.full_name ILIKE ${gl}` : sql``}
         ${status ? sql`AND b.status = ${status}` : sql``}
       ORDER BY b.check_in
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, bookings: data });
  },
);

tool(
  "get_day_movements",
  {
    title: "Arrivals, departures, in-house",
    description:
      "Arrivals and departures for one day (default today, Bali time) and the number of villas occupied that night.",
    inputSchema: { date: dateArg("Day to check, default today") },
        },
  async (ctx, { date }) => {
    const org = ctx.organizationId;
    const d = date ? sql`${date}::date` : todayBali;
    const base = sql`
        FROM bookings b
        JOIN villas v ON v.id = b.villa_id
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN guests g ON g.id = b.guest_id
       WHERE p.organization_id = ${org}
         AND b.status IN ('confirmed','checked_in','checked_out')`;
    const cols = sql`b.booking_code, b.status, v.name AS villa, g.full_name AS guest,
             b.is_vip, b.adults, b.children, b.nights`;
    const [arrivals, departures, inHouse, day] = await Promise.all([
      rows(sql`SELECT ${cols} ${base} AND b.check_in = ${d} ORDER BY v.name`),
      rows(sql`SELECT ${cols} ${base} AND b.check_out = ${d} ORDER BY v.name`),
      rows<{ n: number }>(
        sql`SELECT count(DISTINCT b.villa_id)::int AS n ${base} AND b.check_in <= ${d} AND b.check_out > ${d}`,
      ),
      rows<{ d: string }>(sql`SELECT ${d}::text AS d`),
    ]);
    return ok({
      date: day[0]?.d,
      arrivals,
      departures,
      villas_occupied_tonight: inHouse[0]?.n ?? 0,
    });
  },
);

tool(
  "find_booking_conflicts",
  {
    title: "Find double-bookings",
    description:
      "Pairs of active bookings for the same villa whose dates overlap, from a start date (default today) for 180 days.",
    inputSchema: { from: dateArg("Start date, default today") },
        },
  async (ctx, { from }) => {
    const org = ctx.organizationId;
    const f = from ? sql`${from}::date` : todayBali;
    const data = await rows(sql`
      SELECT v.name AS villa,
             a.booking_code AS booking_a, a.check_in::text AS a_check_in, a.check_out::text AS a_check_out,
             b.booking_code AS booking_b, b.check_in::text AS b_check_in, b.check_out::text AS b_check_out
        FROM bookings a
        JOIN bookings b ON b.villa_id = a.villa_id AND a.id < b.id
                       AND a.check_in < b.check_out AND b.check_in < a.check_out
        JOIN villas v ON v.id = a.villa_id
        JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${org}
         AND a.status IN ('confirmed','checked_in')
         AND b.status IN ('confirmed','checked_in')
         AND a.check_out >= ${f} AND a.check_in <= ${f} + 180
       ORDER BY a.check_in
       LIMIT 50`);
    return ok({ count: data.length, conflicts: data });
  },
);

tool(
  "list_turnovers",
  {
    title: "List turnovers (cleans)",
    description:
      "Villa turnovers between check-out and next check-in for a date range (default today), with status and assigned cleaner.",
    inputSchema: {
      from: dateArg("Start date, default today"),
      to: dateArg("End date, default same as from"),
      status: z.string().max(40).optional().describe("todo, in-progress, done..."),
      limit: limitArg,
    },
        },
  async (ctx, { from, to, status, limit }) => {
    const org = ctx.organizationId;
    const f = from ? sql`${from}::date` : todayBali;
    const t = to ? sql`${to}::date` : f;
    const data = await rows(sql`
      SELECT t.turnover_date::text AS date, t.status, t.badge, v.name AS villa,
             u.full_name AS assignee,
             t.started_at, t.completed_at
        FROM turnovers t
        JOIN villas v ON v.id = t.villa_id
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN app_users u ON u.id = t.assignee_user_id
       WHERE p.organization_id = ${org}
         AND t.turnover_date BETWEEN ${f} AND ${t}
         ${status ? sql`AND t.status = ${status}` : sql``}
       ORDER BY t.turnover_date, v.name
       LIMIT ${limit ?? 50}`);
    return ok({ count: data.length, turnovers: data });
  },
);

// Maintenance tickets have no organization_id: anchor via villa→project or project.
const ticketOrg = (org: string) => sql`COALESCE(vp.organization_id, tp.organization_id) = ${org}`;
const ticketJoins = sql`
        LEFT JOIN villas v ON v.id = m.villa_id
        LEFT JOIN projects vp ON vp.id = v.project_id
        LEFT JOIN projects tp ON tp.id = m.project_id`;

tool(
  "list_maintenance_tickets",
  {
    title: "List maintenance tickets",
    description:
      "Maintenance tickets. Default: open ones (not resolved/closed/cancelled), most severe first. Severity p0 emergency, p1 urgent, p2 normal, p3 low.",
    inputSchema: {
      state: z.enum(["open", "all"]).optional(),
      severity: z.enum(["p0", "p1", "p2", "p3"]).optional(),
      limit: limitArg,
    },
        },
  async (ctx, { state, severity, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT m.ticket_code, m.title, left(m.description, 300) AS description,
             m.issue_category, m.severity, m.status,
             v.name AS villa, m.reported_at, m.resolved_at,
             m.owner_chargeable, m.currency,
             (m.estimated_cost_minor / 100.0)::float8 AS estimated_cost
        FROM maintenance_tickets m
        ${ticketJoins}
       WHERE ${ticketOrg(org)}
         ${state === "all" ? sql`` : sql`AND m.status NOT IN ('resolved','closed','cancelled')`}
         ${severity ? sql`AND m.severity = ${severity}` : sql``}
       ORDER BY m.severity, m.reported_at DESC
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, tickets: data });
  },
);

// operation_tasks.organization_id is nullable; fall back to villa/project.
const taskOrg = (org: string) => sql`COALESCE(t.organization_id, vp.organization_id, tp.organization_id) = ${org}`;
const taskJoins = sql`
        LEFT JOIN villas v ON v.id = t.villa_id
        LEFT JOIN projects vp ON vp.id = v.project_id
        LEFT JOIN projects tp ON tp.id = t.project_id
        LEFT JOIN app_users u ON u.id = t.assigned_to`;

tool(
  "list_tasks",
  {
    title: "List operations tasks",
    description:
      "Operations tasks. state=open (default): not completed/cancelled; overdue: open and past due; all.",
    inputSchema: {
      state: z.enum(["open", "overdue", "all"]).optional(),
      limit: limitArg,
    },
        },
  async (ctx, { state, limit }) => {
    const org = ctx.organizationId;
    const st = state ?? "open";
    const open = sql`t.status NOT IN ('completed','cancelled')`;
    const data = await rows(sql`
      SELECT t.task_code, t.title, t.category, t.priority, t.status,
             v.name AS villa, u.full_name AS assigned_to,
             t.due_at, t.scheduled_for, t.completed_at
        FROM operation_tasks t
        ${taskJoins}
       WHERE ${taskOrg(org)}
         ${st === "all" ? sql`` : sql`AND ${open}`}
         ${st === "overdue" ? sql`AND t.due_at < now()` : sql``}
       ORDER BY t.due_at NULLS LAST
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, tasks: data });
  },
);

// owner_statements.organization_id is nullable on older rows.
const stmtOrg = (org: string) => sql`COALESCE(s.organization_id, vp.organization_id, sp.organization_id) = ${org}`;
const stmtJoins = sql`
        LEFT JOIN villas v ON v.id = s.villa_id
        LEFT JOIN projects vp ON vp.id = v.project_id
        LEFT JOIN projects sp ON sp.id = s.project_id
        LEFT JOIN owners o ON o.id = s.owner_id`;

tool(
  "list_owner_statements",
  {
    title: "List owner statements",
    description:
      "Monthly owner statements: gross revenue, fees, expenses, net payout (in the statement currency), status and the owner's response (pending, viewed, acknowledged, disputed).",
    inputSchema: {
      month: z
        .string()
        .regex(/^\d{4}-\d{2}$/, "Use YYYY-MM")
        .optional()
        .describe("Statement month, YYYY-MM."),
      status: z.string().max(40).optional(),
      owner_state: z.string().max(40).optional(),
      limit: limitArg,
    },
        },
  async (ctx, { month, status, owner_state, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT s.statement_code, o.display_name AS owner, v.name AS villa,
             s.period_month::text AS month, s.status, s.owner_state, s.currency,
             (s.gross_revenue_minor / 100.0)::float8 AS gross_revenue,
             (s.total_fees_minor / 100.0)::float8 AS total_fees,
             (s.total_expenses_minor / 100.0)::float8 AS total_expenses,
             (s.management_fee_minor / 100.0)::float8 AS management_fee,
             (s.net_payout_minor / 100.0)::float8 AS net_payout,
             s.occupancy_rate::float8 AS occupancy_rate,
             s.issued_at, s.owner_disputed_at
        FROM owner_statements s
        ${stmtJoins}
       WHERE ${stmtOrg(org)}
         ${month ? sql`AND s.period_month = (${month} || '-01')::date` : sql``}
         ${status ? sql`AND s.status = ${status}` : sql``}
         ${owner_state ? sql`AND s.owner_state = ${owner_state}` : sql``}
       ORDER BY s.period_month DESC NULLS LAST, o.display_name
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, statements: data });
  },
);

tool(
  "list_payouts",
  {
    title: "List owner payouts",
    description:
      "Payout lines to owners with amount, currency, status (pending, scheduled, paid...) and dates. Payments are marked paid manually; there is no online payment.",
    inputSchema: { status: z.string().max(40).optional(), limit: limitArg },
        },
  async (ctx, { status, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT o.display_name AS owner, pl.status, pl.currency,
             (pl.amount_minor / 100.0)::float8 AS amount,
             pl.scheduled_for, pl.paid_at, pl.reference
        FROM payout_lines pl
        JOIN owners o ON o.id = pl.owner_id
       WHERE COALESCE(pl.organization_id, o.organization_id) = ${org}
         ${status ? sql`AND pl.status = ${status}` : sql``}
       ORDER BY pl.created_at DESC
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, payouts: data });
  },
);

tool(
  "get_attention_list",
  {
    title: "What needs attention",
    description:
      "One-call morning brief: emergency/urgent open tickets, overdue tasks, today's unassigned turnovers, upcoming double-bookings, disputed owner statements and overdue buyer instalments.",
        },
  async (ctx) => {
    const org = ctx.organizationId;
    const [urgentTickets, overdueTasks, unassignedTurnovers, conflicts, disputed, overdueInstalments] =
      await Promise.all([
        rows(sql`
          SELECT m.ticket_code, m.title, m.severity, m.status, v.name AS villa, m.reported_at
            FROM maintenance_tickets m ${ticketJoins}
           WHERE ${ticketOrg(org)} AND m.severity IN ('p0','p1')
             AND m.status NOT IN ('resolved','closed','cancelled')
           ORDER BY m.severity, m.reported_at LIMIT 10`),
        rows(sql`
          SELECT t.task_code, t.title, t.priority, v.name AS villa, u.full_name AS assigned_to, t.due_at
            FROM operation_tasks t ${taskJoins}
           WHERE ${taskOrg(org)} AND t.status NOT IN ('completed','cancelled') AND t.due_at < now()
           ORDER BY t.due_at LIMIT 10`),
        rows(sql`
          SELECT v.name AS villa, t.status, t.badge
            FROM turnovers t
            JOIN villas v ON v.id = t.villa_id
            JOIN projects p ON p.id = v.project_id
           WHERE p.organization_id = ${org} AND t.turnover_date = ${todayBali}
             AND t.assignee_user_id IS NULL AND t.status <> 'done'
           ORDER BY v.name LIMIT 20`),
        rows(sql`
          SELECT v.name AS villa, a.booking_code AS booking_a, b.booking_code AS booking_b,
                 GREATEST(a.check_in, b.check_in)::text AS overlap_from
            FROM bookings a
            JOIN bookings b ON b.villa_id = a.villa_id AND a.id < b.id
                           AND a.check_in < b.check_out AND b.check_in < a.check_out
            JOIN villas v ON v.id = a.villa_id
            JOIN projects p ON p.id = v.project_id
           WHERE p.organization_id = ${org}
             AND a.status IN ('confirmed','checked_in') AND b.status IN ('confirmed','checked_in')
             AND a.check_out >= ${todayBali} AND a.check_in <= ${todayBali} + 90
           LIMIT 10`),
        rows(sql`
          SELECT s.statement_code, o.display_name AS owner, s.period_month::text AS month,
                 s.dispute_reason_kind, s.owner_disputed_at
            FROM owner_statements s ${stmtJoins}
           WHERE ${stmtOrg(org)} AND s.owner_state = 'disputed'
           ORDER BY s.owner_disputed_at DESC LIMIT 10`),
        rows(sql`
          SELECT m.name AS milestone, c.full_name AS buyer, v.name AS unit,
                 m.expected_due_date::text AS due_date,
                 ((m.expected_amount_usd_minor - COALESCE(m.paid_amount_usd_minor,0)) / 100.0)::float8 AS outstanding_usd
            FROM contract_milestones m
            JOIN contract_groups g ON g.id = m.contract_group_id
            LEFT JOIN contacts c ON c.id = g.contact_id
            LEFT JOIN villas v ON v.id = g.villa_id
           WHERE m.organization_id = ${org}
             AND m.status NOT IN ('paid','cancelled','waived')
             AND m.expected_due_date < ${todayBali}
           ORDER BY m.expected_due_date LIMIT 10`),
      ]);
    return ok({
      urgent_tickets: urgentTickets,
      overdue_tasks: overdueTasks,
      unassigned_turnovers_today: unassignedTurnovers,
      double_bookings_next_90_days: conflicts,
      disputed_owner_statements: disputed,
      overdue_buyer_instalments: overdueInstalments,
    });
  },
);

// ── Development OS ──────────────────────────────────────────────────────

tool(
  "list_units",
  {
    title: "Unit board (development sales)",
    description:
      "Every unit with its project, build status, latest reservation status and latest sale-contract status and value (USD). Use for 'what is still available' questions.",
    inputSchema: {
      project: z.string().max(80).optional().describe("Part of the project name."),
      limit: limitArg,
    },
        },
  async (ctx, { project, limit }) => {
    const org = ctx.organizationId;
    const pl = like(project);
    const data = await rows(sql`
      SELECT p.name AS project, v.name AS unit, v.unit_code, v.status AS unit_status,
             v.bedrooms, r.status AS reservation_status, r.expires_at AS reservation_expires_at,
             g.status AS contract_status,
             (g.total_contract_value_usd_minor / 100.0)::float8 AS contract_value_usd
        FROM villas v
        JOIN projects p ON p.id = v.project_id
        LEFT JOIN LATERAL (
          SELECT status, expires_at FROM reservations
           WHERE villa_id = v.id ORDER BY created_at DESC LIMIT 1) r ON true
        LEFT JOIN LATERAL (
          SELECT status, total_contract_value_usd_minor FROM contract_groups
           WHERE villa_id = v.id AND organization_id = ${org}
           ORDER BY created_at DESC LIMIT 1) g ON true
       WHERE p.organization_id = ${org}
         ${pl ? sql`AND p.name ILIKE ${pl}` : sql``}
       ORDER BY p.name, v.unit_code NULLS LAST, v.name
       LIMIT ${limit ?? 50}`);
    return ok({ count: data.length, units: data });
  },
);

tool(
  "list_leads",
  {
    title: "List buyer leads",
    description:
      "Sales leads by lifecycle stage (lead, qualified, opportunity, customer...) with project, source and estimated value. Names only, no contact details.",
    inputSchema: {
      stage: z.string().max(40).optional().describe("lifecycle_status to filter on."),
      limit: limitArg,
    },
        },
  async (ctx, { stage, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT l.lead_code, c.full_name AS name, l.lifecycle_status AS stage,
             p.name AS project, l.lead_source_key AS source, l.currency,
             (l.estimated_value_minor / 100.0)::float8 AS estimated_value,
             l.lifecycle_status_changed_at, l.created_at
        FROM leads l
        LEFT JOIN contacts c ON c.id = l.contact_id
        LEFT JOIN projects p ON p.id = l.project_id
       WHERE l.organization_id = ${org}
         ${stage ? sql`AND l.lifecycle_status = ${stage}` : sql``}
       ORDER BY l.updated_at DESC
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, leads: data });
  },
);

tool(
  "list_payment_schedule",
  {
    title: "Buyer payment schedule",
    description:
      "Buyer instalment milestones from sale contracts: expected amount and due date, amount paid, status. overdue_only=true gives the collections list.",
    inputSchema: {
      overdue_only: z.boolean().optional(),
      limit: limitArg,
    },
        },
  async (ctx, { overdue_only, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT c.full_name AS buyer, v.name AS unit, m.sequence, m.name AS milestone,
             m.status, m.expected_due_date::text AS due_date,
             (m.expected_amount_usd_minor / 100.0)::float8 AS expected_usd,
             (COALESCE(m.paid_amount_usd_minor,0) / 100.0)::float8 AS paid_usd,
             m.paid_at
        FROM contract_milestones m
        JOIN contract_groups g ON g.id = m.contract_group_id
        LEFT JOIN contacts c ON c.id = g.contact_id
        LEFT JOIN villas v ON v.id = g.villa_id
       WHERE m.organization_id = ${org}
         ${
           overdue_only
             ? sql`AND m.status NOT IN ('paid','cancelled','waived') AND m.expected_due_date < ${todayBali}`
             : sql``
         }
       ORDER BY m.expected_due_date NULLS LAST, m.sequence
       LIMIT ${limit ?? 50}`);
    return ok({ count: data.length, milestones: data });
  },
);

tool(
  "list_capital_calls",
  {
    title: "List investor capital calls",
    description:
      "Capital calls issued to project investors: reference, project, total (USD), issue and due dates, status.",
    inputSchema: { status: z.string().max(40).optional(), limit: limitArg },
        },
  async (ctx, { status, limit }) => {
    const org = ctx.organizationId;
    const data = await rows(sql`
      SELECT cc.ref, p.name AS project, cc.kind, cc.status,
             cc.total_usd::float8 AS total_usd, cc.issued_at, cc.due_at
        FROM capital_calls cc
        JOIN projects p ON p.id = cc.project_id
       WHERE cc.organization_id = ${org}
         ${status ? sql`AND cc.status = ${status}` : sql``}
       ORDER BY cc.due_at DESC
       LIMIT ${limit ?? 25}`);
    return ok({ count: data.length, capital_calls: data });
  },
);

// ── Daily-digest tools (scheduled agents; formerly src/lib/agents/tools/**) ──
// They take a date and read via org-scoped cabinet readers.
const digestDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be ISO YYYY-MM-DD")
  .describe("ISO date in YYYY-MM-DD format. Use yesterday's date in the user's local timezone.");

function digestTool(
  name: string,
  product: ToolProduct,
  permissions: string[],
  description: string,
  reader: (a: { orgId: string; date: string }) => Promise<unknown>,
) {
  defs.push({
    name,
    title: name,
    description,
    inputShape: { date: digestDate },
    product,
    permissions,
    surfaces: ["app"],
    readOnly: true,
    execute: (ctx, input) => reader({ orgId: ctx.organizationId, date: input.date as string }),
  });
}
digestTool(
  "get_bookings_for_date",
  "mgmt",
  ["bookings.read"],
  "Retrieves bookings activity for a specific date. Returns counts for check-ins, check-outs, new reservations, cancellations, plus a top-3 sample of notable arrivals (largest gross revenue). Use this once per digest to summarize the day's booking activity.",
  getBookingsActivityForDate,
);

digestTool(
  "get_financial_activity_for_date",
  "mgmt",
  ["finance.read"],
  "Retrieves the day's financial pulse — booking revenue created on the date, owner statements approved/sent, and the current payout queue depth. Use this once per digest to summarize money flow.",
  getFinancialActivityForDate,
);

digestTool(
  "get_operational_incidents_for_date",
  "mgmt",
  ["operations.read", "maintenance.read"],
  "Retrieves operational incidents logged on a specific date — maintenance tickets opened/resolved, currently-open high-severity tickets, new service requests, plus a top-3 sample of the most urgent new tickets. Use this once per digest to surface 'what needs attention'.",
  getOperationalIncidentsForDate,
);

digestTool(
  "get_site_reports_for_date",
  "dev",
  ["projects.read"],
  "Retrieves construction site reports submitted on a specific date: total reports, distinct active projects, total workers present, plus a top-3 sample with weather, reporter role, and a 300-char summary excerpt. Use this once per digest to pull qualitative progress notes.",
  getSiteReportsActivityForDate,
);

digestTool(
  "get_construction_expenses_for_date",
  "dev",
  ["finance.read"],
  "Retrieves construction expenses logged on a specific date: outflow count + sum (USD minor), inflow count + sum, count of large outflows (≥90th percentile vs trailing 30 days), and a top-3 sample of outflows with counterparty + description. Use this once per digest to summarize budget activity + flag anomalies.",
  getConstructionExpensesForDate,
);

digestTool(
  "get_milestone_changes_for_date",
  "dev",
  ["projects.read"],
  "Retrieves project milestone transitions on a specific date: work packages completed/started, project phases entered/completed, plus a top-6 sample with project context. Use this once per digest to surface phase transitions and work-package completions.",
  getMilestoneChangesForDate,
);



export const TOOL_DEFINITIONS: ReadonlyArray<AnyToolDefinition> = defs;
