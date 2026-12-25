/**
 * Exit "view as customer". A plain HTML form POST to the exit route handler
 * (no JS / server action needed — the middleware write gate refuses server
 * actions while a session is active, but exempts this one endpoint).
 */
export function ImpersonationEndButton() {
  return (
    <form method="post" action="/api/platform/impersonation/end">
      <button
        type="submit"
        className="text-xs font-medium bg-accent text-ink-inverse px-4 py-2 rounded-full hover:bg-accent/90"
      >
        Exit customer view
      </button>
    </form>
  );
}
