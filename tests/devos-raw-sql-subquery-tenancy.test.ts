/**
 * The Sales manager cabinet counted hot leads, reservations and contracts of
 * every company: three of the five counts in one statement had no organisation
 * predicate. sec-2b missed it because it accepts a statement as soon as
 * organization_id appears anywhere in it. The Schedule page listed the projects
 * of every company: no test read raw SQL in pages at all.
 *
 * Rule enforced here, for Dev OS pages and server modules: every SELECT level of
 * a raw sql template that reads a tenant table must itself
 *   - name organization_id, or
 *   - pick rows by a key (x_id = ..., id = ...), or
 *   - be a grouped aggregate joined to an outer, filtered query, or
 *   - take its conditions from an interpolated "where" fragment.
 * Jobs under cron/ sweep all companies on purpose and are not checked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const SCHEMA_DIR = "src/lib/db/schema/";
const tenantTables = new Set<string>();
for (const f of readdirSync(SCHEMA_DIR)) {
  if (!f.endsWith(".ts")) continue;
  const s = readFileSync(SCHEMA_DIR + f, "utf8");
  for (const m of s.matchAll(/pgTable\(\s*"([a-z0-9_]+)"([\s\S]*?)\n\);/g)) {
    if (m[2].includes("organizationId:")) tenantTables.add(m[1]);
  }
}

/** Splits a statement into its parenthesis levels; a nested query leaves <sub> behind. */
function selectLevels(statement: string): string[] {
  const stack = [""];
  const levels: string[] = [];
  for (const c of statement) {
    if (c === "(") stack.push("");
    else if (c === ")" && stack.length > 1) {
      const inner = stack.pop() ?? "";
      const nested = /\bfrom\b/i.test(inner);
      if (nested) levels.push(inner);
      stack[stack.length - 1] += nested ? " <sub> " : `(${inner})`;
    } else stack[stack.length - 1] += c;
  }
  return [...levels, ...stack];
}

function unscopedReads(source: string): Array<{ line: number; tables: string }> {
  const found: Array<{ line: number; tables: string }> = [];
  for (const m of source.matchAll(/\bsql(?:<[^>`]*>)?`([^`]*)`/g)) {
    const statement = m[1]
      .replace(/--[^\n]*/g, "")
      // an interpolation is one token: keep its name, drop its brackets
      .replace(/\$\{([^}]*)\}/g, (_, e: string) => "$" + e.replace(/[^A-Za-z]+/g, "_"));
    for (const level of selectLevels(statement)) {
      const tables = [...level.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_]*)/gi)]
        .map((t) => t[1])
        .filter((t) => tenantTables.has(t));
      if (!tables.length) continue;
      const scoped =
        /organization_id/i.test(level) ||
        /\$\w*(?:where|cond|scope|org|ownedRow)/i.test(level) ||
        /(?:where|and)\s+(?:\w+\.)?(?:id|\w+_id)\s*(?:=|in\b)/i.test(level) ||
        /\bgroup by\s+(?:\w+\.)?\w+_id\s*$/i.test(level.trim());
      if (!scoped) {
        found.push({ line: source.slice(0, m.index).split("\n").length, tables: tables.join(",") });
      }
    }
  }
  return found;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "cron" ? [] : files(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Reads the rule cannot see through, or that cover all companies on purpose. */
const S = "src/lib/development/server/";
const ALLOWED: Record<string, string> = {
  [`${S}ai/agent-runner.ts (agent_outputs)`]: "next output code, unique across companies",
  [`${S}bulk-import/import-actions.ts (bulk_import_jobs)`]: "next job code, unique across companies",
  [`${S}notifications/notification-actions.ts (notification_dispatch_log)`]: "next dispatch code, unique across companies",
  [`${S}offline-sync/sync-actions.ts (offline_action_queue)`]: "next action code, unique across companies",
  [`${S}notifications/notification-dispatcher.ts (notification_dispatch_log)`]: "delivery job, sends for every company",
  [`${S}usage/usage-actions.ts (api_request_log)`]: "cleanup job, deletes old rows of every company",
  [`${S}marketing/marketing-summary-queries.ts (marketing_lead_sources)`]: "source names; only sources with the company's own leads or spend are kept",
  [`${S}punch-list/punch-queries.ts (punch_items)`]: "conditions joined from an array that starts with organization_id",
  ["src/app/(development-app)/development-os/cabinets/procurement-manager/_procurement-analyst-band.ts (agent_outputs)"]: "scoped with ownedRow()",
  [`${S}sales/deal-room.ts (contract_groups,contacts,projects)`]: "shared SELECT head, both users add organization_id",
};

test("the check sees a subquery that forgot the company", () => {
  const leaky =
    "sql`SELECT (SELECT COUNT(*) FROM leads WHERE lifecycle_status = 'hot') AS hot, (SELECT COUNT(*) FROM leads WHERE leads.organization_id = ${orgId}) AS total`";
  assert.equal(unscopedReads(leaky).length, 1);
  const list = "sql`SELECT p.name FROM projects p JOIN work_packages w ON w.project_id = p.id GROUP BY p.id, p.name`";
  assert.equal(unscopedReads(list).length, 1);
  assert.equal(unscopedReads("sql`SELECT p.name FROM projects p WHERE p.organization_id = ${orgId}`").length, 0);
});

test("every SELECT level in Dev OS raw SQL is limited to the caller's company", () => {
  const offenders: string[] = [];
  for (const dir of ["src/lib/development/server", "src/app/(development-app)"]) {
    for (const p of files(dir)) {
      for (const r of unscopedReads(readFileSync(p, "utf8"))) {
        if (!ALLOWED[`${p} (${r.tables})`]) offenders.push(`${p}:${r.line} (${r.tables})`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("AI outputs shown in cabinets are read for the caller's company only", () => {
  for (const f of [
    "marketing-assistant-queries",
    "daily-digest-queries",
    "concierge-handoff-queries",
    "housekeeping-scheduler-queries",
  ]) {
    const s = readFileSync(`src/lib/development/server/ai/${f}.ts`, "utf8");
    assert.match(s, /eq\(agentOutputs\.organizationId, orgId\)/, f);
  }
});
