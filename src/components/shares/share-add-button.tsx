"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { ShareForm, type ShareVilla } from "@/app/(dashboard)/dashboard/shares/new/form";

export function ShareAddButton({
  owners,
  villas,
  today,
}: {
  owners: { id: string; label: string }[];
  villas: ShareVilla[];
  today: string;
}) {
  return (
    <ModalFirstAddButton
      label="Set an owner"
      modalTitle="Who owns the villa"
      modalDescription="Pick the owner and the villa, then save. That is all when the villa has one owner."
      formComponent={ShareForm}
      formProps={{ owners, villas, today }}
      newRouteHref="/dashboard/shares/new"
      size="xl"
      testId="share-add-trigger"
    />
  );
}
