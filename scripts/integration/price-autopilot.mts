// Price autopilot on a THROWAWAY local Postgres: modes, limits, hand prices, channel queue,
// results, competitors, the assistant (its HTTP call is imitated), two companies. Run with
//   AI_DRY_RUN=0 ANTHROPIC_API_KEY=test-key-0000 AIRROI_API_KEY=test-key-0000
// next to the usual variables (see _harness/world.mts). Needs migration 0270.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

// ---- the outside world ----
let answer: unknown = null;
let brief: Record<string, any> = {};
let system = "";
let listing: () => Response = () => new Response("{}", { status: 404 });
globalThis.fetch = (async (url: unknown, init?: { body?: string }) => {
  if (String(url).startsWith("https://api.airroi.com/")) return listing();
  const body = JSON.parse(init!.body!);
  system = JSON.stringify(body.system ?? body.messages);
  brief = JSON.parse(body.messages.at(-1).content[0]?.text ?? body.messages.at(-1).content);
  return new Response(JSON.stringify({ model: "claude-sonnet-4-6", content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }], usage: { input_tokens: 100, output_tokens: 50 }, stop_reason: "end_turn" }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const A = await import("../../src/features/price-autopilot/actions");
const { runAutopilot } = await import("../../src/features/price-autopilot/run");
const { runPriceReviewJob } = await import("../../src/features/price-autopilot/assistant");
const { loadAutopilotPage } = await import("../../src/features/price-autopilot/view");
const { quoteDynamicStay, loadChannelNights } = await import("../../src/features/dynamic-pricing/services");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const later = (days: number) => new Date(Date.now() + days * 86_400_000);
const M = await makeOrg("PAA", "management");
const O = await makeOrg("PAB", "management");
const H = await makeOrg("PAH", "management", ["housekeeper"]);
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const villa = async (org: string, code: string, min: number | null) => {
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${code.toLowerCase() + "p" + tag}, ${code}, 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), ${code}, ${code.toLowerCase() + tag}, ${code}, 2, 'ready') returning id`;
  const [r] = await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, min_rate_minor, currency, status) values (${org}, ${"PA" + code + tag}, ${code + tag}, 'villa', ${v.id}, 20000, ${min}, 'USD', 'active') returning id`;
  await sql`insert into pricing_min_stay_rules (organization_id, rule_set_id, name, min_los, status) values (${org}, ${r.id}, 'Three nights', 3, 'active')`;
  return v.id as string;
};
const v1 = await villa(M.orgId, "P1", 12000);
const v2 = await villa(M.orgId, "P2", null);
const foreign = await villa(O.orgId, "PX", 12000);
let n = 0;
const book = async (v: string, from: number, to: number, amount = 1000) =>
  (await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount) values (${M.orgId}, ${v}, ${"PA" + tag + ++n}, 'confirmed', ${day(from)}, ${day(to)}, ${to - from}, 'USD', ${amount}) returning id`)[0].id as string;
await book(v1, 20, 23);
await book(v1, 25, 28);
// The villa sells on a channel: changes have to reach its queue.
const [acc] = await sql`insert into channel_transport_accounts (organization_id, provider, environment, credentials) values (${M.orgId}, 'channex', 'staging', '{}') returning id`;
await sql`insert into channel_villa_links (organization_id, villa_id, account_id, external_property_id, external_room_type_id, currency) values (${M.orgId}, ${v1}, ${acc.id}, ${"p" + tag}, ${"r" + tag}, 'USD')`;
const queue = async () => {
  const rows = await sql`select reason, date_from::text as f, date_to::text as t from channel_outbox where villa_id = ${v1} and kind = 'rates'`;
  await sql`delete from channel_outbox where villa_id = ${v1}`;
  return rows;
};
await queue();

const moves = (v: string) => sql`select stay_date::text as d, state, percent, min_stay, reasons, held, rule_minor::int as rule, price_minor::int as price from villa_price_moves where villa_id = ${v} order by stay_date`;
const quote = async (from: number, to: number) => (await quoteDynamicStay({ villaId: v1, checkIn: day(from), checkOut: day(to) })).stay;
const last = { name: "Last minute", villaIds: null, conditions: { ahead: { from: 0, to: 6 } }, effect: { price: { percent: -20 } } };

// ---- who may, and what ----
loginAs(H);
check("a cleaner cannot switch it on", !(await A.setModeAction({ mode: "auto" })).ok);
loginAs(M);
check("a scenario for somebody else's villa is refused", !(await A.saveScenarioAction({ id: null, scenario: { ...last, villaIds: [foreign] } })).ok);
check("a scenario is saved while everything is off", (await A.saveScenarioAction({ id: null, scenario: last })).ok && (await moves(v1)).length === 0);
const preview = await A.previewScenarioAction(last);
check("the preview counts nights and shows the price", preview.ok && preview.preview.nights === 14 && preview.preview.examples[0].from === 20000 && preview.preview.examples[0].to === 16000, JSON.stringify(preview));

// ---- suggestions ----
check("suggestions are switched on", (await A.setModeAction({ mode: "suggest" })).ok);
let m1 = await moves(v1);
check("every suggested night shows its whole change", m1.length === 7 && m1.every((r) => r.state === "idea" && r.percent === -20 && r.price === 16000), JSON.stringify(m1[0]));
check("the price for guests stays", (await quote(0, 3)).totalMinor === 60000n);
check("nothing goes to channels", (await queue()).length === 0);

// ---- automatic ----
check("automatic is switched on", (await A.setModeAction({ mode: "auto" })).ok);
m1 = await moves(v1);
check("on the first day only a step", m1.length === 7 && m1.every((r) => r.state === "live" && r.percent === -10 && r.held === "daily"), JSON.stringify(m1[0]));
check("a guest gets the new price", (await quote(0, 3)).totalMinor === 54000n);
const sentNights = await loadChannelNights({ villaId: v1, organizationId: M.orgId, from: day(0), to: day(8), channelKeys: ["airbnb"] });
check("so does a channel", sentNights!.byChannel.get("airbnb")![0].priceMinor === 18000n && sentNights!.byChannel.get("airbnb")![7].priceMinor === 20000n);
const q = await queue();
check("the change is in the channel queue, once", q.length === 1 && q[0].reason === "autopilot", JSON.stringify(q));
check("a villa without a lowest price is left alone", (await moves(v2)).length === 0);
await runAutopilot(M.orgId);
await runAutopilot(M.orgId);
check("a pass that changes nothing writes and sends nothing", (await queue()).length === 0 && (await sql`select 1 from pricing_autopilot_log where organization_id = ${M.orgId} and kind = 'nights'`).length === 1);
const next = later(1);
await runAutopilot(M.orgId, next);
const tomorrow = await moves(v1);
check("the next day it goes on to the full change", tomorrow.find((r) => r.d === day(2))!.percent === -20 && tomorrow.find((r) => r.d === day(7))!.percent === -10, JSON.stringify(tomorrow.map((r) => [r.d, r.percent])));
await queue();

// ---- hand prices win ----
await sql`insert into villa_rate_overrides (organization_id, villa_id, stay_date, nightly_rate_minor, currency) values (${M.orgId}, ${v1}, ${day(3)}, 33000, 'USD')`;
check("a price typed by hand wins at once", (await quote(3, 6)).nightly[0].finalRateMinor === 33000n);
await runAutopilot(M.orgId, next);
check("and the autopilot drops its own", !(await moves(v1)).some((r) => r.d === day(3)));

// ---- sold nights ----
const sold = await sql`insert into bookings (organization_id, villa_id, booking_code, status, check_in, check_out, nights, currency, gross_amount, created_at) values (${M.orgId}, ${v1}, ${"PAS" + tag}, 'confirmed', ${day(4)}, ${day(6)}, 2, 'USD', 320, ${later(1.01)}) returning id`;
await runAutopilot(M.orgId, later(1.02));
check("a sold night keeps the change it was sold with", (await moves(v1)).filter((r) => [day(4), day(5)].includes(r.d)).every((r) => r.state === "live" && r.percent === -20));
let page = await loadAutopilotPage(M.orgId, v1);
const lm = page.scenarios.find((s) => s.draft.name === "Last minute")!;
check("the scenario shows what it sold", lm.sold === 2 && lm.paid[0]?.includes("320") && lm.versus[0]?.includes("80"), JSON.stringify([lm.sold, lm.paid, lm.versus]));
check("bookings from before the change do not count", page.pickup!.last.nights >= 6 && lm.sold === 2);

// ---- a short gap ----
check("a gap cannot be booked by the rules", (await quote(23, 25)).reason === "min_los");
await A.saveScenarioAction({ id: null, scenario: { name: "Short gap", villaIds: [v1], conditions: { gap: 2 }, effect: { price: { percent: 5 }, fitGap: true } } });
check("with the scenario it can", (await quote(23, 25)).reason === "ok" && (await quote(23, 25)).totalMinor === 42000n, (await quote(23, 25)).reason);
check("one night of it still cannot", (await quote(23, 24)).reason === "min_los");

// ---- competitors ----
const rival = await A.addCompetitorAction({ name: "Villa Next Door", link: "https://www.airbnb.com/rooms/12345678?adults=2", bedrooms: 2, villaIds: null });
check("a wrong listing number is said", rival.ok && rival.warning === "No Airbnb listing with this number.", JSON.stringify(rival));
const [c1] = await sql`select * from pricing_competitors where organization_id = ${M.orgId}`;
check("the number is read from the link", c1.listing_id === "12345678");
check("a link that runs code is refused", !(await A.addCompetitorAction({ name: "Bad", link: "javascript:alert(1)", bedrooms: null, villaIds: null })).ok);
const typedRates = await A.typeCompetitorRatesAction({ id: c1.id, from: day(-3), to: day(60), price: 250, currency: "USD" });
check("prices are typed for nights from today", typedRates.ok && typedRates.nights === 61, JSON.stringify(typedRates));
await A.saveScenarioAction({ id: null, scenario: { name: "Room to grow", villaIds: [v1], conditions: { ahead: { from: 40, to: 45 }, market: { side: "below", percent: 20 } }, effect: { price: { market: 0 } } } });
const market = (await moves(v1)).find((r) => r.d === day(42));
check("the price goes towards competitors, within the limits", market?.percent === 10 && market.reasons[0].percent === 25, JSON.stringify(market));
await sql`update pricing_competitors set checked_at = null where id = ${c1.id}`;
listing = () => new Response(JSON.stringify({ currency: "USD", results: [{ date: day(42), rate: 150 }, { date: day(43), rate: null }, { date: day(400), rate: 90 }] }), { status: 200 });

// ---- the assistant ----
check("without a plan it says why it cannot answer", !!(await loadAutopilotPage(M.orgId, v1)).blocked);
await sql`insert into org_subscriptions (organization_id, plan_code, status) values (${M.orgId}, 'pro', 'active')`;
await A.saveSettingsAction({ maxChange: 25, maxDaily: 10, aiApplies: false, aiEveryHours: 6, instructions: "Never lower New Year." });
answer = { summary: "Fridays sell first.", findings: ["Two nights sold"], proposals: [
  { action: "create", scenario: { name: "Fridays", villas: ["V1"], conditions: { weekdays: [5] }, effect: { price: { percent: 8 } } }, why: "Fridays go first." },
  { action: "pause", id: "S1", why: "Too deep." },
] };
const asked = await A.askAssistantAction({ request: "Raise Fridays" });
check("a request gives proposals", asked.ok, JSON.stringify(asked));
check("the assistant sees instructions, scenarios and results, and no guest", brief.instructions === "Never lower New Year." && brief.request === "Raise Fridays" && brief.scenarios[0].results.nights_sold === 2 && !JSON.stringify(brief).includes("@") && system.includes("nightly prices"), JSON.stringify(brief.scenarios?.[0]));
page = await loadAutopilotPage(M.orgId, v1);
const [create, pause] = page.notes[0].proposals;
check("nothing changes until a person agrees", create.status === "open" && page.scenarios.every((s) => s.draft.name !== "Fridays" && s.isOn));
loginAs(O);
check("another company cannot apply it", !(await A.decideProposalAction({ id: create.id, to: "apply" })).ok);
check("nor touch the scenario", !(await A.setScenarioAction({ id: lm.id, to: "off" })).ok && (await loadAutopilotPage(O.orgId, undefined)).scenarios.length === 0);
loginAs(M);
const twice = await Promise.all([A.decideProposalAction({ id: create.id, to: "apply" }), A.decideProposalAction({ id: create.id, to: "apply" })]);
check("applied twice at once, it makes one scenario", twice.filter((r) => r.ok).length === 1 && (await sql`select 1 from pricing_scenarios where organization_id = ${M.orgId} and name = 'Fridays'`).length === 1);
check("a pause is applied and taken back", (await A.decideProposalAction({ id: pause.id, to: "apply" })).ok && !(await loadAutopilotPage(M.orgId, v1)).scenarios[0].isOn && (await A.decideProposalAction({ id: pause.id, to: "undo" })).ok && (await loadAutopilotPage(M.orgId, v1)).scenarios[0].isOn);
const fridays = (await loadAutopilotPage(M.orgId, v1)).scenarios.find((s) => s.draft.name === "Fridays")!;
await A.saveScenarioAction({ id: fridays.id, scenario: { ...fridays.draft, effect: { price: { percent: 6 } } } });
check("an edit made by hand is not undone over", !(await A.decideProposalAction({ id: create.id, to: "undo" })).ok);

answer = "I am sorry, I cannot.";
check("an answer that is not JSON is an error, not a change", !(await A.askAssistantAction({ request: "Anything" })).ok);
await A.saveSettingsAction({ maxChange: 25, maxDaily: 10, aiApplies: true, aiEveryHours: 6, instructions: "" });
answer = { summary: "Last minute works.", findings: [], proposals: [{ action: "change", id: "S1", scenario: { name: "Last minute", villas: null, conditions: { ahead: { from: 0, to: 4 } }, effect: { price: { percent: -15 } } }, why: "Closer nights are enough." }] };
const job = await runPriceReviewJob({} as never, M.orgId);
check("the job reads competitors and applies the edit it is allowed to", job.status === "success" && job.metrics.competitorsRead === 1 && (await loadAutopilotPage(M.orgId, v1)).scenarios[0].draft.conditions.ahead!.to === 4, JSON.stringify(job));
const read = await sql`select stay_date::text as d, price_minor::int as p, source from pricing_competitor_rates where competitor_id = ${c1.id} and source = 'airroi'`;
check("a read price replaces the typed one; empty and far nights are skipped", read.length === 1 && read[0].d === day(42) && read[0].p === 15000, JSON.stringify(read));
const again = await runPriceReviewJob({} as never, M.orgId);
check("the next review waits for its hour", again.metrics.reviews === 0 && again.metrics.competitorsRead === 0, JSON.stringify(again));

// ---- off ----
// The days played through above lie in the future; bring the sale back to today.
await sql`update villa_price_moves set since_at = now() - interval '1 hour' where villa_id = ${v1} and stay_date in (${day(4)}, ${day(5)})`;
await sql`update bookings set created_at = now() - interval '1 minute' where id = ${sold[0].id}`;
await queue();
check("it is switched off", (await A.setModeAction({ mode: "off" })).ok);
check("prices are back to the rules at once", (await quote(0, 3)).totalMinor === 60000n);
const back = await queue();
check("and channels are told", back.length === 1 && back[0].reason === "autopilot", JSON.stringify(back));
check("what was sold stays in the results", (await loadAutopilotPage(M.orgId, v1)).scenarios[0].sold === 2);
await runAutopilot(M.orgId);
check("a late pass changes nothing", (await sql`select 1 from villa_price_moves where organization_id = ${M.orgId} and state = 'live'`).length === 0);
await done();
