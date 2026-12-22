// Statement periods belong to one company: closing a month in A must not stop B from posting,
// in the app or in the database trigger, and B cannot see or change A's period.
import { sql, check, done, makeOrg, loginAs, fd, act, tag } from "./_harness/world.mts";

const A = await makeOrg("PA", "management");
const B = await makeOrg("PB", "management");
const fin = await import("../../src/features/finance/actions");
const { listStatementPeriods, getStatementPeriodById } = await import("../../src/features/finance/services");
const { resolveOrCreatePeriod } = await import("../../src/features/finance/statement-generation");
const { generateOwnerStatement } = await import("../../src/features/finance/statement-generator");
const { getDb } = await import("../../src/lib/db/client");

// drizzle-kit push does not create triggers; the function comes from migration 0247.
await sql.unsafe(`drop trigger if exists trg_prevent_locked_period on expense_lines;
  create trigger trg_prevent_locked_period before insert or update or delete on expense_lines
  for each row execute function fn_prevent_locked_period_mutation()`);

const project = async (org: string, k: string) => (await sql`insert into projects (organization_id, slug, name, location) values (${org}, ${k + tag}, ${k}, 'Bali') returning id`)[0].id as string;
const pa = await project(A.orgId, "pa");
const pb = await project(B.orgId, "pb");
const form = { periodStart: "2027-03-01", periodEnd: "2027-03-31", label: "March 2027" };

loginAs(A);
await act(() => fin.createStatementPeriodAction(null, fd(form)));
const mineA = (await listStatementPeriods()).filter((p) => p.label === "March 2027");
check("a new period is listed before it has any statement", mineA.length === 1);
const dup = await act(() => fin.createStatementPeriodAction(null, fd(form)));
check("the same dates twice are refused inside a company", (dup.result as { ok?: boolean })?.ok === false);
for (const next of ["closing", "closed", "locked"]) await act(() => fin.setPeriodStatusAction(null, fd({ id: mineA[0].id, next })));
check("A locked its March", (await getStatementPeriodById(mineA[0].id))?.status === "locked");

loginAs(B);
check("B does not see A's period", (await listStatementPeriods()).length === 0 && (await getStatementPeriodById(mineA[0].id)) === null);
const reopen = await act(() => fin.setPeriodStatusAction(null, fd({ id: mineA[0].id, next: "open" })));
check("B cannot reopen A's period", (reopen.result as { ok?: boolean })?.ok === false && (await sql`select status from statement_periods where id = ${mineA[0].id}`)[0].status === "locked");
const own = await act(() => fin.createStatementPeriodAction(null, fd(form)));
check("B opens the same month for itself", !!own.redirect, JSON.stringify(own.result ?? own.error));

const expense = (projectId: string) => fd({ projectId, expenseType: "maintenance", allocationScope: "project_pool", description: "Pump " + tag, amountMinor: "5000", currency: "USD", expenseDate: "2027-03-10", status: "posted", ownerChargeable: "on" });
const eb = await act(() => fin.createExpenseLineAction(null, expense(pb)));
const n = async (p: string) => (await sql`select count(*)::int n from expense_lines where project_id = ${p}`)[0].n;
check("B posts an expense in a month A has locked", (await n(pb)) === 1, JSON.stringify(eb.result ?? eb.error));
loginAs(A);
const ea = await act(() => fin.createExpenseLineAction(null, expense(pa)));
check("A is refused in its own locked month", (await n(pa)) === 0 && /March 2027/.test(JSON.stringify(ea.result ?? "")), JSON.stringify(ea.result ?? ea.error));
let refused = "";
await sql`insert into expense_lines (project_id, expense_type, description, amount_minor, currency, expense_date) values (${pa}, 'maintenance', 'direct', 1, 'USD', '2027-03-10')`.catch((e: Error) => { refused = e.message; });
check("the database refuses A's row too", /Period locked/.test(refused), refused);

const db = getDb();
const [x, y, z] = await Promise.all([resolveOrCreatePeriod(db, A.orgId, "2027-04-01"), resolveOrCreatePeriod(db, A.orgId, "2027-04-01"), resolveOrCreatePeriod(db, B.orgId, "2027-04-01")]);
check("the monthly job gets one period per company, also when run twice at once", x === y && x !== z);
const foreign = await generateOwnerStatement({ ownerId: x, periodId: z, organizationId: A.orgId });
check("a statement cannot be generated into another company's period", !foreign.ok && foreign.reason === "period_not_found");
await done();
