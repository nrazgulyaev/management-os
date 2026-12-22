"use client";

/** Shown when work is waiting on the device but the session has ended. */
export function SignInToSync() {
  const next = typeof window === "undefined" ? "/field" : window.location.pathname + window.location.search;
  return (
    <p className="text-ink">
      You are signed out. Your work is safe on this device.{" "}
      {/* Full page load: the signed-out app shell must not be reused. */}
      <a href={`/login?next=${encodeURIComponent(next)}`} className="inline-flex min-h-[36px] items-center font-medium underline">
        Sign in to send it
      </a>
    </p>
  );
}
