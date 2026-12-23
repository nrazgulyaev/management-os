// PAY-HARDEN-1 — Xendit webhook integration run against a THROWAWAY local
// Postgres (never a shared/prod DB — the script refuses any other URL).
//
// Setup (once):
//   initdb -D /tmp/pgit -U postgres -A trust --locale=C
//   pg_ctl -D /tmp/pgit -o "-p 54329 -c listen_addresses=localhost" start
//   psql -h localhost -p 54329 -U postgres -c "create database t"
//   psql -h localhost -p 54329 -U postgres -d t -c "create schema auth; create table auth.users(id uuid primary key)"
//   # pgvector is usually missing locally: temporarily make agents.ts vector1536
//   # dataType() return "text", then:
//   NODE_OPTIONS="--require ./bigint-json.cjs" DATABASE_URL=postgres://postgres@localhost:54329/t npx drizzle-kit push --force
// Run:
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server scripts/integration/xendit-webhook.mts
import postgres from "postgres";
const LOCAL = process.env.DATABASE_URL!;
if (!LOCAL.includes("localhost:54329")) throw new Error("refusing: not the local test DB");
const sql = postgres(LOCAL, { max: 1 });
const { sealCredentials } = await import("../../src/lib/secure-connection-credentials");
const { POST } = await import("../../src/app/api/webhooks/xendit/route");
const { NextRequest } = await import("next/server");

await sql`set session_replication_role = replica`;
const [org] = await sql`insert into organizations (organization_code, name, organization_type) values ('T1','Test','partner_organization') returning id`;
const creds = sealCredentials({ provider: "xendit", secretKey: "xnd_development_x", callbackToken: "tok-123" });
const [conn] = await sql`insert into payment_processor_connections (organization_id, provider, external_account_id, mode, status, credentials) values (${org.id}, 'xendit', 'acct', 'test', 'active', ${sql.json(creds as never)}) returning id`;
const rnd = () => crypto.randomUUID();
async function milestone(seq: number) {
  const [m] = await sql`insert into contract_milestones (organization_id, contract_group_id, sequence, name, trigger_type, collection_percent, expected_amount_usd_minor, expected_amount_idr_minor, fx_rate_expected, status)
    values (${org.id}, ${rnd()}, ${seq}, ${"M" + seq}, 'date', 10, 100000, 1600000000, 16000, 'invoiced') returning id`;
  return m.id as string;
}
async function intent(ext: string, mId: string, state = "created") {
  const [i] = await sql`insert into payment_intents (organization_id, processor_connection_id, external_intent_id, amount_minor, currency, purpose, linked_contract_milestone_id, lifecycle_state)
    values (${org.id}, ${conn.id}, ${ext}, 1600000000, 'IDR', 'buyer_installment', ${mId}, ${state}) returning id`;
  return i.id as string;
}
const call = (body: object, token = "tok-123") =>
  POST(new NextRequest("http://localhost/api/webhooks/xendit", { method: "POST", body: JSON.stringify(body), headers: { "x-callback-token": token, "content-type": "application/json" } }));
const paid = (id: string, ext?: string) => ({ id, external_id: ext ?? "apsi_x", status: "PAID", paid_amount: 16000000, currency: "IDR", payment_method: "QR_CODE", payment_channel: "QRIS" });
const ms = async (id: string) => (await sql`select status from contract_milestones where id=${id}`)[0].status;
let fails = 0; const check = (name: string, ok: boolean, extra = "") => { console.log(ok ? "PASS" : "FAIL", name, extra); if (!ok) fails++; };

// A — orphan: intent still keyed by our external_id; callback carries the invoice id.
const mA = await milestone(1); const iA = await intent("apsi_orphan1", mA);
const rA = await call(paid("inv_A", "apsi_orphan1"));
const [rowA] = await sql`select lifecycle_state, external_intent_id from payment_intents where id=${iA}`;
check("A orphan callback matched via external_id", rA.status === 200 && rowA.lifecycle_state === "succeeded" && rowA.external_intent_id === "inv_A", `http ${rA.status}`);
check("A milestone settled", (await ms(mA)) === "paid");

// B — 6 concurrent duplicate PAID callbacks → exactly one attempt + one stat bump.
const mB = await milestone(2); const iB = await intent("inv_B", mB);
const before = (await sql`select total_payments_processed n from payment_processor_connections where id=${conn.id}`)[0].n;
const rs = await Promise.all(Array.from({ length: 6 }, () => call(paid("inv_B"))));
const attempts = (await sql`select count(*)::int n from payment_attempts where payment_intent_id=${iB}`)[0].n;
const after = (await sql`select total_payments_processed n from payment_processor_connections where id=${conn.id}`)[0].n;
check("B concurrent: one attempt row", attempts === 1, `attempts=${attempts} statuses=${rs.map(r => r.status).join(",")}`);
check("B concurrent: stats bumped once", Number(after) - Number(before) === 1, `delta=${Number(after) - Number(before)}`);
check("B milestone settled", (await ms(mB)) === "paid");

// C — intent already succeeded but milestone unpaid (earlier settlement failure) → retry heals.
const mC = await milestone(3); await intent("inv_C", mC, "succeeded");
const rC = await call(paid("inv_C"));
check("C retry heals unpaid installment", rC.status === 200 && (await ms(mC)) === "paid", `http ${rC.status}`);

// D — wrong token rejected, nothing settled.
const mD = await milestone(4); await intent("inv_D", mD);
const rD = await call(paid("inv_D"), "wrong");
check("D wrong token → 401, unpaid", rD.status === 401 && (await ms(mD)) !== "paid", `http ${rD.status}`);

// E — short payment rejected.
const mE = await milestone(5); await intent("inv_E", mE);
const rE = await call({ ...paid("inv_E"), paid_amount: 1000 });
check("E short payment → 422, unpaid", rE.status === 422 && (await ms(mE)) !== "paid", `http ${rE.status}`);

// F — external_id fallback cannot hijack: unknown ref → 401.
const rF = await call(paid("inv_unknown", "apsi_nope"));
check("F unknown invoice → 401", rF.status === 401);

await sql.end();
console.log(fails === 0 ? "ALL PASS" : `${fails} FAILED`);
process.exit(fails ? 1 : 0);
