/**
 * Stage 10.7 Phase 4 #6 — real-DB check of the impersonation session store
 * (migration 0197): create → end → wrong-org / wrong-operator end refused →
 * idempotent end. Local throwaway Postgres only.
 *
 *   env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test \
 *     DATABASE_URL=postgres://postgres@localhost:54329/t_platform \
 *     npx tsx --conditions=react-server scripts/integration/platform-impersonation.mts
 */
const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error("REFUSING: DATABASE_URL must be a local database");
  process.exit(2);
}

const { eq } = await import("drizzle-orm");
const { getDb } = await import("../../src/lib/db/client");
const { appUsers } = await import("../../src/lib/db/schema/identity");
const { organizations } = await import("../../src/lib/db/schema/saas");
const { platformImpersonationSessions } = await import(
  "../../src/lib/db/schema/platform-impersonation"
);
const { createImpersonationSession, endImpersonationSession } = await import(
  "../../src/features/impersonation/session"
);
const { verifyImpersonationToken } = await import(
  "../../src/features/impersonation/token-pure"
);

let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failed++;
}

const SECRET = "s".repeat(48);
const db = getDb()!;
// Its own two organisations, so it also runs on an empty database.
await db.insert(organizations).values(
  ["A", "B"].map((n) => ({ organizationCode: `IMP-${n}-${Date.now()}`, name: `Impersonation ${n}`, organizationType: "partner_organization" })),
);
const [org] = await db.select().from(organizations).limit(1);
const [other] = await db.select().from(organizations).offset(1).limit(1);
const [admin] = await db
  .insert(appUsers)
  .values({ email: `imp-${Date.now()}@test.local`, fullName: "Imp Op", organizationId: org.id })
  .returning();

const s = await createImpersonationSession({
  adminUserId: admin.id,
  operatorEmail: admin.email,
  organizationId: other.id,
  organizationCode: other.organizationCode,
  tier: "support",
  secret: SECRET,
});
const payload = await verifyImpersonationToken(s.token, SECRET);
check("token verifies and carries target org + operator", payload?.oid === other.id && payload?.aid === admin.id);
check("TTL <= 60 min", payload!.exp - payload!.iat <= 3600);

const [row] = await db
  .select()
  .from(platformImpersonationSessions)
  .where(eq(platformImpersonationSessions.id, s.sessionId));
check(
  "session row persisted (tier support, live, target org)",
  row?.tier === "support" && row.endedAt === null && row.organizationId === other.id,
);

const wrong = await endImpersonationSession({
  sessionId: s.sessionId,
  adminUserId: admin.id,
  organizationId: org.id,
  reason: "x",
});
check("end with WRONG org is refused", wrong === null);
const wrongUser = await endImpersonationSession({
  sessionId: s.sessionId,
  adminUserId: "00000000-0000-4000-8000-000000000000",
  organizationId: other.id,
  reason: "x",
});
check("end with WRONG operator is refused", wrongUser === null);
const ended = await endImpersonationSession({
  sessionId: s.sessionId,
  adminUserId: admin.id,
  organizationId: other.id,
  reason: "operator_exit",
});
check("end succeeds once", ended !== null);
const again = await endImpersonationSession({
  sessionId: s.sessionId,
  adminUserId: admin.id,
  organizationId: other.id,
  reason: "operator_exit",
});
check("end is idempotent (second end = no-op)", again === null);
const [after] = await db
  .select()
  .from(platformImpersonationSessions)
  .where(eq(platformImpersonationSessions.id, s.sessionId));
check("row marked ended with reason", after.endedAt !== null && after.endedReason === "operator_exit");

await db.delete(appUsers).where(eq(appUsers.id, admin.id)); // cascades the session
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
