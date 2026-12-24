// Seeds the walk's world in the LOCAL database and writes <OUT>/fixtures.json.
//   DATABASE_URL=postgres://postgres@localhost:54329/<db> npx tsx scripts/page-walk/seed.mts
//
// Data comes from the integration scripts (scripts/integration/*.mts — they cover
// the new modules): their "…A" organisations are merged into one rich tenant
// (KESTREL), their "…B" organisations into a second one (MARLIN), and an EMPTY
// tenant (OSPREY) is created next to them. Idempotent: a second run only rewrites
// the personas' tokens and fixtures.json.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import postgres from "postgres";
import { OUT, PLATFORM_EMAIL, ROOT, localDatabaseUrl } from "./env.mjs";
import { ID_SOURCES } from "./fallback-ids.mjs";
import { fillGaps } from "./fill-gaps.mjs";
import { generateStayToken, hashStayToken, tokenPrefixFromToken } from "../../src/features/guest-stays/token";
import { hashHoldToken } from "../../src/features/direct-booking/token";
import { hashToken as hashEsign } from "../../src/lib/esign/envelope-pure";
import { hashVendorToken } from "../../src/features/service-fulfilment/vendor-token";
import { hashToken as hashRoom } from "../../src/lib/development/data-room/data-room-pure";

const url = localDatabaseUrl();
const sql = postgres(url, { max: 1, onnotice: () => {} });

// Tables that only exist in hand-written SQL (drizzle-kit push does not create them).
await sql.unsafe("create or replace function public.is_internal_user() returns boolean language sql stable as 'select true'");
for (const f of [
  "0084_development_os_stage_7_a_cabinet_definitions", "0086_development_os_stage_7_0_ai_commerce_retrofit", "0129_feature_flags_lifecycle", "0088_team_invitations", "0090_org_ai_agent_config",
  "0095_org_ai_agent_config_provider", "0096_plan_packaging", "0097_import_templates", "0107_integrations_1_fx_cache",
  "0141_org_ai_agent_mode_tone", "0154_tenancy_identity_misc_org_columns", "0165_platform_support_inbox",
  "0168_team_invitations_owner_id", "0198_team_invitations_internal_role",
]) {
  // psql: the files carry their own BEGIN/COMMIT. "already exists" noise is expected.
  spawnSync("psql", [url, "-q", "-f", path.join(ROOT, "drizzle", `${f}.sql`)], { encoding: "utf8" });
}

const RICH = "KESTREL Holdings", OTHER = "MARLIN Estates", EMPTY = "OSPREY New Tenant", OPS = "PLATFORM Ops";
const orgNamed = async (name: string) => (await sql`select id from organizations where name = ${name}`)[0]?.id as string | undefined;
async function ensureOrg(name: string) {
  const found = await orgNamed(name);
  if (found) return { id: found, created: false };
  const [o] = await sql`insert into organizations (organization_code, name, organization_type, products_enabled)
    values (${"PW" + name.split(" ")[0]}, ${name}, 'developer_client', '{mgmt,dev}') returning id`;
  return { id: o.id as string, created: true };
}

const rich = await ensureOrg(RICH);
const other = await ensureOrg(OTHER);
const empty = await ensureOrg(EMPTY);
const ops = await ensureOrg(OPS);

if (rich.created) {
  const dir = path.join(ROOT, "scripts/integration");
  const have = await sql`select count(*)::int n from organizations`;
  if (have[0].n <= 4) {
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".mts")).sort()) {
      const r = spawnSync("npx", ["tsx", "--conditions=react-server", "--import", "./scripts/integration/_harness/register.mjs", `scripts/integration/${f}`], {
        cwd: ROOT, encoding: "utf8",
        env: {
          PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test", DATABASE_URL: url,
          STAY_LINK_KMS_SECRET: "0123456789abcdef0123456789abcdef", SECURITY_ENCRYPTION_SECRET: "0123456789abcdef0123456789abcdef",
          NEXT_PUBLIC_SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_ROLE_KEY: "dummy-service-role-key-000000000",
        } as NodeJS.ProcessEnv,
      });
      console.log("seed via", f, "rc=" + r.status);
    }
  }
  const all = await sql`select id, name from organizations where id <> all(${[rich.id, other.id, empty.id, ops.id]}::uuid[])`;
  const groupA = all.filter((o) => /(A|A2|OfP1)$/.test(o.name)).map((o) => o.id);
  const groupB = all.filter((o) => /B$/.test(o.name)).map((o) => o.id);
  await merge(groupA, rich.id);
  await merge(groupB, other.id);
}

/** Re-home every org-scoped row of `from` into `to`; rows that would collide stay behind. */
async function merge(from: string[], to: string) {
  const tables = await sql`select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'organization_id' and c.data_type = 'uuid'`;
  let moved = 0, left = 0;
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    for (const { table_name: t } of tables) {
      try {
        await tx.savepoint(async (sp) => {
          moved += (await sp`update ${sp(t)} set organization_id = ${to} where organization_id = any(${from}::uuid[])`).count;
        });
      } catch {
        for (const { c } of await tx`select ctid::text c from ${tx(t)} where organization_id = any(${from}::uuid[])`) {
          try {
            await tx.savepoint(async (sp) => {
              moved += (await sp`update ${sp(t)} set organization_id = ${to} where ctid = ${c}::tid`).count;
            });
          } catch { left++; }
        }
      }
    }
  });
  console.log(`merged ${from.length} orgs: ${moved} rows moved, ${left} left behind (unique per org)`);
}

await sql`insert into roles (key, name, description, is_system) values ('super_admin','Super Admin','Super Admin',true) on conflict (key) do nothing`;

// Rows referencing another tenant's records (the integration scripts plant them
// to attack with) would read as leaks here; the app cannot create them.
await sql.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  for (const [child, col, parent] of [
    ["capital_commitments", "project_id", "projects"], ["guest_ai_concierge_sessions", "booking_id", "bookings"],
    ["payout_lines", "owner_id", "owners"], ["payout_lines", "statement_id", "owner_statements"],
  ]) {
    await tx`delete from ${tx(child)} c using ${tx(parent)} p where p.id = c.${tx(col)} and c.organization_id <> p.organization_id`;
  }
});

/** app_users row (+ role) with a fixed e-mail; returns the login identity. */
async function persona(orgId: string, email: string, fullName: string, role: string | null) {
  let [u] = await sql`select id, auth_user_id from app_users where email = ${email}`;
  if (!u) {
    const authId = randomUUID();
    await sql`insert into auth.users (id) values (${authId})`;
    [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${email}, ${fullName}, ${orgId}) returning id, auth_user_id`;
    if (role) await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = ${role}`;
  }
  return { appUserId: u.id as string, sub: u.auth_user_id as string, email, orgId };
}

const personas: Record<string, { sub: string; email: string; orgId: string; appUserId?: string }> = {
  admin: await persona(rich.id, "admin@kestrel.example.test", "Kestrel Admin", "super_admin"),
  other: await persona(other.id, "admin@marlin.example.test", "Marlin Admin", "super_admin"),
  empty: await persona(empty.id, "admin@osprey.example.test", "Osprey Admin", "super_admin"),
  platform: await persona(ops.id, PLATFORM_EMAIL, "Platform Operator", "super_admin"),
  investor: await persona(rich.id, "lp@kestrel.example.test", "Kestrel LP", null),
  owner: await persona(rich.id, "owner@kestrel.example.test", "Kestrel Owner", "investor_owner"),
};
const notes: string[] = [];

// Investor: grant to the investor with the most commitments.
const [inv] = await sql`select i.id from investors i left join commitments c on c.investor_id = i.id
  where i.organization_id = ${rich.id} group by i.id order by count(c.id) desc limit 1`.catch(async () =>
  sql`select id from investors where organization_id = ${rich.id} limit 1`);
if (inv) {
  await sql`delete from app_users_investors where app_user_id = ${personas.investor.appUserId!}`;
  await sql`insert into app_users_investors (app_user_id, investor_id, organization_id) values (${personas.investor.appUserId!}, ${inv.id}, ${rich.id})`;
} else notes.push("no investor in rich org");

// Owner: an owner holding a share of one of the rich org's villas.
const [villa] = await sql`select v.id from villas v join projects p on p.id = v.project_id left join bookings b on b.villa_id = v.id
  where p.organization_id = ${rich.id} group by v.id order by count(b.id) desc limit 1`;
let [own] = await sql`select id from owners where email = 'owner@kestrel.example.test'`;
if (!own && villa) {
  own = await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [own] = await tx`insert into owners (display_name, email, organization_id) values ('Kestrel Villa Owner', 'owner@kestrel.example.test', ${rich.id}) returning id`;
    await tx`insert into ownership_shares (owner_id, villa_id, share_percent, status, starts_on, organization_id)
      values (${own.id}, ${villa.id}, 100, 'active', '2026-01-01', ${rich.id})`;
    return own;
  }).catch((e) => void notes.push("owner seed failed: " + e.message)) as typeof own;
}
if (own) {
  await sql`delete from app_users_owners where app_user_id = ${personas.owner.appUserId!}`;
  await sql`insert into app_users_owners (app_user_id, owner_id, organization_id) values (${personas.owner.appUserId!}, ${own.id}, ${rich.id})`;
}

// Buyer portal login.
const [buyer] = await sql`select b.id, b.supabase_user_id from buyers b left join buyer_unit_assignments a on a.buyer_id = b.id
  where b.organization_id = ${rich.id} group by b.id order by count(a.id) desc limit 1`;
if (buyer) {
  const sub = (buyer.supabase_user_id as string | null) ?? randomUUID();
  await sql`insert into auth.users (id) values (${sub}) on conflict do nothing`;
  await sql`update buyers set supabase_user_id = ${sub}, portal_access_enabled = true where id = ${buyer.id}`;
  personas.buyer = { sub, email: "buyer@kestrel.example.test", orgId: rich.id };
} else notes.push("no buyer in rich org");

await sql`insert into team_invitations (organization_id, email, internal_role_key, token, expires_at)
  select ${rich.id}, 'invitee@kestrel.example.test', 'housekeeper', 'pagewalkinvitexxxxxxxxxxxxxxxxxxxxxxxxxxxxx', now() + interval '30 days'
  where not exists (select 1 from team_invitations where organization_id = ${rich.id})`;
const gaps = await fillGaps(sql, rich.id, [...new Set(Object.values(ID_SOURCES as Record<string, unknown[]>).map((s) => s[0] as string))]);
console.log("rows made for empty tables:", gaps.filled.length, gaps.failed);

// ---- secret links: put a known token on one row of each token table ----
const tokens: Record<string, string> = {};
const known = (k: string) => `pagewalk${k}${"x".repeat(43)}`.slice(0, 43);

const [bk] = await sql`select id from bookings where organization_id = ${rich.id} order by (status in ('confirmed','checked_in')) desc, check_in desc limit 1`;
if (bk) {
  tokens.stay = generateStayToken(() => Buffer.alloc(32, 7));
  await sql`delete from guest_stay_tokens where token_hash = ${hashStayToken(tokens.stay)}`;
  await sql`insert into guest_stay_tokens (booking_id, organization_id, token_hash, token_prefix, expires_at)
    values (${bk.id}, ${rich.id}, ${hashStayToken(tokens.stay)}, ${tokenPrefixFromToken(tokens.stay)}, now() + interval '60 days')`;
  // already past the one-time-code step, so the walk reaches the stay pages themselves
  await sql`insert into guest_stay_token_verifications (guest_stay_token_id, verification_code_hash, channel, status, verified_at, expires_at)
    select id, 'page-walk', 'email', 'verified', now(), now() + interval '60 days' from guest_stay_tokens where token_hash = ${hashStayToken(tokens.stay)}`;
} else notes.push("no booking in rich org");

async function retoken(key: string, table: string, column: string, hash: (t: string) => string) {
  const t = known(key);
  const [row] = await sql`select id from ${sql(table)} where ${sql(column)} = ${hash(t)}`;
  if (!row) {
    const [any] = await sql`select id from ${sql(table)} where organization_id = ${rich.id} and ${sql(column)} is not null limit 1`;
    if (!any) return void notes.push(`no ${table} row for ${key}`);
    await sql`update ${sql(table)} set ${sql(column)} = ${hash(t)} where id = ${any.id}`;
  }
  tokens[key] = t;
}
await retoken("esign", "esign_envelopes", "token_hash", hashEsign);
await retoken("dataroom", "data_room_grants", "token_hash", hashRoom);
await retoken("hold", "direct_booking_holds", "hold_token_hash", hashHoldToken);
await retoken("vendor", "service_vendor_tokens", "token_hash", hashVendorToken);
for (const [key, table, column] of [
  ["offer", "sales_offers", "token"], ["unsubscribe", "nurture_enrollments", "unsubscribe_token"], ["invite", "team_invitations", "token"],
] as const) {
  const [row] = await sql`select ${sql(column)} as t from ${sql(table)} where organization_id = ${rich.id} and ${sql(column)} is not null limit 1`;
  if (row) tokens[key] = row.t; else notes.push(`no ${table} row for ${key}`);
}

// ---- canaries: text that belongs to exactly one tenant, to spot cross-tenant reads ----
const textCols = await sql`select c.table_name t, c.column_name c from information_schema.columns c
  join information_schema.columns o on o.table_schema = c.table_schema and o.table_name = c.table_name and o.column_name = 'organization_id'
  join information_schema.tables tt on tt.table_schema = c.table_schema and tt.table_name = c.table_name and tt.table_type = 'BASE TABLE'
  where c.table_schema = 'public' and c.data_type in ('text','character varying')
    and c.column_name ~ '(^|_)(name|title|code|email|label|subject|reference|number)$'`;
const owned: Record<string, Set<string>> = { rich: new Set(), other: new Set(), empty: new Set(), rest: new Set() };
const bucket = (org: string) => (org === rich.id ? "rich" : org === other.id ? "other" : org === empty.id ? "empty" : "rest");
const collect = (rows: postgres.RowList<postgres.Row[]>) => {
  for (const r of rows) if (r.org && typeof r.v === "string" && r.v.length >= 8) owned[bucket(r.org)].add(r.v);
};
for (const { t, c } of textCols) collect(await sql`select organization_id::text org, ${sql(c)} v from ${sql(t)}`);
for (const c of ["name", "unit_code"]) {
  collect(await sql`select p.organization_id::text org, v.${sql(c)} v from villas v join projects p on p.id = v.project_id`);
}
// Strings the UI itself contains are not evidence of a leak.
const source = (function read(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .map((e) => (e.isDirectory() ? read(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? readFileSync(path.join(dir, e.name), "utf8") : ""))
    .join("\n");
})(path.join(ROOT, "src"));
const canaries: Record<string, string[]> = {};
for (const k of Object.keys(owned)) {
  canaries[k] = [...owned[k]].filter(
    (v) => !Object.entries(owned).some(([k2, set]) => k2 !== k && set.has(v)) && !source.includes(v) &&
      // needs something random-looking or multi-word so it cannot be a plain English word
      (/\d/.test(v) || /@/.test(v) || v.trim().split(/\s+/).length >= 2 || /[a-z0-9]{6}$/.test(v) && /[A-Z_-]/.test(v)),
  );
}

writeFileSync(path.join(OUT, "fixtures.json"), JSON.stringify({ orgs: { rich: rich.id, other: other.id, empty: empty.id }, personas, tokens, canaries, notes }, null, 1));
console.log("tokens:", Object.keys(tokens).join(","), "| canaries:", Object.entries(canaries).map(([k, v]) => `${k}=${v.length}`).join(" "), "| notes:", notes);
await sql.end();

// attach one record of each portal/detail kind to the signed-in persona
execFileSync(process.execPath, [new URL("./link-persona.mjs", import.meta.url).pathname], { stdio: "inherit", env: process.env });
