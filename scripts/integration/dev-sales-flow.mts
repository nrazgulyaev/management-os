// Development OS sales path on a THROWAWAY local Postgres through the REAL
// server actions: pricing rule -> unit -> reservation (deposit) -> mark paid ->
// contract (template + payment scheme) -> sign -> instalment invoice ->
// instalment payments -> AJB complete, plus a second org attacking the ids.
// Run: see mgmt-write-flow.mts header (same env / flags).
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const A = await makeOrg("DA", "developer");
const B = await makeOrg("DB", "developer");
const [proj] = await sql`insert into projects (organization_id, slug, name, location) values (${A.orgId}, ${"dp" + tag}, 'Dev Proj A', 'Bali') returning id`;
const [contact] = await sql`insert into contacts (organization_id, full_name, email) values (${A.orgId}, 'Buyer One', ${"b-" + tag + "@example.test"}) returning id`;

const { createVillaAction } = await import("../../src/features/villas/actions");
const { savePricingRuleAction } = await import("../../src/lib/development/server/pricing-rule-actions");
const { saveContractTemplateAction, saveSalesSchemeAction } = await import("../../src/lib/development/server/contract-setup-actions");
const res = await import("../../src/lib/development/server/reservation-actions");
const con = await import("../../src/lib/development/server/contract-actions");
const inv = await import("../../src/lib/development/server/invoice-actions");
const desk = await import("../../src/lib/development/server/installment-desk-actions");

loginAs(A);
await act(() => createVillaAction(null, fd({ projectId: proj.id, unitCode: "U1", slug: "u1-" + tag, bedrooms: 2 })));
const [unit] = await sql`select id from villas where slug=${"u1-" + tag}`;
check("S0 unit created", !!unit);

const rRule0 = await act(() => res.createReservation(fd({ contactId: contact.id, villaId: unit.id, projectId: proj.id, reservationFeeUsdMinor: "500000", fxRateUsdToIdr: "16000", paymentMethod: "bank_transfer" })));
check("S1 reservation without a pricing rule refused with guidance", (rRule0.result as { ok?: boolean })?.ok === false && /pricing rule/i.test((rRule0.result as { error?: string })?.error ?? ""), JSON.stringify(rRule0.result ?? rRule0.error));
const rRule = await act(() => savePricingRuleAction({ projectId: proj.id, ruleType: "manual", basePriceUsd: 200000 }));
check("S1 pricing rule saved", (rRule.result as { ok?: boolean })?.ok === true, JSON.stringify(rRule.result ?? rRule.error));

// reservation (deposit USD 5,000)
const rRes = await act(() => res.createReservation(fd({ contactId: contact.id, villaId: unit.id, projectId: proj.id, reservationFeeUsdMinor: "500000", fxRateUsdToIdr: "16000", paymentMethod: "bank_transfer", paymentReference: "TRX-1" })));
const reservationId = (rRes.result as { reservationId?: string })?.reservationId;
const [rv] = await sql`select status, price_locked_usd_minor, reservation_fee_usd_minor, reservation_fee_idr_minor, expires_at from reservations where id=${reservationId}`;
check("S2 reservation pending_payment, price locked 200,000.00 USD, deposit 5,000.00 = IDR 80,000,000.00", rv?.status === "pending_payment" && BigInt(rv.price_locked_usd_minor) === 20000000n && BigInt(rv.reservation_fee_idr_minor) === 8000000000n, JSON.stringify(rv) + JSON.stringify(rRes.result ?? rRes.error));
const rDup = await act(() => res.createReservation(fd({ contactId: contact.id, villaId: unit.id, projectId: proj.id, reservationFeeUsdMinor: "500000", fxRateUsdToIdr: "16000", paymentMethod: "cash" })));
check("S2 second active reservation on same unit refused", (rDup.result as { ok?: boolean })?.ok === false, JSON.stringify(rDup.result ?? rDup.error));
const rPaid = await act(() => res.markReservationPaid(fd({ reservationId, paymentReference: "TRX-1-OK" })));
const [rv2] = await sql`select status, paid_at from reservations where id=${reservationId}`;
check("S2 mark paid -> active + paid_at", rv2.status === "active" && !!rv2.paid_at, JSON.stringify(rPaid.result ?? rPaid.error));

// contract setup + conversion
const rTpl = await act(() => saveContractTemplateAction(null, { name: "Leasehold " + tag, applicableTo: "completed_villa", components: [{ name: "Leasehold agreement", componentType: "completed_leasehold", percent: null, taxRate: 10, taxBearer: "buyer" }] }));
const rSch = await act(() => saveSalesSchemeAction(null, { name: "30/70 " + tag, projectId: proj.id, milestones: [{ name: "Down payment", triggerType: "on_signing", percent: 30 }, { name: "Final payment", triggerType: "days_after_signing", triggerValue: 90, percent: 70 }] }));
const tplId = (rTpl.result as { id?: string })?.id, schId = (rSch.result as { id?: string })?.id;
check("S3 contract template + payment scheme saved", !!tplId && !!schId, JSON.stringify([rTpl.result ?? rTpl.error, rSch.result ?? rSch.error]));
const rConv = await act(() => con.convertReservationToContract(fd({ reservationId, templateId: tplId, salesSchemeId: schId, totalContractValueUsdMinor: "20000000", fxRateUsdToIdr: "16000", contractDate: "2026-12-01" })));
const conv = rConv.result as { ok: boolean; contractGroupId?: string; contractIds?: string[]; milestoneIds?: string[]; error?: string };
check("S3 reservation -> contract group (1 contract, 2 instalments)", conv?.ok === true && conv.contractIds?.length === 1 && conv.milestoneIds?.length === 2, JSON.stringify(rConv.result ?? rConv.error));
const ms = await sql`select id, name, expected_amount_usd_minor, expected_amount_idr_minor, status, expected_due_date, organization_id from contract_milestones where contract_group_id=${conv.contractGroupId} order by sequence`;
check("S3 instalments = 30% / 70% of 200,000.00 and sum to total", BigInt(ms[0]?.expected_amount_usd_minor) === 6000000n && BigInt(ms[1]?.expected_amount_usd_minor) === 14000000n && ms.every((m) => m.organization_id === A.orgId), JSON.stringify(ms.map((m) => m.expected_amount_usd_minor)));
check("S3 due dates: on-signing = contract date, +90 days = 2027-03-01", String(JSON.stringify(ms[0].expected_due_date)).includes("2026-12-01") && String(JSON.stringify(ms[1].expected_due_date)).includes("2027-03-01"), JSON.stringify(ms.map((m) => m.expected_due_date)));
const [rv3] = await sql`select status from reservations where id=${reservationId}`;
check("S3 reservation -> converted_to_contract", rv3.status === "converted_to_contract");
const rConv2 = await act(() => con.convertReservationToContract(fd({ reservationId, templateId: tplId, salesSchemeId: schId, totalContractValueUsdMinor: "20000000", fxRateUsdToIdr: "16000" })));
check("S3 double conversion refused", (rConv2.result as { ok?: boolean })?.ok === false);
const [grp] = await sql`select status, total_contract_value_usd_minor, total_contract_value_idr_minor from contract_groups where id=${conv.contractGroupId}`;
check("S3 group pending_signature, IDR = USD x fx", grp.status === "pending_signature" && BigInt(grp.total_contract_value_idr_minor) === 20000000n * 16000n);
// does the reservation deposit credit anywhere against the first instalment?
console.log("INFO reservation deposit (USD 5,000) credited to instalment 1? paid_amount =", (await sql`select paid_amount_usd_minor p from contract_milestones where id=${ms[0].id}`)[0].p);

// sign
const rSign = await act(() => con.signContract(fd({ contractId: conv.contractIds![0] })));
const [grp2] = await sql`select status, fully_signed_at from contract_groups where id=${conv.contractGroupId}`;
check("S4 sign sole contract -> group fully_signed", (rSign.result as { cascade?: string })?.cascade === "fully_signed" && grp2.status === "fully_signed" && !!grp2.fully_signed_at, JSON.stringify(rSign.result ?? rSign.error));
const [meta] = await sql`select unit_type_frozen, contract_price_minor from unit_development_meta where villa_id=${unit.id}`;
check("S4 unit frozen + contract price locked (unit_development_meta)", meta?.unit_type_frozen === true && BigInt(meta.contract_price_minor) === 20000000n, JSON.stringify(meta));
const [buyerRole] = await sql`select role, status from contact_roles where contact_id=${contact.id} and role='buyer'`;
check("S4 contact promoted to buyer role", !!buyerRole, JSON.stringify(buyerRole));
const [uv] = await sql`select status from villas where id=${unit.id}`;
console.log("INFO villas.status after full signing =", uv.status, "(portfolio 'sold' is derived from contract_groups, not villas.status)");
const rSign2 = await act(() => con.signContract(fd({ contractId: conv.contractIds![0] })));
check("S4 re-sign refused", (rSign2.result as { ok?: boolean })?.ok === false);

// invoice + instalment payment
const rInv = await act(() => inv.issueInvoiceForMilestone(fd({ milestoneId: ms[0].id })));
const invoiceId = (rInv.result as { invoiceId?: string })?.invoiceId;
const [i0] = await sql`select status, amount_usd_minor from invoices where id=${invoiceId}`;
check("S5 instalment invoice drafted = 60,000.00 USD", i0?.status === "draft" && BigInt(i0.amount_usd_minor) === 6000000n, JSON.stringify(rInv.result ?? rInv.error));
const rEarly = await act(() => con.completeContractGroup(fd({ contractGroupId: conv.contractGroupId })));
check("S5 AJB/complete refused while instalments unpaid", (rEarly.result as { ok?: boolean })?.ok === false, JSON.stringify(rEarly.result));
const rP1 = await act(() => desk.markMilestonePaidByOperator(fd({ milestoneId: ms[0].id, amountUsdMinor: "2000000", reference: "wire-1" })));
const [m1a] = await sql`select status, paid_amount_usd_minor from contract_milestones where id=${ms[0].id}`;
check("S5 partial payment 20,000 of 60,000 -> partially_paid", m1a.status === "partially_paid" && BigInt(m1a.paid_amount_usd_minor) === 2000000n, JSON.stringify(rP1.result ?? rP1.error));
const rP1b = await act(() => desk.markMilestonePaidByOperator(fd({ milestoneId: ms[0].id, reference: "wire-2" })));
const [m1b] = await sql`select status, paid_amount_usd_minor, paid_at from contract_milestones where id=${ms[0].id}`;
check("S5 remainder clears instalment 1 -> paid (total 60,000, no overpay)", m1b.status === "paid" && BigInt(m1b.paid_amount_usd_minor) === 6000000n && !!m1b.paid_at, JSON.stringify(rP1b.result ?? rP1b.error));
const rP1c = await act(() => desk.markMilestonePaidByOperator(fd({ milestoneId: ms[0].id })));
check("S5 paying a paid instalment refused", (rP1c.result as { ok?: boolean })?.ok === false);
const [g3] = await sql`select status from contract_groups where id=${conv.contractGroupId}`;
check("S5 group moved to in_payment once cash flows", g3.status === "in_payment", g3.status);
const [i1] = await sql`select status, paid_at from invoices where id=${invoiceId}`;
check("S5 INVOICE status follows the instalment payment (draft invoice must not stay draft/unpaid after instalment is paid)", i1.status === "paid" && !!i1.paid_at, `invoice.status=${i1.status}`);
await act(() => desk.markMilestonePaidByOperator(fd({ milestoneId: ms[1].id })));
const rDone = await act(() => con.completeContractGroup(fd({ contractGroupId: conv.contractGroupId, ajbReference: "AJB-1" })));
const [g4] = await sql`select status, completed_at from contract_groups where id=${conv.contractGroupId}`;
check("S6 all instalments paid -> complete (AJB) allowed", g4.status === "completed" && !!g4.completed_at, JSON.stringify(rDone.result ?? rDone.error));

// ---------- tenancy ----------
loginAs(B);
const [cA] = await sql`select id from contract_milestones where contract_group_id=${conv.contractGroupId} limit 1`;
const att = async (name: string, p: Promise<{ result?: unknown; error?: string }>, mutated: () => Promise<boolean>) => {
  const r = await p; const ok = (r.result as { ok?: boolean } | undefined)?.ok;
  const rejected = !!r.error || ok === false; const changed = await mutated();
  check(`T ${name}`, rejected && !changed, `rejected=${rejected} changed=${changed} ${r.error ?? JSON.stringify(r.result ?? "")}`);
};
const [p0] = await sql`select count(*)::int c from payment_attempts`.catch(() => [{ c: 0 }]);
await att("B cannot mark A's milestone paid", act(() => desk.markMilestonePaidByOperator(fd({ milestoneId: cA.id }))), async () => false);
await att("B cannot issue an invoice on A's milestone", act(() => inv.issueInvoiceForMilestone(fd({ milestoneId: ms[1].id }))), async () => (await sql`select 1 from invoices where contract_milestone_id=${ms[1].id}`).length > 0);
await att("B cannot sign A's contract", act(() => con.signContract(fd({ contractId: conv.contractIds![0] }))), async () => false);
await att("B cannot cancel A's contract group", act(() => con.cancelContractGroup(fd({ contractGroupId: conv.contractGroupId, reason: "attack" }))), async () => (await sql`select status from contract_groups where id=${conv.contractGroupId}`)[0].status === "cancelled");
// second unit in A for reservation attack
loginAs(A);
await act(() => createVillaAction(null, fd({ projectId: proj.id, unitCode: "U2", slug: "u2-" + tag, bedrooms: 2 })));
const [unit2] = await sql`select id from villas where slug=${"u2-" + tag}`;
loginAs(B);
await att("B cannot reserve A's unit", act(() => res.createReservation(fd({ contactId: contact.id, villaId: unit2.id, projectId: proj.id, reservationFeeUsdMinor: "100", fxRateUsdToIdr: "16000", paymentMethod: "cash" }))), async () => (await sql`select 1 from reservations where villa_id=${unit2.id}`).length > 0);
const [projB] = await sql`insert into projects (organization_id, slug, name, location) values (${B.orgId}, ${"dpb" + tag}, 'Dev Proj B', 'Bali') returning id`;
const rule = await act(() => savePricingRuleAction({ projectId: proj.id, ruleType: "manual", basePriceUsd: 1 }));
check("T B cannot overwrite A's pricing rule", (rule.result as { ok?: boolean })?.ok === false, JSON.stringify(rule.result ?? rule.error));
const [ruleA] = await sql`select base_price_usd_minor from pricing_rules where project_id=${proj.id}`;
check("T A's pricing rule intact", BigInt(ruleA.base_price_usd_minor) === 20000000n);
// B reserving in B's own project with A's contact id
await act(() => savePricingRuleAction({ projectId: projB.id, ruleType: "manual", basePriceUsd: 1000 }));
loginAs(B);
await act(() => createVillaAction(null, fd({ projectId: projB.id, unitCode: "B1", slug: "b1-" + tag, bedrooms: 1 })));
const [unitB] = await sql`select id from villas where slug=${"b1-" + tag}`;
await act(() => res.createReservation(fd({ contactId: contact.id, villaId: unitB.id, projectId: projB.id, reservationFeeUsdMinor: "100", fxRateUsdToIdr: "16000", paymentMethod: "cash" })));
const xr = await sql`select id from reservations where villa_id=${unitB.id}`;
check("T B cannot reserve with A's buyer contact id", xr.length === 0, `created=${xr.length}`);
await done();
