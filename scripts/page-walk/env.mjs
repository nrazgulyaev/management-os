// Shared settings for the page walk. LOCAL DATABASE ONLY.
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function localDatabaseUrl() {
  const url = process.env.DATABASE_URL ?? "";
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("page-walk: DATABASE_URL is required"); }
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || parsed.port !== (process.env.PAGE_WALK_DB_PORT ?? "54329") || parsed.search) {
    throw new Error("page-walk: refusing — DATABASE_URL must be the local test DB on localhost:54329");
  }
  return url;
}

/** Next.js loads .env files by itself; any of these could point at production. */
export function refuseEnvFiles() {
  for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    if (existsSync(path.join(ROOT, f))) throw new Error(`page-walk: refusing — ${f} exists in the repo root`);
  }
}

export const APP_PORT = Number(process.env.PAGE_WALK_APP_PORT ?? 3217);
export const AUTH_PORT = Number(process.env.PAGE_WALK_AUTH_PORT ?? 54398);
export const APP = `http://localhost:${APP_PORT}`;
export const AUTH_URL = `http://127.0.0.1:${AUTH_PORT}`;
export const PG_TAP_PORT = Number(process.env.PAGE_WALK_PG_PORT ?? 54397);
export const PLATFORM_EMAIL = "platform@page-walk.example.test";

export const OUT = path.resolve(ROOT, process.env.PAGE_WALK_OUT ?? "tmp/page-walk");
mkdirSync(OUT, { recursive: true });

/** The complete environment of `next build` / `next start` — nothing is inherited. */
export function appEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    // a local build must never report to the real Sentry project
    NEXT_PUBLIC_SENTRY_DSN: "http://x@localhost:9/1",
    SENTRY_DSN: "http://x@localhost:9/1",
    DATABASE_URL: localDatabaseUrl(),
    NEXT_PUBLIC_SUPABASE_URL: AUTH_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "page-walk-anon-key-000000000000",
    SUPABASE_SERVICE_ROLE_KEY: "page-walk-service-role-key-000000",
    STAY_LINK_KMS_SECRET: "0123456789abcdef0123456789abcdef",
    SECURITY_ENCRYPTION_SECRET: "0123456789abcdef0123456789abcdef",
    CRON_SECRET: "page-walk-cron-secret-0000",
    APP_BASE_URL: APP,
    PLATFORM_ADMIN_EMAILS: PLATFORM_EMAIL,
    // errors of a local run must not reach the real Sentry
    NEXT_PUBLIC_SENTRY_DSN: "http://x@localhost:9/1",
    SENTRY_DSN: "http://x@localhost:9/1",
    NOTIFICATIONS_DRY_RUN: "1",
    AI_DRY_RUN: "1",
    GOOGLE_WORKSPACE_DRY_RUN: "1",
  };
}
