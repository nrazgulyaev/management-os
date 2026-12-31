import "server-only";

import { and, eq, gte, lte, inArray, lt, gt, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, rowsOf, type DB } from "@/lib/db/client";
import {
  expenseAllocations,
  expenseLines,
  feeLines,
  managementFeeLines,
  managementFeeRules,
  ownerStatements,
  reserveMovements,
  revenueLines,
  statementLines,
  statementPeriods,
  taxLines,
} from "@/lib/db/schema/finance";
import { bookings } from "@/lib/db/schema/bookings";
import { villas, projects } from "@/lib/db/schema/projects";
import { owners, ownershipShares } from "@/lib/db/schema/ownership";
import { recordAuditEvent } from "@/features/audit/services";
import { calculateRoomMetrics, nightsForBooking } from "./calculations";
import {
  allocateBySharePercent,
  type ShareAllocation,
  type ShareInput,
} from "./allocation";
import { formatMoneyMinor, percentOfMinor } from "@/lib/money";
import {
  computeStatementNet,
  assertStatementLinesMatchNet,
  formulaDeductionMagnitudeMinor,
} from "./statement-net-pure";
import { getStatementSettings } from "./statement-settings";
import { resolveOwnerCommissionAsOf } from "@/features/owners/commission-rates";
import { ownerPaysTax, ownerRules } from "@/features/owner-taxes/queries";
import { rulesOf, taxOf } from "@/features/owner-taxes/pure";
import { billedLines, inCurrency, notInServiceCharge } from "@/features/service-charge/statement";
import { feeBaseMinor, isOwningCost, nightShares, partOfCost, partOfStay } from "@/features/villa-pools/pure";
import { ownStays } from "@/features/service-charge/cleanings";
import { FAR, memberships, postPoolExtras } from "@/features/villa-pools/queries";
import { requireOrgId } from "@/features/auth/require-org";
import { salariesAsOneLine } from "./salary-line-pure";
import { resolveOrCreatePeriod } from "./statement-generation";
import { ownedRow, orgOfProject, orgOfVilla } from "@/lib/tenancy/row-owner";
import { ownerOwnedByOrg } from "@/features/owners/owner-scope";

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

export type GenerateInput = {
  ownerId: string;
  periodId: string;
  /** Restrict to a single villa for individual / hybrid scenarios. */
  villaId?: string | null;
  /** Restrict pool calculation to a single project. */
  projectId?: string | null;
  /** Statement currency. Default USD. */
  currency?: string;
  actorUserId?: string | null;
  /**
   * TENANCY (write-flow audit): the caller's organization. Stamped on the
   * owner_statements row so the lifecycle actions (setStatementStatusAction)
   * — which org-filter their lookup — can actually find the statement. A
   * statement created without this is invisible to Issue/Approve/Mark-paid.
   */
  organizationId: string;
  /**
   * Recalculate a voided statement into a fresh draft. Only a person asks for this;
   * the monthly job must not bring back a statement somebody voided on purpose.
   */
  replaceVoided?: boolean;
  /**
   * The same computation for the rows dated up to `through`, written nowhere. Figures
   * for part of a month are differences of two such runs, so the parts add up to the
   * statement to the last minor unit. `fxUsdToIdr` keeps both runs on one rate.
   */
  preview?: { periodStart: string; periodEnd: string; through: string; fxUsdToIdr: number };
};

/** What the voided version left behind: nobody has issued, sent or acknowledged the new one. */
const REGENERATED_AFTER_VOID = {
  issuedAt: null,
  approvedAt: null,
  sentAt: null,
  sentToEmail: null,
  pdfUrl: null,
  contentHash: null,
  ownerState: "pending",
  ownerViewedAt: null,
  ownerAckedAt: null,
  ownerDisputedAt: null,
  autoAckAt: null,
  disputeNotes: null,
  disputeReasonKind: null,
} as const;

export type GenerateOutput =
  | {
      ok: true;
      statementId: string;
      statementCode: string;
      created: boolean;
      /** Only of a preview. */
      totals?: { grossRevenueMinor: bigint; netPayoutMinor: bigint; currency: string };
    }
  | { ok: false; reason: string };

/**
 * Pinned fallback USD→IDR rate, mirroring statement-generation.ts. Only used
 * when the live fx-service is unconfigured or rate-limited. Snapshotted onto
 * the statement row so net_to_owner_usd_minor stays stable across re-renders.
 */
const FX_USD_TO_IDR_FALLBACK = 15_800;

/**
 * Deterministic owner-statement generator.
 *
 * - Loads ownership_shares active during [period_start, period_end].
 * - Picks the management model for this owner inside the period:
 *     * any villa-direct share with the share's `model` → "individual" or "hybrid"
 *     * pool-only shares → "pooled"
 *     * mix → "hybrid" (villa lines weighted by villa share, shared costs by pool share)
 * - Pulls revenue / fee / expense / tax / reserve / management-fee rows for the
 *   relevant scope and period.
 * - Allocates by share percent.
 * - Creates or updates a draft owner_statement plus its statement_lines.
 * - Refuses to overwrite a statement in `issued | approved | paid` unless caller
 *   voids it first.
 */
export async function generateOwnerStatement(input: GenerateInput): Promise<GenerateOutput> {
  const db = getDb();
  if (!db) return { ok: false, reason: "db_missing" };

  const [period] = input.preview
    ? [{ ...input.preview, label: "" }]
    : await db
        .select()
        .from(statementPeriods)
        .where(and(eq(statementPeriods.id, input.periodId), eq(statementPeriods.organizationId, input.organizationId)))
        .limit(1);
  if (!period) return { ok: false, reason: "period_not_found" };

  // TENANCY (write-flow IDOR): the owner is the tenant boundary for a
  // statement. owners.organizationId is a nullable backfill column (migration
  // 0173): NULL = pre-threading row (allowed); set-but-mismatched = a foreign
  // org's owner → reject with the same opaque reason as "not found" so the two
  // cases are indistinguishable to a probing caller.
  const [owner] = await db
    .select()
    .from(owners)
    .where(and(eq(owners.id, input.ownerId), ownerOwnedByOrg(input.organizationId)))
    .limit(1);
  if (!owner) {
    return { ok: false, reason: "owner_not_found" };
  }

  // -----------------------------------------------------------------
  // 1) Resolve ownership shares active during the period
  // -----------------------------------------------------------------
  const periodStart = period.periodStart;
  const periodEnd = period.periodEnd;
  /** The last date whose rows count. */
  const upTo = input.preview?.through ?? periodEnd;

  // TENANCY/VISIBILITY: the owner-portal statements list filters
  // `period_month IS NOT NULL` (and orders by it), so a statement created
  // without it is INVISIBLE to the owner. The sibling generator
  // (statement-generation.ts) stores a first-of-month date anchor; mirror
  // that here by truncating the period's start date to its first-of-month.
  const periodMonth = `${periodStart.slice(0, 7)}-01`;

  const sharesRaw = await db
    .select({
      s: ownershipShares,
      villaCode: villas.unitCode,
      projectName: projects.name,
    })
    .from(ownershipShares)
    .leftJoin(villas, eq(villas.id, ownershipShares.villaId))
    .leftJoin(projects, eq(projects.id, ownershipShares.projectId))
    .where(
      and(
        eq(ownershipShares.ownerId, input.ownerId),
        lte(ownershipShares.startsOn, periodEnd),
        or(
          and(eq(ownershipShares.status, "active"), or(isNull(ownershipShares.endsOn), gte(ownershipShares.endsOn, periodStart))),
          // A villa sold since: months its last owner held to the end are still theirs.
          and(eq(ownershipShares.status, "ended"), isNotNull(ownershipShares.villaId), gte(ownershipShares.endsOn, periodEnd)),
        ),
        // TENANCY: an unstamped share counts for the company that owns its
        // villa / project, so legacy statements still compute.
        ownedRow(
          ownershipShares.organizationId,
          input.organizationId,
          orgOfVilla(ownershipShares.villaId),
          orgOfProject(ownershipShares.projectId),
        ),
      ),
    );

  if (sharesRaw.length === 0) {
    return { ok: false, reason: "no_active_shares" };
  }

  // Filter shares by optional villa/project scope.
  const shares = sharesRaw.filter((row) => {
    if (input.villaId && row.s.villaId !== input.villaId) return false;
    if (input.projectId && row.s.projectId !== input.projectId) return false;
    return true;
  });

  if (shares.length === 0) {
    return { ok: false, reason: "no_shares_in_scope" };
  }

  const villaShares = shares.filter((s) => s.s.villaId);
  const poolShares = shares.filter((s) => !s.s.villaId && s.s.projectId);

  const managementModel: "individual" | "pooled" | "hybrid" =
    villaShares.length > 0 && poolShares.length > 0
      ? "hybrid"
      : villaShares.length > 0
        ? villaShares[0].s.model === "hybrid"
          ? "hybrid"
          : "individual"
        : "pooled";

  // Choose the dominant villa / project for header purposes.
  const headlineVillaId = villaShares[0]?.s.villaId ?? null;
  const headlineProjectId =
    poolShares[0]?.s.projectId ??
    (villaShares[0]?.s.projectId ?? null);

  // STATEMENT-SETTINGS — per-SCOPE config for what the statement includes and
  // how tax/reserve/mgmt/revenue are computed (org_statement_settings + custom
  // deductions, migrations 0182/0183). Org-scoped via requireOrgId() inside
  // getStatementSettings; resolves owner > project > org-default precedence so a
  // per-owner / per-project override applies. The scope projectId falls back to
  // the headline project so a project-level override still matches a villa-only
  // owner. Returns DEFAULTS (all includes true, tax/reserve/mgmt='ledger',
  // revenue from the ledger) when no row exists → an org WITHOUT a settings row
  // behaves EXACTLY as today.
  // The monthly run, "generate all" and a single statement all resolve them here, so
  // what is saved on the Statement settings page is what every statement uses.
  const resolvedSettings = await getStatementSettings({
    ownerId: input.ownerId,
    projectId: input.projectId ?? headlineProjectId,
  });
  // The owner's own percentage (the one in force on the first day of the period, mig 0202)
  // wins over the default in the settings.
  let settings = resolvedSettings;
  if (resolvedSettings.mgmtMode === "formula") {
    const ownerFraction = await resolveOwnerCommissionAsOf(
      db,
      input.organizationId,
      input.ownerId,
      String(periodStart).slice(0, 10),
    );
    if (ownerFraction !== null) settings = { ...resolvedSettings, mgmtPct: ownerFraction * 100 };
  }

  // Currency: explicit input precedence (callers may force a currency), else the
  // org's configured statement currency. Figures worked out from bookings are always
  // rupiah (see toIdrMinor below), whatever currency was asked for.
  const currency = settings.revenueSource === "bookings" ? "IDR" : (input.currency ?? settings.statementCurrency);

  // REVENUE_SOURCE (cron-convergence capability): 'ledger' (default) reads posted
  // revenue_lines as today. 'bookings' derives gross from the period's bookings
  // (gross_amount + channel_fee_amount, FX→IDR minor) AND reads opex/capex/cogs
  // from dev_transactions — reproducing the FORMULA generator's inputs.
  const revenueFromBookings = settings.revenueSource === "bookings";

  // FX snapshot — resolved ONCE here (not lazily after line-building) because the
  // bookings/dev_transactions ports below convert USD→IDR minor at this rate,
  // exactly like statement-generation.ts. getUsdToIdr() with the pinned 15,800
  // fallback. The net-to-owner-USD conversion in section 3b reuses this value.
  const { getUsdToIdr } = await import("@/features/integrations/fx-service");
  const fxUsdToIdr =
    input.preview?.fxUsdToIdr ??
    ((await getUsdToIdr().catch(() => FX_USD_TO_IDR_FALLBACK)) || FX_USD_TO_IDR_FALLBACK);

  // -----------------------------------------------------------------
  // 2) Pull source rows for the period
  // -----------------------------------------------------------------
  const villaIds = villaShares.map((s) => s.s.villaId!).filter(Boolean) as string[];
  const projectIds = [...new Set(poolShares.map((s) => s.s.projectId!).filter(Boolean))] as string[];

  // Revenue: villa-attributed posted rows in period. Pool-only owners (no villa)
  // get their share of project revenue (via villas in the project).
  // REVENUE_SOURCE='bookings': skip the ledger revenue_lines entirely — gross is
  // derived from bookings below (the channel fee becomes the only fee line), so
  // reading revenue_lines here would DOUBLE-COUNT.
  // CURRENCY (mixed-currency sum bug): the LEDGER source pulls feed straight into
  // single-number running totals (grossRevenueMinor, totalFeesMinor, …) that are
  // later combined into the statement net IN THE STATEMENT CURRENCY. A villa with
  // lines in more than one currency (e.g. USD + IDR) would otherwise be summed as
  // raw minor units across currencies — adding 100 USD-minor to 100 IDR-minor as
  // if equal. Filter every ledger pull to the statement `currency` so only
  // matching-currency rows are summed. The single-currency happy path is
  // unchanged (its rows all match `currency`).
  const revVilla = !revenueFromBookings && villaIds.length
    ? await db
        .select()
        .from(revenueLines)
        .where(
          and(
            eq(revenueLines.status, "posted"),
            eq(revenueLines.currency, currency),
            inArray(revenueLines.villaId, villaIds),
            gte(revenueLines.serviceDate, periodStart),
            lte(revenueLines.serviceDate, upTo),
          ),
        )
    : [];

  const revPool = !revenueFromBookings && projectIds.length
    ? await db
        .select()
        .from(revenueLines)
        .where(
          and(
            eq(revenueLines.status, "posted"),
            eq(revenueLines.currency, currency),
            inArray(revenueLines.projectId, projectIds),
            gte(revenueLines.serviceDate, periodStart),
            lte(revenueLines.serviceDate, upTo),
          ),
        )
    : [];

  // STATEMENT-SETTINGS: include_fees=false → skip pulling/emitting fee lines.
  // REVENUE_SOURCE='bookings': fee_lines are NOT read — the only fee is the
  // booking channel commission, emitted from the bookings port below.
  const feesVilla = settings.includeFees && !revenueFromBookings && villaIds.length
    ? await db
        .select()
        .from(feeLines)
        .where(
          and(
            eq(feeLines.status, "posted"),
            eq(feeLines.currency, currency),
            inArray(feeLines.villaId, villaIds),
            gte(feeLines.feeDate, periodStart),
            lte(feeLines.feeDate, upTo),
          ),
        )
    : [];

  const feesPool = settings.includeFees && !revenueFromBookings && projectIds.length
    ? await db
        .select()
        .from(feeLines)
        .where(
          and(
            eq(feeLines.status, "posted"),
            eq(feeLines.currency, currency),
            inArray(feeLines.projectId, projectIds),
            gte(feeLines.feeDate, periodStart),
            lte(feeLines.feeDate, upTo),
          ),
        )
    : [];

  // STATEMENT-SETTINGS: include_expenses=false → skip pulling/emitting expense
  // lines AND their materialised expense_allocations (built in the loops below,
  // which become no-ops when these arrays are empty).
  // REVENUE_SOURCE='bookings': the ledger expense_lines are NOT read — expenses
  // come from dev_transactions (loadVillaExpenses port) instead, reproducing the
  // formula generator's expense inputs.
  const expVilla = settings.includeExpenses && !revenueFromBookings && villaIds.length
    ? await db
        .select()
        .from(expenseLines)
        .where(
          and(
            eq(expenseLines.status, "posted"),
            eq(expenseLines.currency, currency),
            inArray(expenseLines.villaId, villaIds),
            gte(expenseLines.expenseDate, periodStart),
            lte(expenseLines.expenseDate, upTo),
            eq(expenseLines.ownerChargeable, true),
            notInServiceCharge(),
          ),
        )
    : [];

  const expPoolShared = settings.includeExpenses && !revenueFromBookings && projectIds.length
    ? await db
        .select()
        .from(expenseLines)
        .where(
          and(
            eq(expenseLines.status, "posted"),
            eq(expenseLines.currency, currency),
            inArray(expenseLines.projectId, projectIds),
            gte(expenseLines.expenseDate, periodStart),
            lte(expenseLines.expenseDate, upTo),
            eq(expenseLines.allocationScope, "project_pool"),
            eq(expenseLines.ownerChargeable, true),
            notInServiceCharge(),
          ),
        )
    : [];

  // STATEMENT-SETTINGS: only read posted tax_lines in 'ledger' mode. 'off' emits
  // no tax; 'formula' computes the tax from gross below (NOT from the ledger).
  const taxesVilla = settings.taxMode === "ledger" && villaIds.length
    ? await db
        .select()
        .from(taxLines)
        .where(
          and(
            eq(taxLines.status, "posted"),
            eq(taxLines.currency, currency),
            inArray(taxLines.villaId, villaIds),
            gte(taxLines.taxDate, periodStart),
            lte(taxLines.taxDate, upTo),
          ),
        )
    : [];

  // STATEMENT-SETTINGS: only read posted reserve_movements in 'ledger' mode.
  const reservesVilla = settings.reserveMode === "ledger" && villaIds.length
    ? await db
        .select()
        .from(reserveMovements)
        .where(
          and(
            eq(reserveMovements.status, "posted"),
            eq(reserveMovements.currency, currency),
            inArray(reserveMovements.villaId, villaIds),
            gte(reserveMovements.movementDate, periodStart),
            lte(reserveMovements.movementDate, upTo),
          ),
        )
    : [];

  // STATEMENT-SETTINGS: management fee is gated by include_management_fee (a hard
  // off switch — false ALWAYS wins) AND mgmtMode. The LEDGER path (recorded
  // mgmt-fee lines + the synthetic-rule fallback below) runs only when
  // mgmtMode==='ledger'; 'off' suppresses the fee; 'formula' computes it from
  // gross in a dedicated block (after the deduction totals are known).
  const mgmtLedger = settings.includeManagementFee && settings.mgmtMode === "ledger";
  const mgmtVilla = mgmtLedger && villaIds.length
    ? await db
        .select()
        .from(managementFeeLines)
        .where(
          and(
            eq(managementFeeLines.status, "posted"),
            eq(managementFeeLines.currency, currency),
            inArray(managementFeeLines.villaId, villaIds),
            gte(managementFeeLines.feeDate, periodStart),
            lte(managementFeeLines.feeDate, upTo),
          ),
        )
    : [];

  // -----------------------------------------------------------------
  // 3) Allocation
  // -----------------------------------------------------------------
  function shareForVilla(villaId: string): ShareInput | null {
    const s = villaShares.find((v) => v.s.villaId === villaId);
    if (!s) return null;
    return {
      ownerId: s.s.ownerId,
      ownershipShareId: s.s.id,
      sharePercent: Number(s.s.sharePercent),
    };
  }

  function shareForProject(projectId: string): ShareInput | null {
    const s = poolShares.find((p) => p.s.projectId === projectId);
    if (!s) return null;
    return {
      ownerId: s.s.ownerId,
      ownershipShareId: s.s.id,
      sharePercent: Number(s.s.sharePercent),
    };
  }

  const linesToInsert: Array<{
    line_type: "revenue" | "fee" | "expense" | "tax" | "reserve" | "management_fee";
    source_table: string;
    source_id: string;
    category: string;
    description: string;
    amount_minor: bigint;
    currency: string;
    sort_order: number;
    owner_visible: boolean;
  }> = [];

  /**
   * Materialised expense allocations to write to `expense_allocations` after
   * the statement row is persisted. Each entry pins back to its source
   * `expense_line_id`, the owner, the share, and the basis.
   */
  const allocationsToInsert: Array<{
    expenseLineId: string;
    villaId: string | null;
    projectId: string | null;
    ownershipShareId: string;
    allocationBasis: "villa_share" | "project_pool_share";
    allocationPercent: number;
    allocatedAmountMinor: bigint;
  }> = [];

  let grossRevenueMinor = 0n;
  let totalFeesMinor = 0n;
  let totalExpensesMinor = 0n;
  // The part of totalExpensesMinor that does not lower our percentage of net income.
  let owningCostsMinor = 0n;
  let totalTaxesMinor = 0n;
  let totalReservesMinor = 0n;
  let managementFeeMinor = 0n;
  // STATEMENT-SETTINGS (#284 custom deductions): POSITIVE running magnitude for
  // operator-defined extra deduction lines; computeStatementNet SUBTRACTS it.
  let totalCustomDeductionsMinor = 0n;

  function applyVillaShare(amount: bigint, villaId: string): bigint {
    const share = shareForVilla(villaId);
    if (!share) return 0n;
    const [allocated] = allocateBySharePercent(amount, [share]);
    return allocated.amountMinor;
  }

  function applyProjectShare(amount: bigint, projectId: string): bigint {
    const share = shareForProject(projectId);
    if (!share) return 0n;
    const [allocated] = allocateBySharePercent(amount, [share]);
    return allocated.amountMinor;
  }

  let sortOrder = 0;
  function pushLine(p: Omit<(typeof linesToInsert)[number], "sort_order">) {
    linesToInsert.push({ ...p, sort_order: sortOrder++ });
  }

  // -----------------------------------------------------------------
  // REVENUE_SOURCE='bookings' — port of statement-generation.ts loadBookings +
  // loadVillaExpenses. Replicated FAITHFULLY (raw SQL, the same date_trunc month
  // filter, the same per-booking `Math.round(gross * sharePct/100)` share-split,
  // the same USD→IDR conversion) so the booking-derived gross / channel fee /
  // dev_transactions expenses match the formula generator byte-for-byte.
  //
  // Pooling note: like the formula generator, this only handles VILLA-attributed
  // shares (each villa share builds its own bookings + that villa's project's
  // opex/capex/cogs). Pool-only owners are NOT reproduced via bookings (the
  // formula generator is per owner×villa and has no pool-only mode).
  // -----------------------------------------------------------------
  if (revenueFromBookings) {
    const toIdrMinor = (units: number, isUsd: boolean): bigint => {
      const idr = isUsd ? units * fxUsdToIdr : units;
      return BigInt(Math.round(idr * 100));
    };

    for (const vs of villaShares) {
      const villaId = vs.s.villaId!;
      // A villa in a rental pool gets an equal part of what every villa of the pool earned
      // on the nights it was in the pool, and none of its own bookings whole (migration 0290).
      // While its owner lives in it, a villa is out of the pool.
      const inPools = await memberships(db, input.organizationId, periodStart, periodEnd, villaId);
      const poolVillaIds = [...new Set([villaId, ...inPools.map((m) => m.villaId)])];
      const lived = inPools.length ? await ownStays(db, input.organizationId, poolVillaIds, periodStart, FAR) : [];
      const sharePct = Number(vs.s.sharePercent);
      const sharePctFactor = sharePct / 100;
      const projectId = vs.s.projectId ?? null;

      // 1) Bookings → gross + channel fee (loadBookings port).
      const bookingRows = await db.execute<{
        id: string;
        villa_id: string;
        villa_code: string;
        booking_code: string;
        notes: string | null;
        check_in: string;
        nights: string;
        gross: string;
        channel_fee: string;
        currency: string;
      }>(sql`
        SELECT b.id::text          AS id,
               b.villa_id::text     AS villa_id,
               v.unit_code          AS villa_code,
               b.booking_code       AS booking_code,
               b.notes              AS notes,
               b.check_in::text     AS check_in,
               b.check_out::text    AS check_out,
               b.nights::text       AS nights,
               b.gross_amount::text AS gross,
               b.channel_fee_amount::text AS channel_fee,
               b.currency           AS currency
          FROM bookings b
          JOIN villas v ON v.id = b.villa_id
         WHERE b.villa_id IN (${sql.join(poolVillaIds.map((id) => sql`${id}::uuid`), sql`, `)})
           AND b.status IN ('confirmed','checked_in','checked_out')
           AND date_trunc('month', b.check_in)::date = ${periodMonth}::date
           AND b.check_in <= ${upTo}::date
         ORDER BY b.check_in ASC
      `);

      let villaChannelFeeMinor = 0n;
      for (const b of rowsOf<{
        id: string;
        villa_id: string;
        villa_code: string;
        booking_code: string;
        notes: string | null;
        check_in: string;
        check_out: string;
        nights: string;
        gross: string;
        channel_fee: string;
        currency: string;
      }>(bookingRows)) {
        const isUsd = b.currency === "USD";
        const shares = nightShares(inPools, lived, { villaId: b.villa_id, checkIn: b.check_in, checkOut: b.check_out });
        const mine = shares.filter((s) => s.members.includes(villaId));
        if (mine.length === 0) continue;
        const pooled = shares.some((s) => s.poolId);
        const grossIdrMinor = partOfStay(toIdrMinor(Number(b.gross || 0), isUsd), shares, villaId);
        const channelFeeIdrMinor = partOfStay(toIdrMinor(Number(b.channel_fee || 0), isUsd), shares, villaId);
        // Per-booking share split — Math.round to match statement-generation.ts.
        const ownerGross = BigInt(Math.round(Number(grossIdrMinor) * sharePctFactor));
        const ownerChannelFee = BigInt(
          Math.round(Number(channelFeeIdrMinor) * sharePctFactor),
        );
        grossRevenueMinor += ownerGross;
        villaChannelFeeMinor += ownerChannelFee;
        const guestName = b.notes?.replace(/^\[DEMO2\] /, "").trim() || "Guest";
        pushLine({
          line_type: "revenue",
          source_table: "bookings",
          source_id: b.id,
          category: "revenue",
          // The guest of a neighbour's villa is not this owner's business.
          description: pooled
            ? `Pool, ${shares.length === 1 ? `1/${mine[0]!.members.length}` : mine.map((s) => `1/${s.members.length} for ${s.nights}n`).join(" + ")} of ${b.booking_code} · villa ${b.villa_code} · ${Number(b.nights || 0)}n from ${b.check_in}`
            : `${b.booking_code} · ${guestName} · ${Number(b.nights || 0)}n from ${b.check_in}`,
          amount_minor: ownerGross,
          currency,
          owner_visible: true,
        });
      }

      // Channel commission — ONE negative fee line per villa (mirrors the
      // formula generator emitting a single aggregated channel-fee line).
      if (settings.includeFees && villaChannelFeeMinor > 0n) {
        totalFeesMinor += villaChannelFeeMinor;
        pushLine({
          line_type: "fee",
          source_table: "bookings",
          source_id: "00000000-0000-0000-0000-000000000000",
          category: "fees",
          description: "Channel commission (OTA fees)",
          amount_minor: -villaChannelFeeMinor,
          currency,
          owner_visible: true,
        });
      }

      // 2) dev_transactions opex/capex/cogs → expenses (loadVillaExpenses port).
      if (settings.includeExpenses && projectId) {
        const expenseRows = await db.execute<{
          id: string;
          description: string;
          category_name: string;
          amount_minor: string;
          currency: string;
          fx_rate: string | null;
        }>(sql`
          SELECT t.id::text                            AS id,
                 COALESCE(t.description, c.display_name) AS description,
                 c.display_name                         AS category_name,
                 t.amount_minor::text                   AS amount_minor,
                 t.currency                             AS currency,
                 t.fx_rate_at_transaction               AS fx_rate
            FROM dev_transactions t
            JOIN dev_cost_categories c ON c.id = t.category_id
           WHERE t.organization_id = ${input.organizationId}::uuid
             AND t.project_id = ${projectId}::uuid
             AND date_trunc('month', t.transaction_date)::date = ${periodMonth}::date
             AND t.transaction_date <= ${upTo}::date
             AND c.category_type IN ('opex','capex','cogs')
             AND c.category_type <> 'corporate_event'
             AND t.direction = 'outflow'
           ORDER BY t.transaction_date ASC
           LIMIT 50
        `);
        for (const e of rowsOf<{
          id: string;
          description: string;
          category_name: string;
          amount_minor: string;
          currency: string;
          fx_rate: string | null;
        }>(expenseRows)) {
          let amountIdrMinor = BigInt(e.amount_minor ?? "0");
          if (e.currency !== "IDR") {
            const fx = Number(e.fx_rate ?? "16000");
            amountIdrMinor = BigInt(Math.round((Number(amountIdrMinor) / 100) * fx * 100));
          }
          const ownerShare = BigInt(Math.round(Number(amountIdrMinor) * sharePctFactor));
          if (ownerShare === 0n) continue;
          totalExpensesMinor += ownerShare;
          owningCostsMinor += ownerShare;
          const desc =
            e.description?.replace(/^\[DEMO\] /, "").replace(/^\[DEMO2\] /, "") ?? "Expense";
          pushLine({
            line_type: "expense",
            source_table: "dev_transactions",
            source_id: e.id,
            category: e.category_name,
            description: `${e.category_name} · ${desc}`,
            amount_minor: -ownerShare,
            currency,
            owner_visible: true,
          });
        }
      }

      // 3) Posted owner-chargeable expense_lines (loadOwnerChargeableExpenseLines
      //    port). CRON-CONVERGENCE: until now the bookings port read ONLY
      //    dev_transactions, so posted owner-chargeable expense_lines (payroll
      //    staff costs + shared-pool complex costs) never reached the cron
      //    statement — the legacy formula generator DID deduct them. Replicated
      //    FAITHFULLY from statement-generation.ts loadOwnerChargeableExpenseLines:
      //    same raw SQL, same status='posted'/owner_chargeable filters, same
      //    villa-attributed (owner|shared_pool) + project_pool(shared_pool) split,
      //    same `Math.round(amount * perVillaFactor * sharePctFactor)` SINGLE-step
      //    rounding and the same 15,800 FX fallback (expense_lines have no
      //    fx_rate column). Org-scoped via villa→project→organizations, exactly
      //    like loadVillaExpenses.
      if (settings.includeExpenses) {
        const expenseLineToIdrMinor = (
          amountMinorRaw: string,
          curr: string,
        ): bigint => {
          let amountIdrMinor = BigInt(amountMinorRaw ?? "0");
          if (curr !== "IDR") {
            const fx = FX_USD_TO_IDR_FALLBACK;
            amountIdrMinor = BigInt(
              Math.round((Number(amountIdrMinor) / 100) * fx * 100),
            );
          }
          return amountIdrMinor;
        };

        // Costs of the rental pool: guest costs above the Service Charge, in equal parts.
        const poolCosts = inPools.length
          ? await db
              .select()
              .from(expenseLines)
              .where(
                and(
                  inArray(expenseLines.villaPoolId, [...new Set(inPools.map((m) => m.poolId))]),
                  eq(expenseLines.status, "posted"),
                  gte(expenseLines.expenseDate, periodStart),
                  lte(expenseLines.expenseDate, upTo),
                ),
              )
              .orderBy(expenseLines.expenseDate, expenseLines.id)
          : [];
        for (const e of poolCosts) {
          // Extra cleanings and laundry are one sum for the month; any other cost has its day.
          const wholeMonth = e.importKey?.startsWith("pool:");
          const part = partOfCost(inPools, lived, { poolId: e.villaPoolId!, amountMinor: expenseLineToIdrMinor(e.amountMinor.toString(), e.currency), day: wholeMonth ? null : e.expenseDate, month: periodMonth }, villaId);
          const ownerShare = BigInt(Math.round(Number(part.minor) * sharePctFactor));
          if (ownerShare === 0n) continue;
          totalExpensesMinor += ownerShare;
          pushLine({
            line_type: "expense",
            source_table: "expense_lines",
            source_id: e.id,
            category: `${e.expenseType} (pool)`,
            description: `Pool, ${part.of} of ${e.description}`,
            amount_minor: -ownerShare,
            currency,
            owner_visible: true,
          });
        }

        // 3a) Villa-attributed owner-chargeable lines (owner|shared_pool bearer);
        //     perVillaFactor = 1.
        const villaExpLineRows = await db.execute<{
          id: string;
          description: string;
          expense_type: string;
          capitalized: boolean;
          amount_minor: string;
          currency: string;
        }>(sql`
          SELECT el.id::text          AS id,
                 el.description        AS description,
                 el.expense_type       AS expense_type,
                 el.capitalized        AS capitalized,
                 el.amount_minor::text AS amount_minor,
                 el.currency           AS currency
            FROM expense_lines el
            JOIN villas v ON v.id = el.villa_id
            JOIN projects p ON p.id = v.project_id
           WHERE el.villa_id = ${villaId}::uuid
             AND p.organization_id = ${input.organizationId}::uuid
             AND el.status = 'posted'
             AND el.owner_chargeable = true
             AND el.cost_bearer IN ('owner','shared_pool')
             AND ${notInServiceCharge(sql`el.id`)}
             AND date_trunc('month', el.expense_date)::date = ${periodMonth}::date
             AND el.expense_date <= ${upTo}::date
           ORDER BY el.expense_date ASC
           LIMIT 200
        `);
        for (const e of rowsOf<{
          id: string;
          description: string;
          expense_type: string;
          capitalized: boolean;
          amount_minor: string;
          currency: string;
        }>(villaExpLineRows)) {
          const amountIdrMinor = expenseLineToIdrMinor(e.amount_minor, e.currency);
          // perVillaFactor = 1 for villa-attributed lines → single-step round.
          const ownerShare = BigInt(Math.round(Number(amountIdrMinor) * sharePctFactor));
          if (ownerShare === 0n) continue;
          totalExpensesMinor += ownerShare;
          if (isOwningCost(e.expense_type, e.capitalized)) owningCostsMinor += ownerShare;
          const categoryKey = e.expense_type ?? "expense";
          const desc =
            e.description?.replace(/^\[DEMO\] /, "").replace(/^\[DEMO2\] /, "") ??
            "Expense";
          pushLine({
            line_type: "expense",
            source_table: "expense_lines",
            source_id: e.id,
            category: categoryKey,
            description: `${categoryKey} · ${desc}`,
            amount_minor: -ownerShare,
            currency,
            owner_visible: true,
          });
        }

        // 3b) Shared-pool complex-wide lines (no villa_id; allocation_scope
        //     project_pool, cost_bearer shared_pool). Apportion equally across the
        //     project's villas (perVillaFactor = 1/villaCount) then × this owner's
        //     villa share. countVillasInProject is org-scoped, matching the
        //     formula generator.
        if (projectId) {
          const villaCountRows = await db.execute<{ n: string }>(sql`
            SELECT count(*)::text AS n
              FROM villas v
              JOIN projects p ON p.id = v.project_id
             WHERE v.project_id = ${projectId}::uuid
               AND p.organization_id = ${input.organizationId}::uuid
          `);
          const villaCount = Math.max(
            1,
            Number(rowsOf<{ n: string }>(villaCountRows)[0]?.n ?? "1"),
          );
          const perVillaFactor = 1 / villaCount;

          const poolExpLineRows = await db.execute<{
            id: string;
            description: string;
            expense_type: string;
            amount_minor: string;
            currency: string;
          }>(sql`
            SELECT el.id::text          AS id,
                   el.description        AS description,
                   el.expense_type       AS expense_type,
                   el.amount_minor::text AS amount_minor,
                   el.currency           AS currency
              FROM expense_lines el
              JOIN projects p ON p.id = el.project_id
             WHERE el.project_id = ${projectId}::uuid
               AND p.organization_id = ${input.organizationId}::uuid
               AND el.status = 'posted'
               AND el.owner_chargeable = true
               AND el.allocation_scope = 'project_pool'
               AND el.cost_bearer = 'shared_pool'
               AND ${notInServiceCharge(sql`el.id`)}
               AND date_trunc('month', el.expense_date)::date = ${periodMonth}::date
               AND el.expense_date <= ${upTo}::date
             ORDER BY el.expense_date ASC
             LIMIT 200
          `);
          for (const e of rowsOf<{
            id: string;
            description: string;
            expense_type: string;
            amount_minor: string;
            currency: string;
          }>(poolExpLineRows)) {
            const amountIdrMinor = expenseLineToIdrMinor(e.amount_minor, e.currency);
            // SINGLE-step round of amount × perVillaFactor × share, exactly as the
            // formula generator (NOT nested rounding via allocateBySharePercent).
            const ownerShare = BigInt(
              Math.round(Number(amountIdrMinor) * perVillaFactor * sharePctFactor),
            );
            if (ownerShare === 0n) continue;
            totalExpensesMinor += ownerShare;
            owningCostsMinor += ownerShare;
            const categoryKey = `${e.expense_type ?? "expense"} (shared)`;
            const desc =
              e.description?.replace(/^\[DEMO\] /, "").replace(/^\[DEMO2\] /, "") ??
              "Shared cost";
            pushLine({
              line_type: "expense",
              source_table: "expense_lines",
              source_id: e.id,
              category: categoryKey,
              description: `${categoryKey} · ${desc}`,
              amount_minor: -ownerShare,
              currency,
              owner_visible: true,
            });
          }
        }
      }
    }
  }

  // Revenue (villa)
  for (const r of revVilla) {
    const amount = applyVillaShare(BigInt(r.amountMinor), r.villaId!);
    if (amount === 0n) continue;
    grossRevenueMinor += amount;
    pushLine({
      line_type: "revenue",
      source_table: "revenue_lines",
      source_id: r.id,
      category: r.revenueType,
      description: r.description,
      amount_minor: amount,
      currency,
      owner_visible: true,
    });
  }

  // Revenue (pool — only for owners with project pool share but no villa share)
  if (villaShares.length === 0) {
    for (const r of revPool) {
      if (!r.projectId) continue;
      const amount = applyProjectShare(BigInt(r.amountMinor), r.projectId);
      if (amount === 0n) continue;
      grossRevenueMinor += amount;
      pushLine({
        line_type: "revenue",
        source_table: "revenue_lines",
        source_id: r.id,
        category: r.revenueType,
        description: r.description,
        amount_minor: amount,
        currency,
        owner_visible: true,
      });
    }
  }

  // Fees (villa)
  for (const f of feesVilla) {
    const amount = applyVillaShare(BigInt(f.amountMinor), f.villaId!);
    if (amount === 0n) continue;
    totalFeesMinor += amount;
    pushLine({
      line_type: "fee",
      source_table: "fee_lines",
      source_id: f.id,
      category: f.feeType,
      description: f.description,
      // Deduction line: SIGNED negative so Σ(lines) == net (canonical model).
      amount_minor: -amount,
      currency,
      owner_visible: true,
    });
  }

  // Fees (pool, only for pool-only)
  if (villaShares.length === 0) {
    for (const f of feesPool) {
      if (!f.projectId) continue;
      const amount = applyProjectShare(BigInt(f.amountMinor), f.projectId);
      if (amount === 0n) continue;
      totalFeesMinor += amount;
      pushLine({
        line_type: "fee",
        source_table: "fee_lines",
        source_id: f.id,
        category: f.feeType,
        description: f.description,
        // Deduction line: SIGNED negative (canonical model).
        amount_minor: -amount,
        currency,
        owner_visible: true,
      });
    }
  }

  // Expenses (villa)
  for (const e of expVilla) {
    if (!e.villaId) continue;
    const share = shareForVilla(e.villaId);
    if (!share) continue;
    const amount = applyVillaShare(BigInt(e.amountMinor), e.villaId);
    if (amount === 0n) continue;
    totalExpensesMinor += amount;
    if (isOwningCost(e.expenseType, e.capitalized)) owningCostsMinor += amount;
    pushLine({
      line_type: "expense",
      source_table: "expense_lines",
      source_id: e.id,
      category: e.expenseType,
      description: e.description,
      // Deduction line: SIGNED negative (canonical model). The expense_allocations
      // row below keeps its POSITIVE magnitude — only the statement line is signed.
      amount_minor: -amount,
      currency,
      owner_visible: true,
    });
    allocationsToInsert.push({
      expenseLineId: e.id,
      villaId: e.villaId,
      projectId: e.projectId,
      ownershipShareId: share.ownershipShareId,
      allocationBasis: "villa_share",
      allocationPercent: share.sharePercent,
      allocatedAmountMinor: amount,
    });
  }

  // Expenses (project pool — hybrid + pooled)
  for (const e of expPoolShared) {
    if (!e.projectId) continue;
    const share = shareForProject(e.projectId);
    if (!share) continue;
    const [alloc] = allocateBySharePercent(BigInt(e.amountMinor), [share]);
    if (alloc.amountMinor === 0n) continue;
    totalExpensesMinor += alloc.amountMinor;
    owningCostsMinor += alloc.amountMinor;
    pushLine({
      line_type: "expense",
      source_table: "expense_lines",
      source_id: e.id,
      category: `${e.expenseType} (shared)`,
      description: `Shared · ${e.description}`,
      // Deduction line: SIGNED negative (canonical model).
      amount_minor: -alloc.amountMinor,
      currency,
      owner_visible: true,
    });
    allocationsToInsert.push({
      expenseLineId: e.id,
      villaId: null,
      projectId: e.projectId,
      ownershipShareId: share.ownershipShareId,
      allocationBasis: "project_pool_share",
      allocationPercent: share.sharePercent,
      allocatedAmountMinor: alloc.amountMinor,
    });
  }

  // Taxes (villa)
  for (const t of taxesVilla) {
    if (!t.villaId) continue;
    const amount = applyVillaShare(BigInt(t.amountMinor), t.villaId);
    if (amount === 0n) continue;
    totalTaxesMinor += amount;
    pushLine({
      line_type: "tax",
      source_table: "tax_lines",
      source_id: t.id,
      category: t.taxType,
      description: t.description,
      // Deduction line: SIGNED negative (canonical model).
      amount_minor: -amount,
      currency,
      owner_visible: t.ownerVisible,
    });
  }

  // Reserves (villa, contributions)
  for (const r of reservesVilla) {
    if (!r.villaId) continue;
    const sign = r.movementType === "release" ? -1n : 1n;
    // `amount` carries the release sign: contribution = +magnitude (sets money
    // aside), release = −magnitude (returns money). totalReservesMinor keeps
    // this signed value; computeStatementNet SUBTRACTS it (a contribution
    // reduces net, a release adds it back).
    const amount = applyVillaShare(BigInt(r.amountMinor), r.villaId) * sign;
    if (amount === 0n) continue;
    totalReservesMinor += amount;
    pushLine({
      line_type: "reserve",
      source_table: "reserve_movements",
      source_id: r.id,
      category: `${r.reserveType}_${r.movementType}`,
      description: r.description,
      // SIGNED line: contribution (+magnitude) → −magnitude (reduces net),
      // release (−magnitude) → +magnitude (adds back). Mirrors the net's
      // `- totalReservesMinor`, keeping Σ(lines) == net.
      amount_minor: -amount,
      currency,
      owner_visible: true,
    });
  }

  // STATEMENT-SETTINGS: FORMULA tax. Computed as a % of GROSS revenue (NOT read
  // from the ledger). Emits ONE tax line with the canonical NEGATIVE magnitude,
  // and adds the POSITIVE magnitude to totalTaxesMinor — which computeStatementNet
  // SUBTRACTS, keeping Σ(lines) == net. Placed BEFORE the management-fee blocks so
  // a percent_of_net management rule sees this tax in its net base.
  if (settings.taxMode === "formula") {
    const taxMagnitude = formulaDeductionMagnitudeMinor(
      grossRevenueMinor,
      settings.taxPct,
    );
    if (taxMagnitude !== 0n) {
      totalTaxesMinor += taxMagnitude;
      pushLine({
        line_type: "tax",
        source_table: "org_statement_settings",
        source_id: "00000000-0000-0000-0000-000000000000",
        category: "tax_formula",
        description: `${settings.taxLabel} · ${settings.taxPct}% of gross`,
        // Deduction line: SIGNED negative (canonical model).
        amount_minor: -taxMagnitude,
        currency,
        owner_visible: true,
      });
    }
  }

  // STATEMENT-SETTINGS: FORMULA reserve. Same shape as the formula tax — a % of
  // gross as a POSITIVE magnitude in totalReservesMinor (a contribution, so the
  // net subtracts it) with a NEGATIVE statement line.
  if (settings.reserveMode === "formula") {
    const reserveMagnitude = formulaDeductionMagnitudeMinor(
      grossRevenueMinor,
      settings.reservePct,
    );
    if (reserveMagnitude !== 0n) {
      totalReservesMinor += reserveMagnitude;
      pushLine({
        line_type: "reserve",
        source_table: "org_statement_settings",
        source_id: "00000000-0000-0000-0000-000000000000",
        category: "reserve_formula",
        description: `${settings.reserveLabel} · ${settings.reservePct}% of gross`,
        // SIGNED line: contribution → −magnitude (reduces net). Mirrors the net's
        // `- totalReservesMinor`, keeping Σ(lines) == net.
        amount_minor: -reserveMagnitude,
        currency,
        owner_visible: true,
      });
    }
  }

  // Management fee (villa-attributed lines, if any)
  for (const m of mgmtVilla) {
    if (!m.villaId) continue;
    const amount = applyVillaShare(BigInt(m.amountMinor), m.villaId);
    if (amount === 0n) continue;
    managementFeeMinor += amount;
    pushLine({
      line_type: "management_fee",
      source_table: "management_fee_lines",
      source_id: m.id,
      category: "management_fee",
      description: m.description,
      // Deduction line: SIGNED negative (canonical model).
      amount_minor: -amount,
      currency,
      owner_visible: true,
    });
  }

  // Compute synthetic management fee from rules if no recorded lines exist.
  // STATEMENT-SETTINGS: gated by the LEDGER mode (mgmtVilla is already empty when
  // off/formula, but skip the rule lookup too). The 'formula' mode is handled in
  // its own block below.
  if (mgmtLedger && managementFeeMinor === 0n) {
    const rules = await db
      .select()
      .from(managementFeeRules)
      .where(
        and(
          // A general rule (no villa, no project) must never reach another company.
          eq(managementFeeRules.organizationId, input.organizationId),
          eq(managementFeeRules.status, "active"),
          lte(managementFeeRules.startsOn, periodEnd),
          or(isNull(managementFeeRules.endsOn), gte(managementFeeRules.endsOn, periodStart)),
        ),
      );

    // Pick the most specific rule: villa > project > generic
    const villaRule = rules.find((r) => r.villaId && villaIds.includes(r.villaId));
    const projectRule = rules.find(
      (r) => !r.villaId && r.projectId && projectIds.concat(headlineProjectId ? [headlineProjectId] : []).includes(r.projectId),
    );
    const fallbackRule = rules.find((r) => !r.villaId && !r.projectId);
    const rule = villaRule ?? projectRule ?? fallbackRule;

    if (rule) {
      const base =
        rule.feeModel === "percent_of_gross"
          ? grossRevenueMinor
          : rule.feeModel === "percent_of_net"
            ? // "% of net" = % of the net BEFORE the management fee itself.
              // Deduction totals are positive magnitudes → SUBTRACT them (the
              // old code added them, inflating the base + the fee).
              grossRevenueMinor -
              totalFeesMinor -
              totalExpensesMinor -
              totalTaxesMinor -
              totalReservesMinor
            : 0n;
      let amt = 0n;
      if (rule.feePercent !== null && (rule.feeModel === "percent_of_gross" || rule.feeModel === "percent_of_net")) {
        amt = percentOfMinor(base, Number(rule.feePercent)).amount;
      } else if (rule.feeModel === "fixed_monthly" && rule.fixedAmountMinor !== null) {
        amt = BigInt(rule.fixedAmountMinor);
      }
      // Accumulate the management fee as a POSITIVE MAGNITUDE (consistent with
      // the other deduction totals + the summary column); the net SUBTRACTS it
      // and the statement LINE carries the negative sign.
      if (amt !== 0n) {
        managementFeeMinor = amt;
        pushLine({
          line_type: "management_fee",
          source_table: "management_fee_rules",
          source_id: rule.id,
          category: "management_fee",
          description: `${settings.mgmtLabel} · ${rule.ruleName} · ${rule.feeModel}`,
          // Deduction line: SIGNED negative (canonical model).
          amount_minor: -amt,
          currency,
          owner_visible: true,
        });
      }
    }
  }

  // STATEMENT-SETTINGS: FORMULA management fee. mgmt = round(base * mgmtPct/100), where the
  // base is all income or, since 0290, net income (feeBaseMinor),
  // as a POSITIVE magnitude in managementFeeMinor (the net SUBTRACTS it) with ONE
  // NEGATIVE statement line. include_management_fee=false already forced mgmtMode
  // off (mgmtLedger=false and this guard), so 'off' wins. Uses the SAME half-up
  // magnitude helper as the formula tax/reserve so all three round identically.
  if (settings.includeManagementFee && settings.mgmtMode === "formula") {
    const ofNet = settings.mgmtBase === "net";
    const mgmtMagnitude = formulaDeductionMagnitudeMinor(
      ofNet
        ? feeBaseMinor({ grossMinor: grossRevenueMinor, platformMinor: totalFeesMinor, taxMinor: totalTaxesMinor, guestCostsMinor: totalExpensesMinor - owningCostsMinor })
        : grossRevenueMinor,
      settings.mgmtPct,
    );
    if (mgmtMagnitude !== 0n) {
      managementFeeMinor = mgmtMagnitude;
      pushLine({
        line_type: "management_fee",
        source_table: "org_statement_settings",
        source_id: "00000000-0000-0000-0000-000000000000",
        category: "management_fee",
        description: `${settings.mgmtLabel} · ${settings.mgmtPct}% of ${ofNet ? "income after platform fees, tax and guest costs" : "gross"}`,
        // Deduction line: SIGNED negative (canonical model).
        amount_minor: -mgmtMagnitude,
        currency,
        owner_visible: true,
      });
    }
  }

  // STATEMENT-SETTINGS (#284): CUSTOM DEDUCTIONS — operator-defined extra
  // deductions resolved at the same owner>project>org scope as the settings row.
  // Each is a DEDUCTION (#283 sign convention): formula = round(gross * pct/100),
  // fixed = fixedAmountMinor. Emitted as a NEGATIVE 'expense' line carrying the
  // custom label; the POSITIVE magnitude accrues to totalCustomDeductionsMinor,
  // which computeStatementNet SUBTRACTS — preserving Σ(lines)==net.
  for (const cd of settings.customDeductions) {
    const magnitude =
      cd.mode === "formula"
        ? formulaDeductionMagnitudeMinor(grossRevenueMinor, cd.pct ?? 0)
        : cd.fixedAmountMinor !== null && cd.fixedAmountMinor > 0n
          ? cd.fixedAmountMinor
          : 0n;
    if (magnitude <= 0n) continue;
    totalCustomDeductionsMinor += magnitude;
    pushLine({
      line_type: "expense",
      source_table: "org_statement_custom_deductions",
      source_id: "00000000-0000-0000-0000-000000000000",
      category: "custom_deduction",
      description:
        cd.mode === "formula"
          ? `${cd.label} · ${cd.pct ?? 0}% of gross`
          : cd.label,
      // Deduction line: SIGNED negative (canonical model).
      amount_minor: -magnitude,
      currency,
      owner_visible: true,
    });
  }

  // Taxes set for this owner that we hold back and pay (migration 0262). None unless
  // somebody added one. All are taken from the same base, before the first of them and
  // before the reserve, which stays the owner's money.
  const netBeforeOwnerTaxes = computeStatementNet({
    grossRevenueMinor, totalFeesMinor, totalExpensesMinor, totalTaxesMinor, totalReservesMinor: 0n, managementFeeMinor, totalCustomDeductionsMinor,
  });
  const ownTaxes = rulesOf(await ownerRules(db, input.organizationId, input.ownerId), periodMonth);
  // The statement itself says when tax is not held back, so the owner cannot say we never told them.
  const notHeldBack = (source_id: string, description: string) =>
    pushLine({ line_type: "tax", source_table: "owner_tax_rules", source_id, category: "owner_tax_self", description, amount_minor: 0n, currency, owner_visible: true });
  if (grossRevenueMinor > 0n && !ownTaxes.length && (await ownerPaysTax(db, input.organizationId, input.ownerId)))
    notHeldBack("00000000-0000-0000-0000-000000000000", "Tax on your income is not held back. You declare and pay it yourself");
  for (const rule of ownTaxes) {
    const magnitude = taxOf(rule, grossRevenueMinor, netBeforeOwnerTaxes);
    if (magnitude <= 0n) continue;
    if (rule.paidBy !== "company") {
      notHeldBack(rule.id, `${rule.name} · ${rule.percent}% · ${formatMoneyMinor(magnitude, currency)} is not held back. You pay it yourself`);
      continue;
    }
    totalTaxesMinor += magnitude;
    pushLine({
      line_type: "tax",
      source_table: "owner_tax_rules",
      source_id: rule.id,
      category: "owner_tax",
      description: `${rule.name} · ${rule.percent}% of ${rule.base === "gross" ? "gross" : "income after costs"}`,
      amount_minor: -magnitude,
      currency,
      owner_visible: true,
    });
  }

  // Service charge (migration 0285): the issued bill of each villa. The owner pays it
  // whether the villa is rented or not, so it comes after our fee and the owner's taxes
  // and lowers neither of their bases.
  for (const l of await billedLines(db, input.organizationId, villaIds, periodStart, upTo)) {
    const inStatement = inCurrency(l.amountMinor, l.currency, currency, fxUsdToIdr);
    if (inStatement === null) return { ok: false, reason: "service_charge_currency" };
    const amount = applyVillaShare(inStatement, l.villaId);
    if (amount === 0n) continue;
    totalExpensesMinor += amount;
    pushLine({
      line_type: "expense",
      source_table: "service_charge_bills",
      source_id: l.billId,
      category: l.category,
      description: l.description,
      amount_minor: -amount,
      currency,
      owner_visible: true,
    });
  }

  // MONEY-CORRECTNESS — canonical ledger net (mirrors statement-generation.ts):
  // deductions are stored as positive magnitudes and SUBTRACTED. The prior code
  // SUMMED them, adding positive expenses/fees/taxes to the payout → overpaying
  // owners. Computed via the shared pure function so the invariant is testable.
  const netPayoutMinor = computeStatementNet({
    grossRevenueMinor,
    totalFeesMinor,
    totalExpensesMinor,
    totalTaxesMinor,
    totalReservesMinor,
    managementFeeMinor,
    totalCustomDeductionsMinor,
  });

  // The owner gets the jobs and one amount for all salaries, never the pay of one person.
  linesToInsert.splice(0, linesToInsert.length, ...salariesAsOneLine(linesToInsert, "amount_minor"));

  // SAFETY NET — Σ(signed statement lines) MUST reconcile to the net. Throws
  // loudly before any money row is written if a sign/accumulator ever drifts.
  const linesSignedTotalMinor = linesToInsert.reduce<bigint>(
    (acc, l) => acc + l.amount_minor,
    0n,
  );
  assertStatementLinesMatchNet(linesSignedTotalMinor, netPayoutMinor);

  if (input.preview) {
    return { ok: true, statementId: "", statementCode: "", created: false, totals: { grossRevenueMinor, netPayoutMinor, currency } };
  }

  // -----------------------------------------------------------------
  // 3b) FX snapshot + net-to-owner in USD (MISSING-USD fix).
  //
  // The owner portal + the monthly cron email render `net_to_owner_usd_minor`
  // and `fx_rate_snapshot`; leaving them NULL made those views show nothing.
  // Resolve + snapshot the live USD→IDR rate exactly like statement-generation.ts
  // (getUsdToIdr() with the pinned 15,800 fallback) and convert with the SAME
  // direction/units:
  //   - USD statement → net is already USD minor (identity).
  //   - IDR statement → USD minor = round(netIdrMinor / 100 / fxUsdToIdr * 100).
  //   - other currency → no canonical pair to convert through; leave USD NULL
  //     but still snapshot the rate.
  // fxUsdToIdr resolved ONCE near the top (the bookings port needs it for
  // USD→IDR conversion); reuse the snapshot here.
  const fxRateSnapshot = String(fxUsdToIdr);
  let netToOwnerUsdMinor: bigint | null;
  if (currency === "USD") {
    netToOwnerUsdMinor = netPayoutMinor;
  } else if (currency === "IDR") {
    netToOwnerUsdMinor = BigInt(
      Math.round((Number(netPayoutMinor) / 100) / fxUsdToIdr * 100),
    );
  } else {
    netToOwnerUsdMinor = null;
  }

  // -----------------------------------------------------------------
  // 4) Compute occupancy / ADR / RevPAR
  // -----------------------------------------------------------------
  let occupancyRate: number | null = null;
  let adrMinor: bigint | null = null;
  let revparMinor: bigint | null = null;
  // Pooled income over the villa's own nights would make no sense, so a pooled villa shows
  // the occupancy and rates of its whole pool.
  const mates = villaIds.length === 1 && revenueFromBookings ? await memberships(db, input.organizationId, periodStart, periodEnd, villaIds[0]!) : [];
  const statVillaIds = mates.length ? [...new Set(mates.map((m) => m.villaId))] : villaIds;
  if (villaIds.length > 0) {
    const stayBookings = await db
      .select()
      .from(bookings)
      .where(
        and(
          inArray(bookings.villaId, statVillaIds),
          inArray(bookings.status, ["confirmed", "checked_in", "checked_out"]),
          lt(bookings.checkIn, addOne(periodEnd)),
          gt(bookings.checkOut, periodStart),
        ),
      );
    const soldNights = stayBookings.reduce((sum, b) => sum + nightsForBooking(b), 0);
    const metrics = calculateRoomMetrics(
      statVillaIds.length,
      periodStart,
      periodEnd,
      soldNights,
      grossRevenueMinor < 0n ? 0n : (grossRevenueMinor * BigInt(statVillaIds.length)) / BigInt(villaIds.length),
    );
    occupancyRate = metrics.occupancy;
    adrMinor = metrics.adrMinor;
    revparMinor = metrics.revparMinor;
  }

  // -----------------------------------------------------------------
  // 5) Persist statement (idempotent for draft)
  // -----------------------------------------------------------------
  // DOUBLE_COUNT fix — the idempotency lookup MUST key on the headline villa,
  // not just (owner, period, org). The cron + generateAllPendingStatementsViaEngine
  // call this once per (owner, villa), so an owner with 2+ villas produces 2+
  // statements that share the SAME (owner, period, org). Without villaId here,
  // call#2 MATCHES call#1's freshly-inserted row → takes the UPDATE branch →
  // OVERWRITES villa#1's totals/lines/allocations with villa#2's → villa#1's
  // entire payout is LOST. Keying on villaId makes each per-villa call find/INSERT
  // a DISTINCT row, matching the DB partial unique index
  // owner_statements_org_owner_villa_period_uniq (organization_id, owner_id,
  // villa_id, period_month). The headline villa is NULL only for pool-only owners
  // (no villa share); use isNull() so that pooled case still collapses to a single
  // row per (owner, period, org).
  const [existing] = await db
    .select()
    .from(ownerStatements)
    .where(
      and(
        eq(ownerStatements.ownerId, input.ownerId),
        eq(ownerStatements.periodId, input.periodId),
        eq(ownerStatements.organizationId, input.organizationId),
        // The disputed original that a reissue replaced is history, not the live statement.
        ne(ownerStatements.ownerState, "superseded"),
        headlineVillaId
          ? eq(ownerStatements.villaId, headlineVillaId)
          : isNull(ownerStatements.villaId),
      ),
    )
    .limit(1);

  // A voided statement is regenerated in place: one row per owner, villa and period.
  if (existing && existing.status !== "draft" && !(existing.status === "voided" && input.replaceVoided)) {
    return {
      ok: false,
      reason: `statement_${existing.status}_already_exists`,
    };
  }

  const statementCode =
    existing?.statementCode ??
    `STM-${owner.displayName.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()}-${period.label.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;

  const totals = {
    grossRevenueMinor,
    totalFeesMinor,
    totalExpensesMinor,
    totalTaxesMinor,
    totalReservesMinor,
    managementFeeMinor,
    netPayoutMinor,
  };

  let statementId: string;
  let created = false;
  if (existing) {
    statementId = existing.id;
    await db
      .update(ownerStatements)
      .set({
        villaId: headlineVillaId,
        projectId: headlineProjectId,
        periodMonth,
        managementModel,
        currency,
        grossRevenueMinor,
        totalFeesMinor,
        totalExpensesMinor,
        totalTaxesMinor,
        totalReservesMinor,
        managementFeeMinor,
        netPayoutMinor,
        fxRateSnapshot,
        netToOwnerUsdMinor,
        occupancyRate: occupancyRate === null ? null : occupancyRate.toFixed(3),
        adrMinor: adrMinor ?? null,
        revparMinor: revparMinor ?? null,
        status: "draft",
        ...(existing.status === "voided" ? REGENERATED_AFTER_VOID : {}),
      })
      .where(
        and(
          eq(ownerStatements.id, existing.id),
          eq(ownerStatements.organizationId, input.organizationId),
        ),
      );

    await db.delete(statementLines).where(eq(statementLines.statementId, existing.id));
    // Drop materialised allocations for this statement so we can rewrite them.
    await db
      .delete(expenseAllocations)
      .where(eq(expenseAllocations.statementId, existing.id));
  } else {
    const [inserted] = await db
      .insert(ownerStatements)
      .values({
        organizationId: input.organizationId,
        ownerId: input.ownerId,
        villaId: headlineVillaId,
        projectId: headlineProjectId,
        periodId: input.periodId,
        periodMonth,
        statementCode,
        managementModel,
        currency,
        grossRevenueMinor,
        totalFeesMinor,
        totalExpensesMinor,
        totalTaxesMinor,
        totalReservesMinor,
        managementFeeMinor,
        netPayoutMinor,
        fxRateSnapshot,
        netToOwnerUsdMinor,
        occupancyRate: occupancyRate === null ? null : occupancyRate.toFixed(3),
        adrMinor: adrMinor ?? null,
        revparMinor: revparMinor ?? null,
        status: "draft",
        createdBy: input.actorUserId ?? null,
      })
      .returning({ id: ownerStatements.id });
    statementId = inserted.id;
    created = true;
  }

  if (linesToInsert.length > 0) {
    await db.insert(statementLines).values(
      linesToInsert.map((l) => ({
        statementId,
        lineType: l.line_type,
        sourceTable: l.source_table,
        sourceId: l.source_id,
        category: l.category,
        description: l.description,
        amountMinor: l.amount_minor,
        currency: l.currency,
        ownerVisible: l.owner_visible,
        sortOrder: l.sort_order,
      })),
    );
  }

  // Materialise expense_allocations alongside statement_lines so allocation
  // reports become queryable. Allocations are scoped to this statement so a
  // redraft (which delete-rewrites them above) stays consistent.
  let allocatedTotalMinor = 0n;
  if (allocationsToInsert.length > 0) {
    await db.insert(expenseAllocations).values(
      allocationsToInsert.map((a) => ({
        expenseLineId: a.expenseLineId,
        villaId: a.villaId,
        projectId: a.projectId,
        ownerId: input.ownerId,
        ownershipShareId: a.ownershipShareId,
        allocatedAmountMinor: a.allocatedAmountMinor,
        currency,
        allocationBasis: a.allocationBasis,
        allocationPercent: a.allocationPercent.toString(),
        statementId,
      })),
    );
    allocatedTotalMinor = allocationsToInsert.reduce<bigint>(
      (acc, a) => acc + a.allocatedAmountMinor,
      0n,
    );
  }

  await recordAuditEvent({
    actorUserId: input.actorUserId ?? null,
    action: created ? "owner_statement.generate" : "owner_statement.regenerate",
    entityType: "owner_statement",
    entityId: statementId,
    metadata: {
      ownerId: input.ownerId,
      periodId: input.periodId,
      managementModel,
      villaIds,
      projectIds,
      totals: stringifyTotals(totals),
      allocations: {
        count: allocationsToInsert.length,
        totalMinor: allocatedTotalMinor.toString(),
      },
    },
  });

  return { ok: true, statementId, statementCode, created };
}

/**
 * Whose statement a month needs: an owner of a villa with a stay that began in it, or
 * with costs the owner pays, or with a service charge bill. A villa nobody rented still has bills, and without a
 * statement they would never reach the owner's balance.
 */
export async function listStatementTargets(
  db: DB,
  organizationId: string,
  periodMonth: string,
): Promise<{ owner_id: string; villa_id: string }[]> {
  return rowsOf<{ owner_id: string; villa_id: string }>(
    await db.execute(sql`
      SELECT DISTINCT os.owner_id::text AS owner_id, v.id::text AS villa_id
        FROM ownership_shares os
        JOIN villas v ON v.id = os.villa_id
        JOIN projects p ON p.id = v.project_id
       WHERE p.organization_id = ${organizationId}::uuid
         -- the same rule as the shares of one statement above
         AND os.starts_on < (${periodMonth}::date + interval '1 month')::date
         AND ((os.status = 'active' AND (os.ends_on IS NULL OR os.ends_on >= ${periodMonth}::date))
              OR (os.status = 'ended' AND os.ends_on >= (${periodMonth}::date + interval '1 month - 1 day')::date))
         AND (EXISTS (SELECT 1 FROM bookings b
                       WHERE b.villa_id = v.id AND b.status IN ('confirmed','checked_in','checked_out')
                         AND date_trunc('month', b.check_in)::date = ${periodMonth}::date)
              OR EXISTS (SELECT 1 FROM expense_lines e
                          WHERE (e.villa_id = v.id
                                 -- a cost of the complex, split between all its villas
                                 OR (e.project_id = v.project_id AND e.allocation_scope = 'project_pool' AND e.cost_bearer = 'shared_pool'))
                            AND e.status = 'posted' AND e.owner_chargeable
                            AND date_trunc('month', e.expense_date)::date = ${periodMonth}::date)
              OR EXISTS (SELECT 1 FROM service_charge_bills c JOIN service_charge_runs r ON r.id = c.run_id
                          WHERE c.villa_id = v.id AND r.cancelled_at IS NULL AND r.month = ${periodMonth}::date)
              -- a night in another villa of its pool, or a cost of the pool, while it was a member
              OR EXISTS (SELECT 1 FROM villa_pool_members me
                          WHERE me.villa_id = v.id
                            AND (EXISTS (SELECT 1 FROM villa_pool_members mate JOIN bookings b ON b.villa_id = mate.villa_id
                                          WHERE mate.pool_id = me.pool_id AND b.status IN ('confirmed','checked_in','checked_out')
                                            AND date_trunc('month', b.check_in)::date = ${periodMonth}::date
                                            AND daterange(me.from_date, me.to_date, '[]') * daterange(mate.from_date, mate.to_date, '[]') && daterange(b.check_in, greatest(b.check_out, b.check_in + 1)))
                                 OR EXISTS (SELECT 1 FROM expense_lines e
                                             WHERE e.villa_pool_id = me.pool_id AND e.status = 'posted'
                                               AND date_trunc('month', e.expense_date)::date = ${periodMonth}::date
                                               AND (daterange(me.from_date, me.to_date, '[]') @> e.expense_date
                                                    OR (e.import_key LIKE 'pool:%' AND daterange(me.from_date, me.to_date, '[]') && daterange(${periodMonth}::date, (${periodMonth}::date + interval '1 month')::date)))))))`),
  );
}

/** Every statement a month needs (see listStatementTargets), with the settings saved for each owner. */
export async function generateAllPendingStatementsViaEngine(
  periodMonth: string,
): Promise<Array<{ ownerId: string; villaId: string; statementId: string }>> {
  const db = getDb();
  if (!db) return [];
  const orgId = await requireOrgId();
  const periodId = await resolveOrCreatePeriod(db, orgId, periodMonth);

  await postPoolExtras(db, orgId, periodMonth);
  const targets = await listStatementTargets(db, orgId, periodMonth);

  const out: Array<{ ownerId: string; villaId: string; statementId: string }> = [];
  for (const t of targets) {
    const gen = await generateOwnerStatement({
      organizationId: orgId,
      ownerId: t.owner_id,
      villaId: t.villa_id,
      periodId,
    });
    if (gen.ok) {
      out.push({ ownerId: t.owner_id, villaId: t.villa_id, statementId: gen.statementId });
    }
  }
  return out;
}

/** One statement again, by the same rules. `orgId` is the caller's company, already checked. */
export async function regenerateOwnerVillaViaEngine(
  orgId: string,
  ownerId: string,
  villaId: string,
  periodMonth: string,
): Promise<GenerateOutput> {
  const db = getDb();
  if (!db) return { ok: false, reason: "db_missing" };
  const periodId = await resolveOrCreatePeriod(db, orgId, periodMonth);
  await postPoolExtras(db, orgId, periodMonth);
  return generateOwnerStatement({
    organizationId: orgId,
    ownerId,
    villaId,
    periodId,
    replaceVoided: true,
  });
}

function addOne(date: string): string {
  const d = new Date(date);
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

function stringifyTotals(t: Record<string, bigint>) {
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.toString()]));
}

/** Required for validateAllocationTotals callers but exposed publicly. */
export function reduceAllocations(allocations: ShareAllocation[]): bigint {
  return allocations.reduce<bigint>((acc, a) => acc + a.amountMinor, 0n);
}

/** Re-exported for unit tests. */
export type { DB };
