import { z } from "zod";

/**
 * Server-only env. Lazily validated so missing values do not crash the
 * marketing/demo surfaces — instead, callers ask `isDbConfigured()` etc.
 * and we render mock fallbacks when the backend isn't wired.
 */

const serverSchema = z.object({
  DATABASE_URL: z.string().url().optional(),
  DIRECT_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  ARCONIQUE_FORCE_MOCK: z.string().optional(),
  ADMIN_BOOTSTRAP_SECRET: z.string().min(16).optional(),
  // v7 — background jobs / cron
  CRON_SECRET: z.string().min(16).optional(),
  APP_BASE_URL: z.string().url().optional(),
  NODE_ENV: z.string().optional(),
  // v8A — notification providers (all optional; missing = noop)
  RESEND_API_KEY: z.string().min(8).optional(),
  RESEND_FROM_EMAIL: z.string().email().optional(),
  TWILIO_ACCOUNT_SID: z.string().min(8).optional(),
  TWILIO_AUTH_TOKEN: z.string().min(8).optional(),
  TWILIO_FROM_SMS: z.string().optional(),
  TWILIO_FROM_WHATSAPP: z.string().optional(),
  /** "1" = never call external providers (default for tests + dev). */
  NOTIFICATIONS_DRY_RUN: z.string().optional(),
  // v8B — AI Operations Co-pilot
  ANTHROPIC_API_KEY: z.string().min(8).optional(),
  ANTHROPIC_MODEL: z.string().optional(),
  /** "1" = never call Anthropic (default for tests + dev). */
  AI_DRY_RUN: z.string().optional(),
  // Stage 6.P6 — additional AI providers
  OPENAI_API_KEY: z.string().min(8).optional(),
  OPENAI_MODEL: z.string().optional(),
  GEMINI_API_KEY: z.string().min(8).optional(),
  GEMINI_MODEL: z.string().optional(),
  /** "anthropic" | "openai" | "gemini" — picks default at process boot. */
  AI_PROVIDER: z.string().optional(),
  // v9G — Wi-Fi password + verification-link encryption.
  // 32+ random bytes, base64 or hex encoded. Used to wrap per-version
  // data keys in `wifi_encryption_keys`. Production must set this; dev
  // falls back to a deterministic key with a loud warning.
  STAY_LINK_KMS_SECRET: z.string().min(32).optional(),
  // Prompt 111 — Security baseline & operational hardening.
  // 32+ random bytes used to wrap MFA TOTP secrets at rest.  Production
  // must set this; dev falls back to a deterministic dev-only key with a
  // loud warning.
  SECURITY_ENCRYPTION_SECRET: z.string().min(32).optional(),
  /** Display name for the otpauth:// issuer label in authenticator apps. */
  MFA_ISSUER: z.string().optional(),
  /** "1" = enable login throttling (default in production). */
  LOGIN_THROTTLE_ENABLED: z.string().optional(),
  /**
   * P0 security — "1"/"true" enables super-admin "view as customer"
   * impersonation. Defaults OFF (see isImpersonationEnabled).
   */
  PLATFORM_IMPERSONATION_ENABLED: z.string().optional(),
  /** Failed-login threshold per email per 10-minute window. */
  LOGIN_MAX_FAILED_PER_EMAIL: z.coerce.number().int().min(1).optional(),
  /** Failed-login threshold per IP per 10-minute window. */
  LOGIN_MAX_FAILED_PER_IP: z.coerce.number().int().min(1).optional(),
  /** Lock duration in minutes when a threshold is exceeded. */
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).optional(),
  /**
   * MFA-THROTTLE-1 — failed second-factor (TOTP / recovery-code) attempts
   * per app_user within the rolling window before the mfa_pending session
   * is locked and the user must re-authenticate. Defaults to 5.
   */
  MFA_MAX_FAILED_PER_USER: z.coerce.number().int().min(1).optional(),
  /** Rolling window (minutes) over which MFA failures are counted. */
  MFA_FAILURE_WINDOW_MINUTES: z.coerce.number().int().min(1).optional(),
  /** Max concurrent runs of any one cron job (always 1 with current locks). */
  CRON_MAX_CONCURRENT_PER_JOB: z.coerce.number().int().min(1).optional(),
  /** Public link to the backup / restore runbook. */
  BACKUP_RUNBOOK_URL: z.string().optional(),
  // Stage 6.P5 — Google Workspace OAuth (Calendar / Gmail / Sheets / Drive).
  // Single OAuth client for all four services; per-service scopes requested
  // at consent time and persisted on the oauth_connections row.
  GOOGLE_WORKSPACE_OAUTH_CLIENT_ID: z.string().min(8).optional(),
  GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET: z.string().min(8).optional(),
  GOOGLE_WORKSPACE_OAUTH_REDIRECT_URI: z.string().url().optional(),
  /** "1" = never call Google — selector returns DryRun. Default: "1" in tests/dev. */
  GOOGLE_WORKSPACE_DRY_RUN: z.string().optional(),
  // Observability spine (Task H) — all optional; missing = local-stdout only.
  /** Sentry DSN. When set, the logger forwards warn/error lines to Sentry. */
  SENTRY_DSN: z.string().optional(),
  /** Logtail (Better Stack) source token. When set, warn/error lines ship to Logtail. */
  LOGTAIL_TOKEN: z.string().optional(),
  /** Minutes a job_run may sit `running` before health reports it stale. Default 60. */
  HEALTH_STALE_JOB_MINUTES: z.coerce.number().int().min(1).optional(),
});

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20).optional(),
  NEXT_PUBLIC_ENABLE_DEMO_MODE: z.string().optional(),
});

const parsedServer = serverSchema.safeParse({
  DATABASE_URL: process.env.DATABASE_URL,
  DIRECT_URL: process.env.DIRECT_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  ARCONIQUE_FORCE_MOCK: process.env.ARCONIQUE_FORCE_MOCK,
  ADMIN_BOOTSTRAP_SECRET: process.env.ADMIN_BOOTSTRAP_SECRET,
  CRON_SECRET: process.env.CRON_SECRET,
  APP_BASE_URL: process.env.APP_BASE_URL,
  NODE_ENV: process.env.NODE_ENV,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
  TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
  TWILIO_FROM_SMS: process.env.TWILIO_FROM_SMS,
  TWILIO_FROM_WHATSAPP: process.env.TWILIO_FROM_WHATSAPP,
  NOTIFICATIONS_DRY_RUN: process.env.NOTIFICATIONS_DRY_RUN,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL,
  AI_DRY_RUN: process.env.AI_DRY_RUN,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_MODEL: process.env.OPENAI_MODEL,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  AI_PROVIDER: process.env.AI_PROVIDER,
  STAY_LINK_KMS_SECRET: process.env.STAY_LINK_KMS_SECRET,
  SECURITY_ENCRYPTION_SECRET: process.env.SECURITY_ENCRYPTION_SECRET,
  MFA_ISSUER: process.env.MFA_ISSUER,
  LOGIN_THROTTLE_ENABLED: process.env.LOGIN_THROTTLE_ENABLED,
  PLATFORM_IMPERSONATION_ENABLED: process.env.PLATFORM_IMPERSONATION_ENABLED,
  LOGIN_MAX_FAILED_PER_EMAIL: process.env.LOGIN_MAX_FAILED_PER_EMAIL,
  LOGIN_MAX_FAILED_PER_IP: process.env.LOGIN_MAX_FAILED_PER_IP,
  LOGIN_LOCK_MINUTES: process.env.LOGIN_LOCK_MINUTES,
  MFA_MAX_FAILED_PER_USER: process.env.MFA_MAX_FAILED_PER_USER,
  MFA_FAILURE_WINDOW_MINUTES: process.env.MFA_FAILURE_WINDOW_MINUTES,
  CRON_MAX_CONCURRENT_PER_JOB: process.env.CRON_MAX_CONCURRENT_PER_JOB,
  BACKUP_RUNBOOK_URL: process.env.BACKUP_RUNBOOK_URL,
  GOOGLE_WORKSPACE_OAUTH_CLIENT_ID: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID,
  GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET,
  GOOGLE_WORKSPACE_OAUTH_REDIRECT_URI: process.env.GOOGLE_WORKSPACE_OAUTH_REDIRECT_URI,
  GOOGLE_WORKSPACE_DRY_RUN: process.env.GOOGLE_WORKSPACE_DRY_RUN,
  SENTRY_DSN: process.env.SENTRY_DSN,
  LOGTAIL_TOKEN: process.env.LOGTAIL_TOKEN,
  HEALTH_STALE_JOB_MINUTES: process.env.HEALTH_STALE_JOB_MINUTES,
});

const parsedPublic = publicSchema.safeParse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_ENABLE_DEMO_MODE: process.env.NEXT_PUBLIC_ENABLE_DEMO_MODE,
});

export const env = {
  server: parsedServer.success ? parsedServer.data : ({} as z.infer<typeof serverSchema>),
  public: parsedPublic.success ? parsedPublic.data : ({} as z.infer<typeof publicSchema>),
};

export function forceMock(): boolean {
  return env.server.ARCONIQUE_FORCE_MOCK === "1";
}

export function isDbConfigured(): boolean {
  return !forceMock() && Boolean(env.server.DATABASE_URL);
}

export function isSupabaseAuthConfigured(): boolean {
  return Boolean(
    env.public.NEXT_PUBLIC_SUPABASE_URL && env.public.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(
    env.public.NEXT_PUBLIC_SUPABASE_URL && env.server.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function isDemoMode(): boolean {
  return env.public.NEXT_PUBLIC_ENABLE_DEMO_MODE === "1";
}

export function isProduction(): boolean {
  return env.server.NODE_ENV === "production";
}

// v8A — notification provider configuration helpers.

export function isNotificationsDryRun(): boolean {
  // Default to dry-run when env is missing — production deployments must
  // explicitly opt in to live delivery by setting NOTIFICATIONS_DRY_RUN=0.
  const flag = env.server.NOTIFICATIONS_DRY_RUN;
  if (flag === undefined) return true;
  return flag === "1" || flag.toLowerCase() === "true";
}

export function isResendConfigured(): boolean {
  return Boolean(env.server.RESEND_API_KEY && env.server.RESEND_FROM_EMAIL);
}

export function isTwilioConfigured(): boolean {
  return Boolean(env.server.TWILIO_ACCOUNT_SID && env.server.TWILIO_AUTH_TOKEN);
}

// v8B — AI configuration helpers.

export function isAiDryRun(): boolean {
  const flag = env.server.AI_DRY_RUN;
  // Explicit values always win — operators can force dry-run for
  // tests/CI even when keys are configured.
  if (flag !== undefined) return flag === "1" || flag.toLowerCase() === "true";

  // AI-ACTIVATION-1: when AI_DRY_RUN isn't set, infer mode from
  // provider-key presence. If ANY provider key is configured,
  // operators clearly intend live calls; defaulting to dry-run
  // produces silent surprises (the "AI not configured" bug that
  // shipped receipt OCR with full keys present on Vercel).
  const hasAnyKey =
    Boolean(env.server.ANTHROPIC_API_KEY) ||
    Boolean(env.server.OPENAI_API_KEY) ||
    Boolean(env.server.GEMINI_API_KEY);
  return !hasAnyKey;
}

export function isAiConfigured(): boolean {
  return Boolean(env.server.ANTHROPIC_API_KEY);
}

export function aiModel(): string {
  // claude-3-5-haiku-* was retired by Anthropic on 2026-02-19 (404).
  // claude-haiku-4-5 is the current small model already used by the
  // tier router (tier 1) and the platform connection probe.
  return env.server.ANTHROPIC_MODEL || "claude-haiku-4-5";
}

// Stage 6.P6 — additional AI providers.

export function isOpenAiConfigured(): boolean {
  return Boolean(env.server.OPENAI_API_KEY);
}

export function isGeminiConfigured(): boolean {
  return Boolean(env.server.GEMINI_API_KEY);
}

/**
 * "anthropic" | "openai" | "gemini" | "dry_run".
 * Returns the active default provider for `getAIProvider()`.
 */
export function aiProviderDefault(): string {
  if (isAiDryRun()) return "dry_run";
  if (env.server.AI_PROVIDER === "openai" && isOpenAiConfigured()) {
    return "openai";
  }
  if (env.server.AI_PROVIDER === "gemini" && isGeminiConfigured()) {
    return "gemini";
  }
  if (isAiConfigured()) return "anthropic";
  if (isOpenAiConfigured()) return "openai";
  if (isGeminiConfigured()) return "gemini";
  return "dry_run";
}

// -----------------------------------------------------------------------------
// Prompt 111 — Security baseline & operational hardening helpers.
// -----------------------------------------------------------------------------

export function securityEncryptionSecret(): string | null {
  return env.server.SECURITY_ENCRYPTION_SECRET ?? null;
}

export function isSecurityEncryptionConfigured(): boolean {
  return Boolean(env.server.SECURITY_ENCRYPTION_SECRET);
}

export function mfaIssuer(): string {
  return env.server.MFA_ISSUER || "Arconique";
}

export function isLoginThrottleEnabled(): boolean {
  const flag = env.server.LOGIN_THROTTLE_ENABLED;
  if (flag === undefined) return true;
  return flag === "1" || flag.toLowerCase() === "true";
}

/**
 * P0 security — super-admin "view as customer" impersonation is disabled
 * by default and must be explicitly opted into per environment. Unlike
 * login throttling (default ON), this defaults OFF: a live impersonation
 * path is a standing account-takeover surface, so it stays dark until an
 * operator deliberately sets PLATFORM_IMPERSONATION_ENABLED=1.
 */
export function isImpersonationEnabled(): boolean {
  const flag = env.server.PLATFORM_IMPERSONATION_ENABLED;
  if (flag === undefined) return false;
  return flag === "1" || flag.toLowerCase() === "true";
}

export function loginMaxFailedPerEmail(): number {
  return env.server.LOGIN_MAX_FAILED_PER_EMAIL ?? 5;
}

export function loginMaxFailedPerIp(): number {
  return env.server.LOGIN_MAX_FAILED_PER_IP ?? 20;
}

export function loginLockMinutes(): number {
  return env.server.LOGIN_LOCK_MINUTES ?? 15;
}

export function mfaMaxFailedPerUser(): number {
  return env.server.MFA_MAX_FAILED_PER_USER ?? 5;
}

export function mfaFailureWindowMinutes(): number {
  return env.server.MFA_FAILURE_WINDOW_MINUTES ?? 10;
}

export function cronMaxConcurrentPerJob(): number {
  return env.server.CRON_MAX_CONCURRENT_PER_JOB ?? 1;
}

export function backupRunbookUrl(): string | null {
  return env.server.BACKUP_RUNBOOK_URL ?? null;
}

// v9G — Wi-Fi + verification encryption helpers.

/**
 * Returns the configured KMS secret, or `null` if missing. Callers in
 * production must treat `null` as "fail closed" — encryption / decryption
 * surfaces refuse to operate. In dev we fall back to a deterministic
 * placeholder with a loud `console.warn` so local dev keeps working.
 */
export function stayLinkKmsSecret(): string | null {
  return env.server.STAY_LINK_KMS_SECRET ?? null;
}

export function isStayLinkKmsConfigured(): boolean {
  return Boolean(env.server.STAY_LINK_KMS_SECRET);
}

// Stage 6.P5 — Google Workspace OAuth helpers.

export function googleWorkspaceOAuthClientId(): string | null {
  return env.server.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID ?? null;
}

export function googleWorkspaceOAuthClientSecret(): string | null {
  return env.server.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET ?? null;
}

export function googleWorkspaceOAuthRedirectUri(): string | null {
  return env.server.GOOGLE_WORKSPACE_OAUTH_REDIRECT_URI ?? null;
}

export function isGoogleWorkspaceConfigured(): boolean {
  return Boolean(
    env.server.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID &&
      env.server.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET &&
      env.server.GOOGLE_WORKSPACE_OAUTH_REDIRECT_URI,
  );
}

export function isGoogleWorkspaceDryRun(): boolean {
  // Default to dry-run when env is missing or unconfigured.
  const flag = env.server.GOOGLE_WORKSPACE_DRY_RUN;
  if (flag === undefined) return !isGoogleWorkspaceConfigured();
  return flag === "1" || flag.toLowerCase() === "true";
}

// -----------------------------------------------------------------------------
// Observability spine (Task H) — health-threshold helpers.
// -----------------------------------------------------------------------------

/** Minutes a job_run may sit `running` before /api/cron/health flags it stale. */
export function healthStaleJobMinutes(): number {
  return env.server.HEALTH_STALE_JOB_MINUTES ?? 60;
}
