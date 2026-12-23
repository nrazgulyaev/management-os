// Partner reservations API (/api/partner/v1/*) through the real route handlers on a THROWAWAY local Postgres:
// explicit scopes ('*' and mcp:read refused), availability == app engine, quote == app pricing function,
// inquiry = exactly one expiring hold (idempotent, blocks availability, expiry frees it), org isolation, rate limit, request log.
// Run: env -i PATH="$PATH" HOME="$HOME" LC_ALL=C NODE_ENV=test NODE_OPTIONS="--require <bigint.cjs>" \
//   DATABASE_URL=postgres://postgres@localhost:54329/t_w10e npx tsx --conditions=react-server \
//   --import ./scripts/integration/_harness/register.mjs scripts/integration/partner-api.mts
import { randomUUID } from "node:crypto";
import { sql, check, done, makeOrg, tag } from "./_harness/world.mts";

globalThis.fetch = (async () => {
  throw new Error("network disabled in integration test");
}) as typeof fetch;

const A = await makeOrg("PartnerA", "management");
const B = await makeOrg("PartnerB", "management");
const { generateApiKey } = await import("../../src/lib/development/server/api/api-key-helpers");
const villasRoute = await import("../../src/app/api/partner/v1/villas/route");
const availRoute = await import("../../src/app/api/partner/v1/availability/route");
const quoteRoute = await import("../../src/app/api/partner/v1/quote/route");
const inqRoute = await import("../../src/app/api/partner/v1/inquiries/route");
const inqIdRoute = await import("../../src/app/api/partner/v1/inquiries/[id]/route");
const { quoteDynamicCalendar, quoteDynamicStay } = await import("../../src/features/dynamic-pricing/services");
const { runDirectBookingExpiry } = await import("../../src/features/direct-booking/expiry");

const iso = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function mkKey(orgId: string, userId: string, scopes: string[], perMinute = 600) {
  const k = generateApiKey("test");
  const [row] = await sql`insert into api_keys (organization_id, key_label, key_type, key_prefix, key_hash, key_last_4, scopes, created_by, rate_limit_per_minute)
            values (${orgId}, 'partner test', 'test', ${k.prefix}, ${k.hash}, ${k.last4}, ${scopes}, ${userId}, ${perMinute}) returning id`;
  return { full: k.fullKey, id: row.id as string };
}
const readA = await mkKey(A.orgId, A.userId, ["partner:read"]);
const inqA = await mkKey(A.orgId, A.userId, ["partner:inquiry"]);
const bothA = await mkKey(A.orgId, A.userId, ["partner:read", "partner:inquiry"]);
const starA = await mkKey(A.orgId, A.userId, ["*"]);
const mcpA = await mkKey(A.orgId, A.userId, ["mcp:read", "mcp:draft"]);
const bothB = await mkKey(B.orgId, B.userId, ["partner:read", "partner:inquiry"]);

async function seed(orgId: string, mark: string) {
  return sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [p] = await tx`insert into projects (organization_id, slug, name, location) values (${orgId}, ${"p-" + mark + tag}, ${"Project " + mark}, 'Canggu') returning id`;
    const [v] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms, asset_attributes)
                          values (${p.id}, ${"v-" + mark + tag}, ${"U-" + mark + tag}, ${"Villa " + mark}, ${randomUUID()}, 'ready', 3, ${sql.json({ max_guests: 6 })}) returning id`;
    const [arch] = await tx`insert into villas (project_id, slug, unit_code, name, asset_type_id, status, bedrooms)
                          values (${p.id}, ${"va-" + mark + tag}, ${"UA-" + mark + tag}, ${"Archived " + mark}, ${randomUUID()}, 'archived', 1) returning id`;
    const [rs] = await tx`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, status, currency, base_rate_minor)
                          values (${orgId}, ${"RS-" + mark + tag}, 'Base', 'villa', ${v.id}, 'active', 'USD', 25000) returning id`;
    await tx`insert into pricing_day_of_week_rules (organization_id, rule_set_id, weekday, modifier_type, modifier_value_numeric, status)
             values (${orgId}, ${rs.id}, 5, 'percent', 20, 'active'), (${orgId}, ${rs.id}, 6, 'percent', 20, 'active')`;
    await tx`insert into villa_photos (villa_id, organization_id, url, kind, position) values (${v.id}, ${orgId}, 'https://img.example.test/a.jpg', 'hero', 0), (${v.id}, ${orgId}, 'http://insecure.test/b.jpg', 'gallery', 1)`;
    const [g] = await tx`insert into guests (full_name, email, phone, organization_id) values (${"Guest " + mark}, ${"g-" + mark + tag + "@x.test"}, '+62000', ${orgId}) returning id`;
    await tx`insert into bookings (villa_id, organization_id, guest_id, booking_code, status, check_in, check_out, nights, currency, gross_amount)
             values (${v.id}, ${orgId}, ${g.id}, ${"BK-" + mark + tag}, 'confirmed', ${iso(40)}, ${iso(43)}, 3, 'USD', 900)`;
    await tx`insert into villa_calendar_blocks (villa_id, organization_id, block_type, starts_at, ends_at, title, status)
             values (${v.id}, ${orgId}, 'maintenance_block', ${iso(50) + "T00:00:00Z"}, ${iso(52) + "T00:00:00Z"}, 'Pool works', 'active')`;
    return { villaId: v.id as string, archivedId: arch.id as string };
  });
}
const sa = await seed(A.orgId, "A");
const sb = await seed(B.orgId, "SECRETB");

async function call(handler: (r: Request, c?: never) => Promise<Response>, key: string | null, url: string, init: RequestInit = {}, ctx?: unknown) {
  const res = await (handler as (r: Request, c?: unknown) => Promise<Response>)(
    new Request(`http://localhost${url}`, { ...init, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(init.headers ?? {}) } }),
    ctx,
  );
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, headers: res.headers, text };
}
const get = (h: any, key: string | null, path: string) => call(h, key, path);
const post = (key: string | null, body: unknown, idem?: string) =>
  call(inqRoute.POST as any, key, "/api/partner/v1/inquiries", {
    method: "POST",
    headers: { "content-type": "application/json", ...(idem ? { "idempotency-key": idem } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const getInq = (key: string | null, id: string) =>
  call(inqIdRoute.GET as any, key, `/api/partner/v1/inquiries/${id}`, {}, { params: Promise.resolve({ id }) });

// ---------- auth + scopes ----------
check("no Authorization -> 401 + JSON envelope", (await get(villasRoute.GET, null, "/api/partner/v1/villas")).status === 401);
const bad = await get(villasRoute.GET, "arq_live_notarealkey", "/api/partner/v1/villas");
check("garbage key -> 401 error.code=unauthorized", bad.status === 401 && bad.json?.error?.code === "unauthorized" && !!bad.json?.request_id);
const star = await get(villasRoute.GET, starA.full, "/api/partner/v1/villas");
check("'*' key REFUSED (403 forbidden)", star.status === 403 && star.json?.error?.code === "forbidden", star.text.slice(0, 120));
check("'*' key refused on inquiries POST too", (await post(starA.full, {}, "idem-star-0001")).status === 403);
check("mcp:read+mcp:draft key refused (403)", (await get(villasRoute.GET, mcpA.full, "/api/partner/v1/villas")).status === 403);
check("partner:inquiry-only key cannot read villas (403)", (await get(villasRoute.GET, inqA.full, "/api/partner/v1/villas")).status === 403);
check("partner:read-only key cannot POST inquiries (403)", (await post(readA.full, {}, "idem-read-0001")).status === 403);

// ---------- villas ----------
const vl = await get(villasRoute.GET, readA.full, "/api/partner/v1/villas");
const vids = (vl.json?.data ?? []).map((x: any) => x.id);
check("villas: 200, only org A's bookable villa (no archived, no org B)", vl.status === 200 && vids.length === 1 && vids[0] === sa.villaId, vl.text.slice(0, 200));
const v0 = vl.json?.data?.[0];
check("villas: name/area/bedrooms/max_guests/currency", v0?.name === "Villa A" && v0?.area === "Canggu" && v0?.bedrooms === 3 && v0?.max_guests === 6 && v0?.currency === "USD");
check("villas: only https photo URLs", JSON.stringify(v0?.photos) === JSON.stringify(["https://img.example.test/a.jpg"]));
check("villas: B sees only B", ((await get(villasRoute.GET, bothB.full, "/api/partner/v1/villas")).json?.data ?? []).every((x: any) => x.id === sb.villaId));
check("villas: limit>200 -> 400", (await get(villasRoute.GET, readA.full, "/api/partner/v1/villas?limit=500")).status === 400);

// ---------- availability == app engine ----------
const from = iso(30), to = iso(90);
const av = await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${from}&to=${to}`);
check("availability: 200, 60 nights", av.status === 200 && av.json?.nights?.length === 60, av.text.slice(0, 160));
const app = await quoteDynamicCalendar({ villaId: sa.villaId, startDate: from, days: 60, channelKey: "direct", organizationId: A.orgId });
const appMap = new Map(app.cells.map((c) => [c.date, c.available]));
const same = av.json.nights.every((n: any) => appMap.get(n.date) === n.available) && app.cells.length === 60;
check("availability equals app engine (quoteDynamicCalendar) night by night", same);
const nm = new Map<string, boolean>(av.json.nights.map((n: any) => [n.date, n.available]));
check("availability: booking nights (+40..+42) and block nights (+50,+51) unavailable; +43 available",
  !nm.get(iso(40)) && !nm.get(iso(41)) && !nm.get(iso(42)) && nm.get(iso(43)) === true && !nm.get(iso(50)) && !nm.get(iso(51)) && nm.get(iso(52)) === true);
check("availability: unavailable_ranges half-open", JSON.stringify(av.json.unavailable_ranges) === JSON.stringify([{ from: iso(40), to: iso(43) }, { from: iso(50), to: iso(52) }]), JSON.stringify(av.json.unavailable_ranges));
check("availability: no internal reasons leaked", !/maintenance|owner_stay|guest_booking|Pool works/.test(av.text));
const long = await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${iso(1)}&to=${iso(366)}`);
check("availability: 365-day range ok", long.status === 200 && long.json.nights.length === 365);
check("availability: 366 days -> 400 invalid_request", (await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${iso(1)}&to=${iso(367)}`)).status === 400);
check("availability: past from -> 400", (await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${iso(-5)}&to=${iso(3)}`)).status === 400);
check("availability: other org's villa -> 404", (await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sb.villaId}&from=${from}&to=${to}`)).status === 404);
check("availability: archived villa -> 404", (await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.archivedId}&from=${from}&to=${to}`)).status === 404);

// ---------- quote == app pricing ----------
// Thursday to Tuesday, so the stay always crosses a weekend.
const thu = 60 + ((4 - new Date(iso(60) + "T00:00:00Z").getUTCDay() + 7) % 7);
const ci = iso(thu), co = iso(thu + 5);
const q = await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sa.villaId}&check_in=${ci}&check_out=${co}&guests=2`);
const appQ = await quoteDynamicStay({ villaId: sa.villaId, checkIn: ci, checkOut: co, channelKey: "direct", publicQuote: true, organizationId: A.orgId });
check("quote: 200, kind=quote, currency + exponent", q.status === 200 && q.json?.kind === "quote" && q.json.currency === "USD" && q.json.minor_unit_exponent === 2, q.text.slice(0, 200));
check("quote total equals app pricing function", q.json?.total_minor === appQ.stay.totalMinor.toString() && appQ.stay.available && q.json.nightly.length === 5, `${q.json?.total_minor} vs ${appQ.stay.totalMinor}`);
check("quote nightly sums to total", q.json.nightly.reduce((s: bigint, n: any) => s + BigInt(n.amount_minor), 0n) === BigInt(q.json.total_minor));
check("quote: weekend modifier applied (engine, not flat)", new Set(q.json.nightly.map((n: any) => n.amount_minor)).size > 1);
const qu = await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sa.villaId}&check_in=${iso(39)}&check_out=${iso(42)}&guests=2`);
check("quote over a booked night: available=false, total null", qu.status === 200 && qu.json.available === false && qu.json.total_minor === null);
check("quote: guests above villa capacity -> 422", (await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sa.villaId}&check_in=${ci}&check_out=${co}&guests=7`)).status === 422);
check("quote: other org's villa -> 404", (await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sb.villaId}&check_in=${ci}&check_out=${co}&guests=2`)).status === 404);
check("quote: >90 nights -> 400", (await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sa.villaId}&check_in=${iso(100)}&check_out=${iso(200)}&guests=2`)).status === 400);
check("quote: missing guests -> 400", (await get(quoteRoute.GET, readA.full, `/api/partner/v1/quote?villa_id=${sa.villaId}&check_in=${ci}&check_out=${co}`)).status === 400);

// ---------- inquiries ----------
const body = { villa_id: sa.villaId, check_in: iso(70), check_out: iso(73), guests: 2, guest: { first_name: "Ana", last_name: "Lee", email: "Ana@Example.com" }, partner_reference: "P-1", notes: "late arrival" };
const cnt = async (t: string, where = sql`true`) => Number((await sql`select count(*)::int c from ${sql(t)} where ${where}`)[0].c);
const holdsBefore = await cnt("direct_booking_holds", sql`organization_id = ${A.orgId}`);
check("inquiry: missing Idempotency-Key -> 400 idempotency_key_required", (await post(bothA.full, body)).json?.error?.code === "idempotency_key_required");
check("inquiry: malformed Idempotency-Key -> 400", (await post(bothA.full, body, "x y")).status === 400);
check("inquiry: non-JSON body -> 400", (await post(bothA.full, "{nope", "idem-bad-json-1")).status === 400);
check("inquiry: unknown field (organization_id) -> 400", (await post(bothA.full, { ...body, organization_id: B.orgId }, "idem-extra-0001")).status === 400);
check("inquiry: invalid email -> 400", (await post(bothA.full, { ...body, guest: { first_name: "x", email: "no" } }, "idem-email-0001")).status === 400);
check("invalid inquiries wrote nothing", (await cnt("direct_booking_holds", sql`organization_id = ${A.orgId}`)) === holdsBefore && (await cnt("partner_inquiries", sql`organization_id = ${A.orgId}`)) === 0);

const expectedTotal = (await quoteDynamicStay({ villaId: sa.villaId, checkIn: iso(70), checkOut: iso(73), channelKey: "direct", publicQuote: true, organizationId: A.orgId })).stay.totalMinor.toString();
const IDEM = "idem-" + tag + "-main";
const r1 = await post(bothA.full, body, IDEM);
check("inquiry: 201 pending with expiry, payment none", r1.status === 201 && r1.json?.status === "pending" && r1.json?.payment === "none" && !!r1.json?.hold_expires_at, r1.text.slice(0, 250));
const expMin = (new Date(r1.json.hold_expires_at).getTime() - Date.now()) / 60000;
check("inquiry: hold expires in ~60 minutes", expMin > 58 && expMin <= 60.1, String(expMin));
const id1 = r1.json.id as string;
const holds = await sql`select h.*, r.status as rs, r.guest_email, r.organization_id as ro from direct_booking_holds h join direct_booking_requests r on r.hold_id = h.id where h.organization_id = ${A.orgId} and h.villa_id = ${sa.villaId} and h.check_in = ${iso(70)}`;
check("exactly ONE hold + ONE submitted request, org stamped from key", holds.length === 1 && holds[0].status === "active" && holds[0].rs === "submitted" && holds[0].ro === A.orgId && holds[0].guest_email === "ana@example.com");
check("hold total == app quote computed before the hold existed", holds[0].total_minor.toString() === expectedTotal && expectedTotal !== "0", expectedTotal);
check("calendar block (internal_hold) created for the hold", (await cnt("villa_calendar_blocks", sql`source_type = 'direct_booking_hold' and source_id = ${holds[0].id} and status = 'active'`)) === 1);
check("no booking, no payment/deposit created", (await cnt("bookings", sql`villa_id = ${sa.villaId} and check_in = ${iso(70)}`)) === 0 && (await cnt("direct_booking_deposits", sql`hold_id = ${holds[0].id}`)) === 0);
check("audit event recorded", (await cnt("audit_events", sql`action = 'partner_api.inquiry.created' and entity_id = ${id1} and organization_id = ${A.orgId}`)) === 1);
const reqRow = (await sql`select id from direct_booking_requests where hold_id = ${holds[0].id}`)[0];
check("ops notification queued for the inbox (org-stamped)", Number((await sql`select count(*)::int c from notification_queue where dedupe_key = ${"direct-booking-submitted:" + reqRow.id} and organization_id = ${A.orgId}`)[0].c) >= 1);

const r2 = await post(bothA.full, body, IDEM);
check("replay (same key + body) -> 200, same id, idempotent_replay", r2.status === 200 && r2.json?.id === id1 && r2.json?.idempotent_replay === true);
check("replay created NO second hold/request/inquiry", (await cnt("direct_booking_holds", sql`organization_id = ${A.orgId} and villa_id = ${sa.villaId} and check_in = ${iso(70)}`)) === 1 && (await cnt("partner_inquiries", sql`organization_id = ${A.orgId}`)) === 1);
const r3 = await post(bothA.full, { ...body, guests: 3 }, IDEM);
check("same key, different body -> 422 idempotency_key_reuse", r3.status === 422 && r3.json?.error?.code === "idempotency_key_reuse");

const av2 = await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${iso(68)}&to=${iso(76)}`);
const nm2 = new Map<string, boolean>(av2.json.nights.map((n: any) => [n.date, n.available]));
check("the hold BLOCKS availability (+70..+72), +73 free", !nm2.get(iso(70)) && !nm2.get(iso(71)) && !nm2.get(iso(72)) && nm2.get(iso(73)) === true && nm2.get(iso(69)) === true);
const r4 = await post(bothA.full, body, "idem-" + tag + "-second");
check("second inquiry for the same dates -> 409 not_available, nothing created", r4.status === 409 && r4.json?.error?.code === "not_available" && (await cnt("direct_booking_holds", sql`organization_id = ${A.orgId} and villa_id = ${sa.villaId} and check_in = ${iso(70)}`)) === 1 && (await cnt("partner_inquiries", sql`organization_id = ${A.orgId}`)) === 1);

// concurrency: same key twice in parallel -> one hold
const cBody = { ...body, check_in: iso(80), check_out: iso(82) };
const par = await Promise.all([post(bothA.full, cBody, "idem-" + tag + "-race"), post(bothA.full, cBody, "idem-" + tag + "-race")]);
check("parallel same-key: exactly one hold", (await cnt("direct_booking_holds", sql`organization_id = ${A.orgId} and villa_id = ${sa.villaId} and check_in = ${iso(80)}`)) === 1 && par.some((p) => p.status === 201), par.map((p) => p.status).join(","));

// org isolation
const cross = await post(bothA.full, { ...body, villa_id: sb.villaId, check_in: iso(90), check_out: iso(92) }, "idem-" + tag + "-cross");
check("cross-org villa id -> 404, no hold on B's villa, no claim row left", cross.status === 404 && (await cnt("direct_booking_holds", sql`villa_id = ${sb.villaId}`)) === 0 && (await cnt("partner_inquiries", sql`idempotency_key = ${"idem-" + tag + "-cross"}`)) === 0);
check("org B key cannot read A's inquiry (404)", (await getInq(bothB.full, id1)).status === 404);
check("GET unknown / non-uuid inquiry -> 404", (await getInq(bothA.full, randomUUID())).status === 404 && (await getInq(bothA.full, "not-a-uuid")).status === 404);
const st = await getInq(bothA.full, id1);
check("GET inquiry (inquiry scope) -> pending", st.status === 200 && st.json?.status === "pending" && st.json.villa_id === sa.villaId && st.json.check_in === iso(70));
check("GET inquiry with partner:read-only key works", (await getInq(readA.full, id1)).status === 200);
check("GET inquiry with '*' key refused", (await getInq(starA.full, id1)).status === 403);
check("inquiry response has no guest PII", !/ana@example|Lee/i.test(st.text));

// operator decision flows through
await sql`update direct_booking_requests set status = 'approved' where hold_id = ${holds[0].id}`;
check("operator approves -> inquiry status approved", (await getInq(bothA.full, id1)).json?.status === "approved");
await sql`update direct_booking_requests set status = 'submitted' where hold_id = ${holds[0].id}`;

// expiry job frees the dates
await sql`update direct_booking_holds set expires_at = now() - interval '1 minute' where id = ${holds[0].id}`;
check("past expiry (job not yet run) reports expired", (await getInq(bothA.full, id1)).json?.status === "expired");
const run = await runDirectBookingExpiry(new Date());
check("direct-booking-expiry job released the hold", run.expiredHolds >= 1);
const av3 = await get(availRoute.GET, readA.full, `/api/partner/v1/availability?villa_id=${sa.villaId}&from=${iso(68)}&to=${iso(76)}`);
check("after expiry the nights are available again", av3.json.nights.every((n: any) => n.available));
check("inquiry status expired after the job", (await getInq(bothA.full, id1)).json?.status === "expired");

// ---------- rate limit + request log ----------
const tight = await mkKey(A.orgId, A.userId, ["partner:read"], 3);
const codes: number[] = [];
for (let i = 0; i < 5; i++) codes.push((await get(villasRoute.GET, tight.full, "/api/partner/v1/villas")).status);
check("per-key rate limit: 4th request -> 429 with Retry-After", codes.slice(0, 3).every((c) => c === 200) && codes[3] === 429, codes.join(","));
const lim = await get(villasRoute.GET, tight.full, "/api/partner/v1/villas");
check("429 envelope code rate_limited + retry-after header", lim.json?.error?.code === "rate_limited" && !!lim.headers.get("retry-after"));
await new Promise((r) => setTimeout(r, 300));
const logs = await sql`select endpoint, status_code from api_request_log where organization_id = ${A.orgId} and api_key_id = ${bothA.id}`;
check("api_request_log has partner entries (POST 201/200/409/404/422/400)", logs.some((l) => l.endpoint === "partner:POST /v1/inquiries" && l.status_code === 201) && logs.some((l) => l.status_code === 409) && logs.some((l) => l.status_code === 422));
check("request log never stores the key or guest email", !JSON.stringify(await sql`select * from api_request_log where organization_id = ${A.orgId}`).match(/arq_test_|ana@example/i));

await done();
