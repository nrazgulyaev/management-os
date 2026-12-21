"use client";

import { useRouter } from "next/navigation";
import {
  IdentityUploader,
  type ExistingIdentityDoc,
} from "@/components/identity-docs/identity-uploader";
import {
  completeGuestIdentityUploadAction,
  requestGuestIdentityUploadAction,
} from "@/features/checkins/guest-identity-actions";
import { allowedDocTypes } from "@/lib/identity-docs/rules";

/**
 * Guest stay app: one passport / ID per adult. Copy stays factual: the villa
 * requires it for guest registration. Files are private; the guest only ever
 * sees status here, never a link to the file.
 */
export function GuestIdentityDocs({
  token,
  adults,
  docs,
  storageReady,
}: {
  token: string;
  adults: number;
  docs: Array<ExistingIdentityDoc & { slot: number }>;
  storageReady: boolean;
}) {
  const router = useRouter();
  return (
    <section className="rounded-xl border border-line-soft bg-surface p-6 flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-medium text-ink">Passport / ID</h2>
        <p className="text-sm text-ink-secondary mt-1">
          Required by the villa for guest registration - one document per adult. Files are kept
          privately, visible only to the villa team, and deleted after your stay.
        </p>
      </div>
      {!storageReady ? (
        <p className="text-sm text-ink-secondary">
          Online upload is not available right now - please show your passport to the team on
          arrival.
        </p>
      ) : (
        Array.from({ length: adults }, (_, slot) => (
          <IdentityUploader
            key={slot}
            subject="guest"
            slot={slot}
            label={adults > 1 ? `Adult ${slot + 1}` : "Passport / ID"}
            docTypes={allowedDocTypes("guest", slot)}
            existing={docs.find((d) => d.slot === slot) ?? null}
            editable
            request={(a) => requestGuestIdentityUploadAction({ token, slot, ...a })}
            complete={(a) => completeGuestIdentityUploadAction({ token, slot, ...a })}
            onDone={() => router.refresh()}
          />
        ))
      )}
    </section>
  );
}
