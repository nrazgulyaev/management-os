// Shared bootstrap for the write-flow integration scripts. Local DB only.
//   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test DATABASE_URL=postgres://postgres@localhost:54329/t \
//     npx tsx --conditions=react-server --import ./scripts/integration/_harness/register.mjs <script>
import postgres from "postgres";
import { randomUUID } from "node:crypto";

const LOCAL = process.env.DATABASE_URL ?? "";
if (!/@localhost:54329\//.test(LOCAL)) throw new Error("refusing: not the local test DB (localhost:54329)");
export const sql = postgres(LOCAL, { max: 2, onnotice: () => {} });

export const tag = Math.random().toString(36).slice(2, 8);
let fails = 0;
export const check = (name: string, ok: boolean, extra = "") => {
  console.log(ok ? "PASS" : "FAIL", name, extra);
  if (!ok) fails++;
};
export const failCount = () => fails;
export function done() {
  console.log(fails ? `${fails} FAILED` : "ALL PASS");
  return sql.end().then(() => process.exit(fails ? 1 : 0));
}

const ROLES: Array<[string, string]> = [
  ["super_admin", "Super Admin"], ["director", "Director"], ["operations_manager", "Operations Manager"],
  ["property_manager", "Property Manager"], ["finance_manager", "Finance Manager"], ["accountant", "Accountant"],
  ["concierge", "Concierge"], ["housekeeping_supervisor", "Housekeeping Supervisor"], ["housekeeper", "Housekeeper"],
  ["technician", "Technician"], ["procurement_manager", "Procurement Manager"], ["security", "Security"],
  ["sales_manager", "Sales Manager"], ["investor_owner", "Investor / Owner"], ["investor_viewer", "Investor viewer"],
  ["agent", "External Agent"],
];
export async function ensureRoles() {
  for (const [key, name] of ROLES) {
    await sql`insert into roles (key, name, description, is_system) values (${key}, ${name}, ${name}, true) on conflict (key) do nothing`;
  }
}

export interface World { orgId: string; userId: string; authId: string; email: string; }

/** Org + one app user holding `roleKeys` (default super_admin = org admin). */
export async function makeOrg(label: string, type: "management" | "developer" = "developer", roleKeys = ["super_admin"]): Promise<World> {
  await ensureRoles();
  const [org] = await sql`insert into organizations (organization_code, name, organization_type) values (${label + tag}, ${label}, ${type === "management" ? "partner_organization" : "developer_client"}) returning id`;
  const authId = randomUUID();
  const email = `${label.toLowerCase()}-${tag}@example.test`;
  await sql`insert into auth.users (id) values (${authId})`;
  const [u] = await sql`insert into app_users (auth_user_id, email, full_name, organization_id) values (${authId}, ${email}, ${label + " Admin"}, ${org.id}) returning id`;
  for (const k of roleKeys) {
    await sql`insert into user_roles (user_id, role_id) select ${u.id}, id from roles where key = ${k}`;
  }
  return { orgId: org.id, userId: u.id, authId, email };
}

/** Act as this world's user for subsequent server-action calls. */
export function loginAs(w: World) {
  (globalThis as { __TEST_AUTH_USER?: unknown }).__TEST_AUTH_USER = { id: w.authId, email: w.email };
}

export function fd(o: Record<string, string | number | boolean | null | undefined>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) f.set(k, String(v));
  return f;
}

/** Run a server action; swallow Next's redirect() throw and report where it went. */
export async function act<T>(fn: () => Promise<T>): Promise<{ result?: T; redirect?: string; error?: string }> {
  try {
    return { result: await fn() };
  } catch (e) {
    const err = e as { digest?: string; message?: string };
    if (typeof err.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) {
      return { redirect: err.digest.split(";")[2] };
    }
    return { error: err.message ?? String(e) };
  }
}
