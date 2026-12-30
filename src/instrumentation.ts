import * as Sentry from "@sentry/nextjs";
import { isWarmUpRequest } from "@/features/auth/session-gate-pure";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Captures errors from Server Components, route handlers, Server Actions
// and middleware — no build-time code injection needed.
//
// The keep-warm sweep opens pages with no signed-in user, so many of them throw
// "not authenticated" while the layout redirects. That is expected: reported, it
// was 51 false errors every 5 minutes. Only a request with the cron secret is skipped.
export const onRequestError: typeof Sentry.captureRequestError = (error, request, context) => {
  const headers = new Map(Object.entries(request.headers));
  const get = (name: string) => {
    const value = headers.get(name);
    return typeof value === "string" ? value : null;
  };
  if (isWarmUpRequest(request.method, { get }, process.env.CRON_SECRET)) return;
  Sentry.captureRequestError(error, request, context);
};
