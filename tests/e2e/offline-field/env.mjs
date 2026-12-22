// The only environment the app and the fake server get. Local values, no real secrets.
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 4121);
export const FAKE_PORT = Number(process.env.FAKE_SUPABASE_PORT ?? 4122);
export const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54329/t_w12b";
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL)) throw new Error("E2E_DATABASE_URL must be a local database");
export const appEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DATABASE_URL,
  NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${FAKE_PORT}`,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-anon-key-0000000000000000",
  SUPABASE_SERVICE_ROLE_KEY: "e2e-service-role-key-000000000000",
  STAY_LINK_KMS_SECRET: "0123456789abcdef0123456789abcdef",
  SECURITY_ENCRYPTION_SECRET: "0123456789abcdef0123456789abcdef",
  // Error tracking is on in production builds: point it at the fake server so
  // nothing from a test run reaches the real project. Inlined at build time.
  NEXT_PUBLIC_SENTRY_DSN: `http://e2e@localhost:${FAKE_PORT}/1`,
  NOTIFICATIONS_DRY_RUN: "1",
  AI_DRY_RUN: "1",
  NEXT_TELEMETRY_DISABLED: "1",
};
