"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { ShareForm } from "@/app/(dashboard)/dashboard/shares/new/form";
import type { VillaPool } from "@/features/villa-pools/pure";

export function ShareAddButton({
  owners,
  villas,
}: {
  owners: { id: string; label: string }[];
  villas: { id: string; label: string; pool?: VillaPool | null }[];
}) {
  return (
    <ModalFirstAddButton
      label="New share"
      modalTitle="New share"
      modalDescription="Who owns which part of a villa. All shares of one villa together make 100%."
      formComponent={ShareForm}
      formProps={{ owners, villas }}
      newRouteHref="/dashboard/shares/new"
      size="xl"
      testId="share-add-trigger"
    />
  );
}
