import { villasAwaitingBill } from "@/features/service-charge/statement";
import { NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { verifyCronAuthFromRequest } from "@/features/jobs/auth";
import { resolveOrCreatePeriod } from "@/features/finance/statement-generation";
import { resolveOwnerCommissionAsOf } from "@/features/owners/commission-rates";
import { runWithOrgContext } from "@/features/auth/org-context";
import {
  generateOwnerStatement,
  listStatementTargets,
  reproduceCronStatementSettings,
} from "@/features/finance/statement-generator";
import { ownerStatements } from "@/lib/db/schema/finance";
import { owners } from "@/lib/db/schema/ownership";
import { isEmailConfigured } from "@/features/email/email-service";
import { sendStatementToOwner } from "@/features/finance/statement-send";

/**
 * STATEMENT-1 — Monthly statement generation cron.
 *
 * Schedule: 09:00 UTC on day 1 of every month (Vercel Cron). For each
 * organization with a booking or an owner's expense in the previous month,
 * iterates every owner × villa that needs a statement (listStatementTargets),
 * generating a draft statement.
 *
 * CRON-TENANT-1: explicit per-org loop — never assumes a single tenant.
 * Statements stay in `draft` state; the operator approves manually via
 * the Finance cabinet. Auto-send is intentionally NOT wired this
 * sprint — STATEMENT-1 halt condition mandates manual sign-off.
 *
 * CRON-CONVERGENCE: this cron now calls the CANONICAL engine
 * (statement-generator.ts `generateOwnerStatement`) per (owner, VILLA) with the
 * reproduce-cron `settingsOverride` (revenueSource='bookings', tax/reserve/mgmt
 * formula 11/3/owner-commission%, IDR) instead of the legacy formula generator
 * (`generateStatementForOwnerVilla`, now @deprecated). The override keeps the
 * org's stored ledger settings untouched. Net is byte-exact with the legacy path
 * (tests/statement-cron-replay.test.ts) AND the engine enforces the hard
 * Σ(lines)==net invariant.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RunResult {
  organizationId: string;
  organizationName: string | null;
  periodMonth: string;
  generated: number;
  approved: number;
  sent: number;
  errors: string[];
}

/**
 * EMAIL-1-CRON: auto-approve + auto-send when both env flags are set.
 * Hardcoded env flags chosen instead of per-org settings to keep the
 * demo cron safe by default (opt-in via Vercel env, not a forgettable
 * UI toggle). UI-driven per-org control lands in EMAIL-1-CRON-UI.
 *
 *   STATEMENTS_AUTO_APPROVE=true     auto-approve newly-generated drafts
 *   STATEMENTS_AUTO_SEND=true        auto-send approved statements via Resend
 *
 * Either flag absent → cron stops at "draft" or "approved" as appropriate.
 * STATEMENTS_AUTO_SEND requires RESEND_API_KEY to actually deliver — if
 * Resend is unconfigured, statements stay 'approved' (operator can send
 * manually later via the Finance cabinet).
 */
function shouldAutoApprove(): boolean {
  return process.env.STATEMENTS_AUTO_APPROVE === "true";
}
function shouldAutoSend(): boolean {
  return process.env.STATEMENTS_AUTO_SEND === "true";
}

async function runOnce(periodMonth: string): Promise<RunResult[]> {
  const db = getDb();
  if (!db) return [];

  const orgRows = await db.execute<{ id: string; name: string | null }>(sql`
    SELECT DISTINCT o.id::text AS id, o.name
      FROM organizations o
      JOIN projects p ON p.organization_id = o.id
      JOIN villas v ON v.project_id = p.id
     WHERE EXISTS (SELECT 1 FROM bookings b
                    WHERE b.villa_id = v.id AND b.status IN ('confirmed','checked_in','checked_out')
                      AND date_trunc('month', b.check_in)::date = ${periodMonth}::date)
        OR EXISTS (SELECT 1 FROM expense_lines e
                    WHERE (e.villa_id = v.id OR (e.project_id = p.id AND e.allocation_scope = 'project_pool' AND e.cost_bearer = 'shared_pool'))
                      AND e.status = 'posted' AND e.owner_chargeable
                      AND date_trunc('month', e.expense_date)::date = ${periodMonth}::date)
  `);
  const orgs = rowsOf<{ id: string; name: string | null }>(orgRows);

  const results: RunResult[] = [];
  for (const org of orgs) {
    // SEC-3b — settings / deductions read via requireOrgId() inside the
    // generator must resolve to THIS org, not the internal org.
    await runWithOrgContext(org.id, async () => {
      // The engine requires an existing period; periods belong to a company.
      const periodId = await resolveOrCreatePeriod(db, org.id, periodMonth);
      const rows = await listStatementTargets(db, org.id, periodMonth);
      const awaitingBill = await villasAwaitingBill(db, org.id, periodMonth);
      const result: RunResult = {
        organizationId: org.id,
        organizationName: org.name,
        periodMonth,
        generated: 0,
        approved: 0,
        sent: 0,
        errors: [],
      };
      for (const t of rows) {
        try {
          // Owner commission in force on the period's first day (mig 0202,
          // effective-dated; NULL → 0.2 default in the override). Org-scoped.
          const commissionFraction = await resolveOwnerCommissionAsOf(
            db,
            org.id,
            t.owner_id,
            periodMonth,
          );

          // Call the CANONICAL engine per (owner, VILLA) with the reproduce-cron
          // settingsOverride — byte-exact with the legacy formula generator (proven
          // by tests/statement-cron-replay.test.ts) but enforcing Σ(lines)==net +
          // BigInt half-up rounding. settingsOverride means the org's stored ledger
          // settings are NOT read or mutated.
          const gen = await generateOwnerStatement({
            organizationId: org.id,
            ownerId: t.owner_id,
            villaId: t.villa_id,
            periodId,
            settingsOverride: reproduceCronStatementSettings(commissionFraction),
          });
          if (!gen.ok) continue;
          const r = { statementId: gen.statementId };
          result.generated++;

          // EMAIL-1-CRON: optional auto-approve + auto-send.
          if (shouldAutoApprove() && !awaitingBill.has(t.villa_id)) {
            await db
              .update(ownerStatements)
              .set({
                status: "approved",
                approvedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(ownerStatements.id, r.statementId),
                  eq(ownerStatements.organizationId, org.id),
                ),
              );
            result.approved++;

            if (shouldAutoSend() && isEmailConfigured()) {
              const [ownerRow] = await db
                .select({ name: owners.displayName, email: owners.email })
                .from(owners)
                .where(
                  and(
                    eq(owners.id, t.owner_id),
                    eq(owners.organizationId, org.id),
                  ),
                )
                .limit(1);
              if (ownerRow?.email && ownerRow.email.includes("@")) {
                const send = await sendStatementToOwner(db, {
                  statementId: r.statementId,
                  organizationId: org.id,
                  to: ownerRow.email,
                  actorUserId: null,
                });
                if (send.sent) {
                  result.sent++;
                } else {
                  result.errors.push(
                    `email send failed for ${t.owner_id}: ${send.reason.slice(0, 80)}`,
                  );
                }
              }
            }
          }
        } catch (e) {
          result.errors.push(
            `${t.owner_id}/${t.villa_id}: ${(e as Error).message}`.slice(0, 200),
          );
        }
      }
      results.push(result);
    });
  }
  return results;
}

function previousMonthIso(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const prev = new Date(Date.UTC(y, m - 1, 1));
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export async function GET(request: NextRequest) {
  const auth = verifyCronAuthFromRequest(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.reason ?? "unauthorised" }, { status: 401 });
  }
  // DB-down guard: runOnce() returns [] when the DB is unconfigured, which
  // would report ok:true / totalGenerated:0 — masking the outage on the
  // highest-financial-impact cron. Fail loudly instead.
  if (!getDb()) {
    return NextResponse.json(
      { ok: false, error: "Database is not configured." },
      { status: 503 },
    );
  }
  const url = new URL(request.url);
  const periodMonth = url.searchParams.get("period") ?? previousMonthIso();
  try {
    const results = await runOnce(periodMonth);
    const totalGenerated = results.reduce((s, r) => s + r.generated, 0);
    return NextResponse.json({
      ok: true,
      periodMonth,
      orgs: results.length,
      totalGenerated,
      results,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error).message },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
