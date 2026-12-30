"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { ServiceEditorForm, type CategoryOption, type NamedService, type ProjectOption, type VillaOption } from "./service-editor";

export function ServiceAddButton(props: { categories: CategoryOption[]; projects: ProjectOption[]; villas: VillaOption[]; known: NamedService[] }) {
  return (
    <ModalFirstAddButton
      label="New service"
      modalTitle="New service"
      formComponent={ServiceEditorForm}
      formProps={props}
      newRouteHref="/dashboard/guest-services/catalog/new"
      size="lg"
      testId="guest-service-add-trigger"
    />
  );
}
