// Platform payout reports: upload, repeat and parallel upload, every reason, person decisions,
// two companies with the same codes, totals to the last unit. Local database; files are invented.
import { readFileSync } from "node:fs";
import { sql, tag, check, done, makeOrg, loginAs, act, type World } from "./_harness/world.mts";

const act_ = await import("../../src/features/payout-matching/actions");
const svc = await import("../../src/features/payout-matching/service");
const { readTable } = await import("../../src/features/payout-matching/read-table");
const { differencesCsv } = await import("../../src/features/payout-matching/pure");

const A = await makeOrg("POA", "management");
const B = await makeOrg("POB", "management");
const C = await makeOrg("POC", "management", ["housekeeper"]);
for (const [key, name] of [["airbnb", "Airbnb"], ["booking", "Booking.com"]]) {
  await sql`insert into booking_channels (key, name, type) values (${key}, ${name}, 'ota') on conflict do nothing`;
}
await sql`insert into asset_types (type_key, display_name, asset_category, is_rentable) values ('villa', 'Villa', 'hospitality', true) on conflict do nothing`;

let n = 0;
async function villa(org: World, name: string) {
  const k = `${tag}${++n}`;
  const [p] = await sql`insert into projects (organization_id, slug, name, location) values (${org.orgId}, ${"pp" + k}, 'P', 'Bali') returning id`;
  const [v] = await sql`insert into villas (project_id, slug, unit_code, name, asset_type_id) values (${p.id}, ${"pv" + k}, ${"V" + k}, ${name}, (select id from asset_types limit 1)) returning id`;
  return v.id as string;
}
async function booking(org: World, villaId: string, ref: string, from: string, to: string, gross: string, fee: string, o: { currency?: string; status?: string; channel?: string } = {}) {
  const [b] = await sql`insert into bookings (organization_id, villa_id, channel_id, booking_code, source_reference, status, check_in, check_out, nights, currency, gross_amount, channel_fee_amount)
    values (${org.orgId}, ${villaId}, (select id from booking_channels where key = ${o.channel ?? "airbnb"}), ${`BK-${tag}-${++n}`}, ${ref}, ${o.status ?? "confirmed"}, ${from}, ${to}, 2, ${o.currency ?? "IDR"}, ${gross}, ${fee}) returning id, booking_code`;
  return b as unknown as { id: string; booking_code: string };
}
const sea = await villa(A, "Sea villa");
const palm = await villa(A, "Palm house");
const theirs = await villa(B, "Sea villa");
const T = tag.toUpperCase();

const ok = await booking(A, sea, "OK" + T, "2027-03-01", "2027-03-04", "10000000.00", "1500000.00");
await booking(A, sea, "LESS" + T, "2027-03-05", "2027-03-07", "5000000.00", "750000.00");
await booking(A, sea, "FEE" + T, "2027-03-08", "2027-03-09", "2000000.00", "300000.00");
await booking(A, sea, "CANC" + T, "2027-03-10", "2027-03-12", "1000000.00", "150000.00", { status: "cancelled" });
await booking(A, sea, "CUR" + T, "2027-03-12", "2027-03-13", "100.00", "15.00", { currency: "USD" });
await booking(A, palm, "TWICE" + T, "2027-03-02", "2027-03-03", "1000000.00", "150000.00");
const hand = await booking(A, palm, "HAND" + T, "2027-03-16", "2027-03-18", "2000000.00", "300000.00");
await booking(A, palm, "SPLIT" + T, "2027-02-01", "2027-02-28", "10000000.00", "0.00");
const late = await booking(A, sea, "LATE" + T, "2027-03-20", "2027-03-22", "3000000.00", "450000.00");
const direct = await booking(A, sea, "HC" + T, "2027-03-23", "2027-03-24", "3000000.00", "450000.00");
// The other company has a booking with the same platform code.
const other = await booking(B, theirs, "OK" + T, "2027-03-01", "2027-03-04", "7000000.00", "0.00");

const file = async (name: string) => {
  const text = readFileSync(`scripts/integration/_fixtures/${name}`, "utf8").replaceAll("{T}", T);
  const r = await readTable(name, new TextEncoder().encode(text).buffer as ArrayBuffer);
  if (!r.ok) throw new Error(r.error);
  return r.table;
};
const idrMapping = {
  columns: { payoutRef: "Payout ID", paidOn: "Payout date", type: "Type", code: "Confirmation code", checkIn: "Start date", checkOut: "End date", listing: "Listing", currency: "Currency", amount: "Amount", commission: "Commission" },
  currency: "IDR", dateOrder: null, skipTypes: ["Payout"],
};
const idr = await file("payout-invented-idr.csv");
const upload = (table = idr) => act_.importPayoutReportAction({ platform: "airbnb", fileName: "invented.csv", table, mapping: idrMapping });
const lines = async (org: World) =>
  await sql`select l.*, p.reference, p.id as pid from platform_payout_lines l join platform_payouts p on p.id = l.payout_id where l.organization_id = ${org.orgId} order by p.reference, l.row_no`;
const find = async (code: string, ref = `P-1${T}`) => (await lines(A)).find((l) => l.code === (code ? code + T : "") && l.reference === ref)!;
const why = (l: { reasons: string[]; status: string }) => `${l.status}:${l.reasons.join("+")}`;

// ── off and not allowed ──────────────────────────────────────────────────────
loginAs(A);
const off = await upload();
check("off: nothing is taken", !off.ok && (await lines(A)).length === 0, JSON.stringify(off));
await sql`insert into org_work_tools (organization_id, payout_matching) values (${A.orgId}, true), (${B.orgId}, true), (${C.orgId}, true)`;
loginAs(C);
check("a cleaner cannot upload", !!(await act(() => upload())).error);

// ── upload, repeat, parallel ─────────────────────────────────────────────────
loginAs(A);
const [x, y] = await Promise.all([upload(), upload()]);
check("parallel upload of one file: both answered", x.ok && y.ok, JSON.stringify([x, y]));
check("parallel upload of one file: stored once", (await lines(A)).length === 12 && [x, y].filter((r) => r.ok && r.alreadyUploaded).length === 1, String((await lines(A)).length));
const again = await upload();
check("repeat upload adds nothing", again.ok && again.alreadyUploaded && (await lines(A)).length === 12);
const overlap = await upload([...idr, ["extra title row"]]);
check("another file with the same lines adds nothing", overlap.ok && overlap.added === 0 && overlap.repeated === 12, JSON.stringify(overlap));
const [{ count: payouts }] = await sql`select count(*)::int from platform_payouts where organization_id = ${A.orgId}`;
check("two payouts in one file", payouts === 2);

// ── each reason ──────────────────────────────────────────────────────────────
check("matched", why(await find("OK")) === "matched:" && (await find("OK")).booking_id === ok.id);
check("amount differs, with how much", why(await find("LESS")) === "difference:amount_differs" && (await find("LESS")).difference_minor === "-25000000" && (await find("LESS")).expected_minor === "425000000", why(await find("LESS")));
check("commission differs", why(await find("FEE")) === "difference:commission_differs", why(await find("FEE")));
check("cancelled but paid", why(await find("CANC")) === "difference:cancelled_but_paid");
check("currency differs", why(await find("CUR")) === "difference:currency_differs");
check("booking not found", why(await find("NOPE")) === "unmatched:booking_not_found");
check("adjustment without booking", why(await find("")) === "unmatched:adjustment_no_booking");
check("paid twice: the second payment only", why(await find("TWICE")) === "matched:" && why(await find("TWICE", `P-2${T}`)) === "difference:paid_twice", why(await find("TWICE", `P-2${T}`)));
check("part payment is a difference until the rest arrives", why(await find("SPLIT", `P-2${T}`)) === "difference:amount_differs");
check("minus line of a booking is money taken back", why(await find("OK", `P-2${T}`)) === "difference:money_taken_back");
const noCode = await find("", `P-2${T}`);
check("no code: a suggestion, not a link", noCode.booking_id === null && noCode.suggested_booking_id === hand.id, String(noCode.suggested_booking_id));
check("another company's booking is never used", (await lines(A)).every((l) => l.booking_id !== other.id && l.suggested_booking_id !== other.id));

// ── totals ───────────────────────────────────────────────────────────────────
const sum = (rows: Array<{ amount_minor: string }>) => rows.reduce((s, l) => s + BigInt(l.amount_minor), 0n);
const list = await svc.listPayouts(A.orgId);
const [, all] = list.currencies[0];
check("totals: platform = matched + differences + unmatched", all.total === all.matched + all.differences + all.unmatched && all.total === sum((await lines(A)) as never), `${all.total}`);
const invented = 850000000n + 400000000n + 170000000n + 85000000n + 85000000n + 99000033n - 12500011n + 85000000n + 85000000n + 170000000n + 500000000n - 20000000n;
check("totals: to the last unit of the file", all.total === invented, `${all.total} ${invented}`);
for (const p of list.payouts) {
  const d = (await svc.getPayout(A.orgId, p.id))!;
  check(`totals of ${p.reference}`, d.totals.total === p.totals.total && d.totals.total === d.totals.matched + d.totals.differences + d.totals.unmatched && d.totals.total === sum(d.lines));
}
check("the other company sees nothing", (await svc.getPayout(B.orgId, list.payouts[0].id)) === null && (await svc.listPayouts(B.orgId)).payouts.length === 0);

// ── same codes, second company ───────────────────────────────────────────────
loginAs(B);
const theirUpload = await upload();
check("second company: same file is theirs to upload", theirUpload.ok && theirUpload.added === 12);
const bl = (await lines(B)).find((l) => l.code === "OK" + T && l.reference === `P-1${T}`)!;
check("second company: its own booking", bl.booking_id === other.id && why(bl) === "difference:amount_differs+commission_differs", why(bl));

// ── decisions ────────────────────────────────────────────────────────────────
const lessId = (await find("LESS")).id;
check("cannot touch another company's line", !(await act_.decidePayoutLineAction({ lineId: lessId, decision: "accept", note: "mine now" })).ok);
check("cannot link to another company's booking", !(await act_.linkPayoutLineAction({ lineId: bl.id, bookingCode: hand.booking_code })).ok);
loginAs(A);
check("accept needs a note", !(await act_.decidePayoutLineAction({ lineId: lessId, decision: "accept" })).ok);
check("accept with a note", (await act_.decidePayoutLineAction({ lineId: lessId, decision: "accept", note: "Discount agreed" })).ok && (await find("LESS")).state === "accepted");
const nopeId = (await find("NOPE")).id;
check("ignore with a reason", (await act_.decidePayoutLineAction({ lineId: nopeId, decision: "ignore", note: "Not our listing" })).ok && (await find("NOPE")).state === "ignored");
check("reopen", (await act_.decidePayoutLineAction({ lineId: nopeId, decision: "reopen" })).ok && (await find("NOPE")).state === "open");
check("confirm the suggestion", (await act_.linkPayoutLineAction({ lineId: noCode.id, bookingCode: hand.booking_code })).ok);
const linked = (await lines(A)).find((l) => l.id === noCode.id)!;
check("linked line is judged", linked.booking_id === hand.id && linked.linked_by_person && why(linked) === "matched:", why(linked));
check("take the link back", (await act_.linkPayoutLineAction({ lineId: noCode.id, bookingCode: "" })).ok && (await lines(A)).find((l) => l.id === noCode.id)!.booking_id === null);
await act_.linkPayoutLineAction({ lineId: noCode.id, bookingCode: "HAND" + T });

const p1 = (await find("OK")).pid as string;
check("cannot close with open lines", !(await act_.closePayoutAction({ payoutId: p1 })).ok);
for (const l of (await lines(A)).filter((l) => l.pid === p1 && l.state === "open")) {
  await act_.decidePayoutLineAction({ lineId: l.id, decision: "accept", note: "Checked with the platform" });
}
check("close when nothing is open", (await act_.closePayoutAction({ payoutId: p1 })).ok);
check("a closed payout is not changed", !(await act_.linkPayoutLineAction({ lineId: lessId, bookingCode: hand.booking_code })).ok);
check("an upload somebody worked on is not removed", !(await act_.removePayoutReportAction({ reportId: (await find("OK")).report_id })).ok);
check("reopening a line reopens its payout", (await act_.decidePayoutLineAction({ lineId: lessId, decision: "reopen" })).ok && (await sql`select status from platform_payouts where id = ${p1}`)[0].status === "open");
const audits = await sql`select distinct action from audit_events where organization_id = ${A.orgId} and action like 'payout_matching.%'`;
check("audited", ["report.upload", "line.accept", "line.ignore", "line.reopen", "line.link", "payout.close"].every((a) => audits.some((r) => r.action === `payout_matching.${a}`)), audits.map((r) => r.action).join());

// ── tolerance ────────────────────────────────────────────────────────────────
check("tolerance is zero by default", (await svc.getSettings(A.orgId)).toleranceFor("IDR") === 0n);
await sql`update bookings set gross_amount = '2000000.01' where id = ${hand.id}`;
const p2 = (await find("TWICE", `P-2${T}`)).pid as string;
await act_.recheckPayoutAction({ payoutId: p2 });
check("one hundredth is a difference", why((await lines(A)).find((l) => l.id === noCode.id)!) === "difference:amount_differs");
check("a chosen tolerance allows it", (await act_.savePayoutSettingsAction({ lateAfterDays: 14, toleranceIdr: "1", toleranceUsd: "" })).ok && why((await lines(A)).find((l) => l.id === noCode.id)!) === "matched:");

// ── second part of a split payment ───────────────────────────────────────────
await upload([idr[0], idr[1], ["P-3" + T, "29/03/2027", "Reservation", "SPLIT" + T, "01/02/2027", "28/02/2027", "Palm house", "IDR", "5000000", ""]]);
check("split payment: both parts match together", why(await find("SPLIT", `P-2${T}`)) === "matched:" && why(await find("SPLIT", `P-3${T}`)) === "matched:", why(await find("SPLIT", `P-3${T}`)));

const part = await find("SPLIT", `P-2${T}`);
await act_.decidePayoutLineAction({ lineId: (await find("SPLIT", `P-3${T}`)).id, decision: "reopen" });
await sql`update bookings set gross_amount = '12000000.00' where source_reference = ${"SPLIT" + T}`;
await act_.recheckPayoutAction({ payoutId: part.pid });
const part3 = await find("SPLIT", `P-3${T}`);
await act_.recheckPayoutAction({ payoutId: part3.pid });
await act_.decidePayoutLineAction({ lineId: (await find("SPLIT", `P-3${T}`)).id, decision: "ignore", note: "Not this stay" });
const alone = await find("SPLIT", `P-2${T}`);
check("a part set aside no longer counts for the booking", alone.difference_minor === "-700000000", String(alone.difference_minor));

// ── not paid yet ─────────────────────────────────────────────────────────────
const late1 = await svc.listNotPaid(A.orgId, "2027-05-01");
check("not paid yet: the late stay", late1.some((r) => r.booking_id === late.id && r.expected_minor === "255000000"), JSON.stringify(late1.map((r) => r.reference)));
check("not paid yet: not the paid, cancelled or other company's", late1.every((r) => ![ok.id, other.id].includes(r.booking_id) && r.reference !== "CANC" + T));
check("not paid yet: not before the waiting time", (await svc.listNotPaid(A.orgId, "2027-04-01")).every((r) => r.booking_id !== late.id));
check("not expected, with a reason", (await act_.waiveExpectedPayoutAction({ bookingId: direct.id, reason: "Paid to us" })).ok && !(await svc.listNotPaid(A.orgId, "2027-05-01")).some((r) => r.booking_id === direct.id));
check("another company's booking cannot be waived", !(await act_.waiveExpectedPayoutAction({ bookingId: other.id, reason: "nope nope" })).ok);

// ── US dollars, decimal comma, negative line, a second currency in one file ──
loginAs(A);
await booking(A, sea, "USD1" + T, "2027-03-25", "2027-03-27", "1411.18", "211.68", { currency: "USD", channel: "booking" });
await booking(A, sea, "IDRB" + T, "2027-03-27", "2027-03-28", "1000000.00", "0.00", { channel: "booking" });
const usd = await act_.importPayoutReportAction({
  platform: "booking_com", fileName: "invented-usd.csv", table: await file("payout-invented-usd.csv"),
  mapping: { columns: { payoutRef: "Reference number", paidOn: "Payment date", code: "Reservation number", amount: "Net", currency: "Currency" }, currency: "USD", dateOrder: null, skipTypes: [] },
});
check("usd file", usd.ok && usd.added === 4, JSON.stringify(usd));
const both = (await svc.listPayouts(A.orgId)).payouts.filter((p) => p.platform === "booking_com");
const usdPayout = both.find((p) => p.currency === "USD")!;
check("one reference, two currencies, two payouts", both.length === 2 && usdPayout.totals.total === 119950n - 3525n + 30000n, `${usdPayout.totals.total}`);
check("usd matched and minus line", usdPayout.totals.matched === 119950n && usdPayout.totals.unmatched === 26475n);
const uncode = (await svc.getPayout(A.orgId, usdPayout.id))!;
const csv = differencesCsv(uncode.lines.filter((l) => l.status !== "matched").map((l) => ({ platform: "booking_com", payout: "=x", paidOn: null, code: l.code, bookingCode: null, reasons: l.reasons, currency: l.currency, amountMinor: BigInt(l.amount_minor), expectedMinor: null, differenceMinor: null, state: l.state, note: null })));
check("export", csv.includes("-35.25") && csv.includes(`"'=x"`));

// ── remove an upload, then retention ─────────────────────────────────────────
const usdReport = usd.ok ? usd.reportId : "";
check("remove an untouched upload", (await act_.removePayoutReportAction({ reportId: usdReport })).ok && !(await lines(A)).some((l) => l.platform === "booking_com"));
await sql`update platform_payout_lines set created_at = now() - interval '91 days' where organization_id = ${A.orgId}`;
await svc.forgetPayoutRows();
const [kept] = await sql`select count(*) filter (where raw is not null and organization_id = ${A.orgId})::int as a, count(*) filter (where raw is not null and organization_id = ${B.orgId})::int as b from platform_payout_lines`;
check("raw rows are forgotten after 90 days only", kept.a === 0 && kept.b === 12);
check("bookings untouched, nothing posted", (await sql`select gross_amount::text as g, status from bookings where id = ${ok.id}`)[0].g === "10000000.00" && (await sql`select count(*)::int as c from booking_payments where booking_id = ${ok.id}`)[0].c === 0);
await done();
