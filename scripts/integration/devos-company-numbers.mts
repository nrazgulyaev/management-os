// Dev OS numbers and lists stay inside the caller's company, on a THROWAWAY local
// Postgres. Company B holds the data; A must see its own single rows, EMPTY zeros.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

globalThis.fetch = (async (url: string | URL) => {
  throw new Error(`network disabled in test: ${String(url)}`);
}) as typeof fetch;

const A = await makeOrg("NumA", "developer");
const B = await makeOrg("NumB", "developer");
const EMPTY = await makeOrg("NumE", "developer");
const rows: Array<[typeof A, string, number]> = [[A, "a", 1], [B, "b", 3]];
for (const [w, k, n] of rows) {
  for (let i = 0; i < n; i++) {
    for (const st of ["hot", "reservation", "contract"]) {
      await sql`insert into leads (organization_id, lead_code, lifecycle_status, lifecycle_status_changed_at) values (${w.orgId}, ${`L-${tag}-${k}-${st}-${i}`}, ${st}, now())`;
    }
    await sql`insert into guest_reviews (organization_id, source, reviewer_display_name, rating, sentiment, status, owner_visible)
      values (${w.orgId}, 'manual', ${`Guest of ${k}`}, 2, 'negative', 'published', true)`;
    for (const key of ["marketing_assistant", "daily_digest", "housekeeping_scheduler", "concierge_handoff"]) {
      await sql`insert into agent_outputs (organization_id, output_code, agent_key, output_category, title, summary, detailed_output)
        values (${w.orgId}, ${`O-${tag}-${k}-${key}-${i}`}, ${key}, 'post', ${`Secret of ${k}`}, 'x', '{}')`;
    }
  }
}
await sql`insert into risk_radar_alerts (organization_id, alert_code, detection_source, alert_category, severity, title, description, detection_method)
  values (${B.orgId}, ${"R-" + tag}, 'rule_based', 'cash_flow', 'high', 'B only', 'x', ${"method-" + tag})`;

const { loadSalesCabinet } = await import("../../src/lib/development/server/cabinets/sales-cabinet-queries");
const { loadMarketingAssistantDrafts } = await import("../../src/lib/development/server/ai/marketing-assistant-queries");
const { loadDailyDigestOutputs } = await import("../../src/lib/development/server/ai/daily-digest-queries");
const { loadHousekeepingSchedulerOutputs } = await import("../../src/lib/development/server/ai/housekeeping-scheduler-queries");
const { loadOwnerCabinet } = await import("../../src/lib/development/server/cabinets/owner-cabinet-queries");
const { listOpenDedupeKeys } = await import("../../src/lib/development/server/risk-radar/risk-radar-queries");

for (const [w, name, n] of [[A, "A", 1], [B, "B", 3], [EMPTY, "empty", 0]] as const) {
  loginAs(w);
  const c = await loadSalesCabinet(null);
  const got = [c.hotLeadsCount, c.reservationsThisMonth, c.contractsThisMonth];
  check(`sales cabinet of ${name}: hot, reservations, contracts`, got.every((x) => x === n), got.join("/"));
  const own = `Secret of ${name.toLowerCase()}`;
  for (const [label, load] of [
    ["AI drafts", loadMarketingAssistantDrafts], ["daily digest", loadDailyDigestOutputs], ["housekeeping", loadHousekeepingSchedulerOutputs],
  ] as const) {
    const list = await load({ limit: 20 });
    check(`${label} of ${name}`, list.length === n && list.every((r) => ("title" in r ? r.title : own) === own), String(list.length));
  }
  const owner = await loadOwnerCabinet();
  check(`guest reviews of ${name}`, owner.reviewsCount === n && owner.alerts.length === n
    && owner.alerts.every((a) => a.detail.endsWith(`Guest of ${name.toLowerCase()}`)), String(owner.reviewsCount));
  check(`risk radar keys of ${name}`, (await listOpenDedupeKeys()).has("method-" + tag) === (name === "B"));
}
await done();
