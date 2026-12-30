"use client";

import { DocumentForm } from "@/app/(dashboard)/dashboard/documents/new/form";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import type { Place } from "@/features/documents/places";

export function DocumentAddButton({ places, agents = [] }: { places: Record<string, Place[]>; agents?: { id: string; name: string }[] }) {
  return (
    <ModalFirstAddButton
      label="New document"
      modalTitle="New document"
      modalDescription="Write down what it is and what it is about."
      formComponent={DocumentForm}
      formProps={{ places, agents }}
      newRouteHref="/dashboard/documents/new"
      size="lg"
      testId="document-add-trigger"
    />
  );
}
