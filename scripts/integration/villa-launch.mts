// Villa launch checklist, listing card and calendar conflicts, two companies.
import { sql, check, done, makeOrg, loginAs, tag } from "./_harness/world.mts";

const { villaLaunchReadiness } = await import("../../src/features/villas/launch-readiness");
const { getListingCardView } = await import("../../src/features/villas/listing-card");
const { saveListingCardAction } = await import("../../src/features/villas/listing-card-actions");
const { listChannelConflicts } = await import("../../src/features/availability/services");

const day = (n: number) => new Date(Date.now() + 8 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const A = await makeOrg("VLA", "management");
const B = await makeOrg("VLB", "management");
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;
const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"vl" + tag}, 'VL', 'Bali') returning id`;
const [v] = await sql`insert into villas (project_id, asset_type_id, unit_code, slug, name, bedrooms, status) values (${p.id}, (select id from asset_types limit 1), 'VL1', ${"vl1" + tag}, 'VL1', 2, 'ready') returning id`;
const villaId = v.id as string;
const ready = async () => (await villaLaunchReadiness(A.orgId, villaId))!;
const step = async (key: string) => (await ready()).steps.find((s) => s.key === key)!;

const empty = await ready();
check("a new villa has every step missing", empty.percent === 0 && empty.steps.length === 8 && empty.steps.every((s) => !s.done), JSON.stringify(empty.steps.filter((s) => s.done)));
check("owner, commission, prices, listing and channels are required; Wi-Fi is not", empty.steps.filter((s) => s.mandatory).map((s) => s.key).join() === "owner,commission,prices,listing,channels");
check("another company gets nothing", (await villaLaunchReadiness(B.orgId, villaId)) === null);

const [o1] = await sql`insert into owners (organization_id, display_name) values (${A.orgId}, 'Ann') returning id`;
await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${A.orgId}, ${o1.id}, ${villaId}, 60, ${day(-1)})`;
check("60% is not enough", !(await step("owner")).done && /60%/.test((await step("owner")).detail));
const [o2] = await sql`insert into owners (organization_id, display_name, commission_pct) values (${A.orgId}, 'Bo', 0.2) returning id`;
await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${A.orgId}, ${o2.id}, ${villaId}, 40, ${day(-1)})`;
check("100% of shares is done", (await step("owner")).done);
check("one owner without commission is named", !(await step("commission")).done && /Ann/.test((await step("commission")).detail) && !/Bo/.test((await step("commission")).detail));
await sql`insert into owner_commission_rates (organization_id, owner_id, commission_pct, effective_from) values (${A.orgId}, ${o1.id}, 0.15, ${day(-1)})`;
check("a dated commission rate counts", (await step("commission")).done);

// Another company's records pointed at this villa change nothing.
const [ob] = await sql`insert into owners (organization_id, display_name, commission_pct) values (${B.orgId}, 'Intruder', 0.2) returning id`;
await sql`insert into ownership_shares (organization_id, owner_id, villa_id, share_percent, starts_on) values (${B.orgId}, ${ob.id}, ${villaId}, 100, ${day(-1)})`;
await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${B.orgId}, ${"X" + tag}, 'x', 'villa', ${villaId}, 100, 'USD', 'active')`;
check("foreign shares and prices are ignored", (await step("owner")).done && !(await step("prices")).done);

const [rs] = await sql`insert into pricing_rule_sets (organization_id, rule_set_code, name, scope_type, villa_id, base_rate_minor, currency, status) values (${A.orgId}, ${"A" + tag}, 'a', 'villa', ${villaId}, 20000, 'USD', 'active') returning id`;
await sql`insert into pricing_min_stay_rules (organization_id, rule_set_id, name, min_los, status) values (${A.orgId}, ${rs.id}, 'Base', 2, 'active')`;
check("prices and minimum nights", (await step("prices")).done && (await step("min_stay")).done);
await sql`insert into villa_wifi_credentials (project_id, network_name) values (${p.id}, 'net')`;
await sql`insert into villa_guide_sections (organization_id, villa_id, section_key, title) values (${A.orgId}, ${villaId}, 'check_in', 'Arrival')`;
check("project Wi-Fi and a guide section", (await step("guide")).done);

const card = { villaId, title: "Sea villa", summary: "", description: "By the sea.", amenities: "Pool\nWi-Fi, Pool", maxGuests: "4", beds: [{ room: "Main", type: "King", count: 1 }], houseRules: "", checkInFrom: "14:00", checkOutUntil: "11:00", cancellationPolicy: "" };
loginAs(B);
check("another company cannot write the card", (await saveListingCardAction(card)).ok === false && (await sql`select count(*)::int as n from villa_listing_profiles where villa_id = ${villaId}`)[0].n === 0);
check("nor read it", (await getListingCardView(B.orgId, villaId)) === null);
loginAs(A);
check("a bad guest number is refused", (await saveListingCardAction({ ...card, maxGuests: "-1" })).ok === false);
const saved = await saveListingCardAction(card);
const view = (await getListingCardView(A.orgId, villaId))!;
check("the card is saved and tidied", saved.ok && view.card!.amenities.join() === "Pool,Wi-Fi" && view.card!.beds.length === 1 && view.card!.summary === null, JSON.stringify(saved));
check("and audited", (await sql`select count(*)::int as n from audit_events where organization_id = ${A.orgId} and action = 'villa.listing.save' and entity_id = ${villaId}`)[0].n === 1);
check("without a photo the card is not complete", !(await step("listing")).done && /photo/.test((await step("listing")).detail));
await sql`insert into villa_photos (organization_id, villa_id, url) values (${A.orgId}, ${villaId}, 'https://x.test/p.jpg')`;
const after = await ready();
check("all but cleaning and channels are done", after.steps.filter((s) => !s.done).map((s) => s.key).join() === "cleaning,channels" && after.percent === 75, after.steps.filter((s) => !s.done).map((s) => s.key).join());

// A channel booking that collides is listed for the calendars, for its company only.
const [cc] = await sql`insert into channel_connections (organization_id, villa_id, channel, status, external_property_id) values (${A.orgId}, ${villaId}, 'airbnb', 'active', 'x') returning id`;
await sql`insert into channel_reservations (organization_id, channel_connection_id, external_reservation_id, reservation_state, check_in, check_out, conflict_pending, raw_payload, currency, reservation_created_at) values (${A.orgId}, ${cc.id}, ${"R" + tag}, 'confirmed', ${day(3)}, ${day(6)}, true, '{}', 'USD', now())`;
const found = await listChannelConflicts(A.orgId, day(0), day(30));
check("the conflict is listed with its platform and dates", found.length === 1 && found[0].villaId === villaId && found[0].channelName === "Airbnb" && found[0].checkIn === day(3), JSON.stringify(found));
check("the check-out day is free", (await listChannelConflicts(A.orgId, day(6), day(30))).length === 0);
check("another company sees no conflict", (await listChannelConflicts(B.orgId, day(0), day(30), villaId)).length === 0);
await done();
