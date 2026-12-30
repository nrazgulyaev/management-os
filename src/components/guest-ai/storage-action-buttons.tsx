"use client";

import * as React from "react";
import { ActButton } from "@/components/finance/finance-form";
import { validateGuestRequestAttachmentBucketAction } from "@/features/guest-ai-concierge/storage-bucket-actions";
import { runMetadataStripPendingAction } from "@/features/guest-ai-concierge/metadata-strip-actions";
import { runAttachmentCleanupAction } from "@/features/guest-ai-concierge/attachment-cleanup-actions";

type Said = { ok: true; said: string } | { ok: false; error: string };

function Press({ label, busyLabel, act }: { label: string; busyLabel: string; act: () => Promise<Said> }) {
  const [said, setSaid] = React.useState<string | null>(null);
  return (
    <>
      <ActButton
        label={label}
        busyLabel={busyLabel}
        className="btn btn-ghost"
        act={async () => {
          setSaid(null);
          const res = await act();
          if (res.ok) setSaid(res.said);
          return res;
        }}
      />
      {said && <span role="status">{said}</span>}
    </>
  );
}

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export function ValidateBucketButton() {
  return (
    <Press
      label="Check now"
      busyLabel="Checking…"
      act={async () => {
        const out = await validateGuestRequestAttachmentBucketAction();
        return out.ok ? { ok: true, said: "Checked just now." } : out;
      }}
    />
  );
}

export function StripPendingButton() {
  return (
    <Press
      label="Check waiting files"
      busyLabel="Checking…"
      act={async () => {
        const out = await runMetadataStripPendingAction();
        if (!out.ok) return out;
        return { ok: true, said: out.scanned === 0 ? "Nothing is waiting." : `${files(out.succeeded)} ready${out.failed ? `, ${files(out.failed)} did not pass` : ""}.` };
      }}
    />
  );
}

export function CleanupStaleButton() {
  return (
    <Press
      label="Remove unfinished uploads"
      busyLabel="Removing…"
      act={async () => {
        const out = await runAttachmentCleanupAction();
        if (!out.ok) return out;
        return { ok: true, said: out.outcome.scanned === 0 ? "Nothing to remove." : `${files(out.outcome.deleted)} removed.` };
      }}
    />
  );
}
