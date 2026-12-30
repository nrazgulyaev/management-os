"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { runWifiMigrationAction } from "@/features/villa-guides/wifi-migrate-action";

/** Encrypts the passwords that are still stored as plain text. */
export function ProtectWifiButton() {
  const router = useRouter();
  const [said, setSaid] = React.useState<{ bad: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <span className="press">
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const res = await runWifiMigrationAction().catch(() => null);
            if (!res?.ok) return setSaid({ bad: true, text: res?.error ?? "That did not work. Try again." });
            const { migrated, failed } = res.result;
            setSaid(failed > 0 ? { bad: true, text: `${migrated} encrypted, ${failed} did not work` } : { bad: false, text: `${migrated} encrypted` });
            router.refresh();
          })
        }
      >
        {busy ? "Encrypting…" : "Encrypt them now"}
      </button>
      {said && (
        <span role={said.bad ? "alert" : "status"} data-bad={said.bad || undefined}>
          {said.text}
        </span>
      )}
    </span>
  );
}
