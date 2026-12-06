/**
 * PLAT-6 — trial plan could only use the owner cabinet (4 plan_features rows).
 * PLAT-7 — 0098–0102 were stamped but never executed; migrate.ts kept the old
 *          applied_by on a forced re-run so the registry could not tell.
 * AUTH-1 — recovery e-mails linked to the request Host (and Supabase fell back
 *          to Site URL = localhost); links now use APP_BASE_URL in production.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const MIG = "drizzle/0191_trial_plan_and_md5_agents.sql";

test("0191: trial mirrors pro features (not limits) with trial-sized limits", () => {
  const sql = read(MIG);
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
  assert.match(sql, /SELECT 'trial', pf\."flag_code"[\s\S]+WHERE pf\."plan_code" = 'pro'\s+AND pf\."flag_code" NOT LIKE 'limit\.%'/);
  for (const [flag, v] of [["villa_count", 3], ["project_count", 2], ["user_seats", 5], ["ai_monthly_usd", 25]] as const) {
    assert.match(sql, new RegExp(`\\('trial', 'limit\\.${flag}', true, ${v}\\)`));
  }
  // SSO / dedicated quota are not in pro, so never copied to trial.
  assert.doesNotMatch(sql, /'trial', 'feature\.sso'/);
});

test("0191: repeats 0098–0102 verbatim and idempotently", () => {
  const sql = read(MIG);
  for (const key of ["investor_copilot", "front_office_copilot", "housekeeping_scheduler", "concierge_handoff", "security_copilot"]) {
    assert.match(sql, new RegExp(`\\('${key}', 'AI `), key);
  }
  assert.equal((sql.match(/ON CONFLICT \(agent_key\) DO NOTHING;/g) ?? []).length, 5);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS "agent_configurations_agent_type_check"/);
  // Only the outer transaction — the source files' BEGIN/COMMIT were stripped.
  assert.equal((sql.match(/^BEGIN;$/gm) ?? []).length, 1);
  assert.equal((sql.match(/^COMMIT;$/gm) ?? []).length, 1);
  for (const f of ["0098_md_5_investor_copilot", "0102_md_5_security_copilot"]) {
    const body = read(`drizzle/${f}.sql`);
    const insert = body.slice(body.indexOf("INSERT INTO"), body.indexOf("ON CONFLICT"));
    assert.ok(sql.includes(insert), `${f} body copied verbatim`);
  }
});

test("migrate.ts records who actually executed a forced re-run", () => {
  const m = read("scripts/migrate.ts");
  assert.match(m, /client.unsafe\(PIN_SEARCH_PATH \+ sqlText\)/);
  assert.match(m, /SET search_path TO "\$user", public, extensions;/);
  assert.match(m, /ON CONFLICT \(filename\) DO UPDATE SET applied_at = now\(\), applied_by = EXCLUDED\.applied_by/);
});

test("AUTH-1: both recovery senders use the APP_BASE_URL-based helper", () => {
  const helper = read("src/lib/auth/email-link-origin.ts");
  assert.match(helper, /^import "server-only";/);
  assert.match(helper, /process\.env\.APP_BASE_URL/);
  assert.match(helper, /NODE_ENV === "production"/);
  assert.match(helper, /\/auth\/confirm\?next=\/reset-password/);
  for (const p of ["src/features/auth/actions.ts", "src/lib/platform-users/actions.ts"]) {
    const src = read(p);
    assert.match(src, /redirectTo: await passwordRecoveryRedirectUrl\(\)/, p);
    assert.doesNotMatch(src, /async function requestOrigin/, p);
  }
});

test("pricing FAQ describes what the trial includes", () => {
  assert.match(read("src/lib/marketing/pricing-tiers.ts"), /trial includes every Scale feature[^"]+3 villas, 2 projects and 5 seats/);
});
