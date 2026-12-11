#!/usr/bin/env tsx
/**
 * Stage 5 — read-only demo logins for the sales demo company
 * "Arconique DEMO" (organisation code ARCONIQUE_DEFAULT).
 *
 * Each login:
 *   - belongs to ARCONIQUE_DEFAULT with ONE role,
 *   - sees ONE product (app_metadata.allowed_products),
 *   - is view-only (app_metadata.demo_read_only — enforced in middleware
 *     against the signed token; saving/deleting returns 403).
 *
 * Idempotent: existing logins get their password + flags refreshed and the
 * membership/role re-provisioned.
 *
 * Usage (founder; writes to the database the env points at):
 *   DEMO_LOGIN_PASSWORD='<shared demo password, 12+ chars>' npm run demo:provision-logins
 * The password is never printed.
 */

import { createClient } from "@supabase/supabase-js";
import { sql } from "drizzle-orm";
import { getDb, closeDb } from "./lib/db-script";
import { DEMO_LOGINS } from "./lib/demo-logins";

const ORG_CODE = "ARCONIQUE_DEFAULT";

async function main() {
  const password = process.env.DEMO_LOGIN_PASSWORD ?? "";
  if (password.length < 12) {
    throw new Error("Set DEMO_LOGIN_PASSWORD (12+ characters) — the shared password for all demo logins.");
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing.");
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const db = getDb();

  const orgRes = (await db.execute(
    sql`SELECT id::text AS id FROM organizations WHERE organization_code = ${ORG_CODE} LIMIT 1`,
  )) as unknown as Array<{ id: string }>;
  const orgId = orgRes[0]?.id;
  if (!orgId) throw new Error(`Organisation ${ORG_CODE} not found.`);

  const existing = new Map<string, string>();
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`listUsers: ${error.message}`);
    for (const u of data.users) if (u.email) existing.set(u.email.toLowerCase(), u.id);
    if (data.users.length < 1000) break;
  }

  for (const d of DEMO_LOGINS) {
    const appMetadata = { demo_read_only: true, allowed_products: [d.product] };
    let authId = existing.get(d.email);
    if (authId) {
      const { error } = await admin.auth.admin.updateUserById(authId, {
        password,
        app_metadata: appMetadata,
        user_metadata: { full_name: d.fullName },
      });
      if (error) throw new Error(`${d.email}: ${error.message}`);
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: d.email,
        password,
        email_confirm: true,
        app_metadata: appMetadata,
        user_metadata: { full_name: d.fullName },
      });
      if (error || !data.user) throw new Error(`${d.email}: ${error?.message ?? "create failed"}`);
      authId = data.user.id;
    }
    await db.execute(sql`SELECT public.provision_app_user(
      ${authId}::uuid, ${d.email}::text, ${d.fullName}::text, ${orgId}::uuid,
      ${d.internalRole}::text, ${d.cabinetRole}::text
    )`);
    console.log(`✓ ${d.product === "mgmt" ? "Management " : "Development"}  ${d.label.padEnd(28)} ${d.email}`);
  }
  console.log(`\n${DEMO_LOGINS.length} demo logins ready (view-only). Password: the DEMO_LOGIN_PASSWORD you set.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
