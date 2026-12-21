"use client";

import { useRouter } from "next/navigation";
import { IdentityUploader, type ExistingIdentityDoc } from "@/components/identity-docs/identity-uploader";
import {
  completeBuyerIdentityUploadAction,
  requestBuyerIdentityUploadAction,
} from "@/lib/buyer-portal/identity-actions";
import { allowedDocTypes } from "@/lib/identity-docs/rules";

/** Buyer portal: upload the passport / ID (and an optional company deed). */
export function BuyerIdentityDocs({
  idDoc,
  deedDoc,
  editable,
}: {
  idDoc: ExistingIdentityDoc | null;
  deedDoc: ExistingIdentityDoc | null;
  editable: boolean;
}) {
  const router = useRouter();
  const slots = [
    {
      slot: 0,
      label: "Passport or ID",
      hint: "Passport, KTP, KITAS or driver licence of the buyer (or the authorised signatory for a company).",
      existing: idDoc,
    },
    {
      slot: 1,
      label: "Company deed (only if buying through a company)",
      hint: "Deed of establishment / articles of association.",
      existing: deedDoc,
    },
  ];
  return (
    <div className="space-y-3">
      {slots.map((s) => (
        <IdentityUploader
          key={s.slot}
          subject="buyer"
          slot={s.slot}
          label={s.label}
          hint={s.hint}
          docTypes={allowedDocTypes("buyer", s.slot)}
          existing={s.existing}
          editable={editable}
          request={(a) => requestBuyerIdentityUploadAction({ slot: s.slot, ...a })}
          complete={(a) => completeBuyerIdentityUploadAction({ slot: s.slot, ...a })}
          onDone={() => router.refresh()}
        />
      ))}
    </div>
  );
}
