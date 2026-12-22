"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { PreferenceForm } from "./preference-form";

export function PreferenceAddButton() {
  return (
    <ModalFirstAddButton
      label="Add preference"
      modalTitle="Add preference"
      modalDescription="Configure a per-user, per-owner, per-role or global channel preference."
      formComponent={PreferenceForm}
    />
  );
}
