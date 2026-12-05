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
});
