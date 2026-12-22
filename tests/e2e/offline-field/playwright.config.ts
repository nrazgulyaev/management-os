import { defineConfig, devices } from "@playwright/test";
import { APP_PORT, FAKE_PORT, appEnv } from "./env.mjs";

/** Offline field-work suite. Own config + `*.offline.ts` naming so no other runner picks it up. */
export default defineConfig({
  testDir: ".",
  testMatch: "*.offline.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 90_000,
  // Retry timers in the app run on a 30 s poll; assertions must outlast one.
  expect: { timeout: 45_000 },
  outputDir: "../../../test-results/offline-field",
  use: { baseURL: `http://localhost:${APP_PORT}`, serviceWorkers: "allow" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["iPhone 14"] } },
  ],
  webServer: [
    { command: "node tests/e2e/offline-field/fake-supabase.mjs", cwd: "../../..", url: `http://localhost:${FAKE_PORT}/__ctl/ping`, env: { ...appEnv, FAKE_SUPABASE_PORT: String(FAKE_PORT) } as Record<string, string>, reuseExistingServer: false },
    { command: `npx next start -p ${APP_PORT}`, cwd: "../../..", url: `http://localhost:${APP_PORT}/manifest.json`, env: appEnv as Record<string, string>, reuseExistingServer: false, timeout: 120_000 },
  ],
});
