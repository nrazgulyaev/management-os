"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye } from "lucide-react";
import { startImpersonationAction } from "@/lib/subscription-os/actions";

export function ImpersonationStartButton({
  organizationCode,
}: {
  organizationCode: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <span className="inline-flex items-center gap-2">
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          const r = await startImpersonationAction(organizationCode);
          if (!r.ok) {
            setError(r.error ?? "Could not open the customer view.");
            return;
          }
          // Land on the customer cabinet — the banner stays pinned there.
          router.push("/dashboard");
          router.refresh();
        });
      }}
      className="inline-flex items-center gap-2 text-sm text-ink hover:text-accent disabled:opacity-50"
    >
      <Eye className="w-4 h-4" strokeWidth={1.75} />
      {pending ? "Starting…" : "View as customer"}
    </button>
    {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </span>
  );
}
