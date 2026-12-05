/**
 * INT-2 (Stage 10.7 audit) — shared Sentry init options for the browser,
 * Node and Edge runtimes. Production had no error tracking at all, so the
 * hang class and the swallowed-error class were invisible.
 *
 * The DSN is a public value (it ships to every browser); NEXT_PUBLIC_SENTRY_DSN
 * overrides it. Events are sent from deployed builds only, unless a DSN is
 * set explicitly in the environment (local verification).
 */
export const SENTRY_DSN =
  process.env.NEXT_PUBLIC_SENTRY_DSN ||
  "https://91b2d5238204d3e9526f385388aaaccf@o4512546684469248.ingest.de.sentry.io/4512546695348304";

export const sentryEnabled =
  process.env.NODE_ENV === "production" || Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

export const sentryEnvironment =
  process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV || "development";

/** 100% of traces locally, 10% in production. */
export const tracesSampleRate = process.env.NODE_ENV === "production" ? 0.1 : 1.0;

/**
 * Guest, owner and investor data flows through request bodies and cookies
 * (session tokens). Keep both out of Sentry; the SDK's denylist still
 * filters headers / query params with sensitive keys.
 */
export const dataCollection = {
  httpBodies: [] as [],
  cookies: false,
};
