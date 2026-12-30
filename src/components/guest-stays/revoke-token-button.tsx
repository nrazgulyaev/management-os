"use client";

import { Problem, useSave } from "@/components/finance/finance-form";
import { askText } from "@/components/ui/ask";
import { revokeGuestStayTokenAction } from "@/features/guest-stays/actions";

/** Closes the guest's page at once, so it asks first. */
export function RevokeTokenButton({ id }: { id: string }) {
  const { busy, error, run } = useSave();
  return (
    <span className="fin-act">
      <button
        type="button"
        className="btn btn-ghost"
        disabled={busy}
        onClick={async () => {
          const reason = await askText("Cancel this link? The guest's page closes at once. To let them in again you make a new link.", { label: "Reason, if you want to note it", min: 0, confirmLabel: "Cancel the link", cancelLabel: "Keep it", danger: true });
          if (reason === null) return;
          run(async () => {
            const fd = new FormData();
            fd.set("id", id);
            if (reason.trim()) fd.set("reason", reason.trim().slice(0, 400));
            const res = await revokeGuestStayTokenAction(null, fd);
            return res.ok ? { ok: true } : { ok: false, error: res.error };
          });
        }}
      >
        {busy ? "Closing…" : "Cancel the link"}
      </button>
      <Problem>{error}</Problem>
    </span>
  );
}
