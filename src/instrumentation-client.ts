import * as Sentry from "@sentry/nextjs";
import {
  SENTRY_DSN,
  dataCollection,
  sentryEnabled,
  sentryEnvironment,
  tracesSampleRate,
} from "@/lib/observability/sentry-options";

Sentry.init({
  dsn: SENTRY_DSN,
  enabled: sentryEnabled,
  environment: sentryEnvironment,
  tracesSampleRate,
  dataCollection,
  // Session Replay only for sessions that hit an error (all text and
  // inputs masked by default) — keeps quota low and avoids recording
  // ordinary browsing of guest / owner data.
  integrations: [Sentry.replayIntegration()],
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
