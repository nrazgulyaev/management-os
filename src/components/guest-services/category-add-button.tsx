"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { CategoryEditorForm } from "./category-editor";

export function CategoryAddButton() {
  return <ModalFirstAddButton label="New group" modalTitle="New group" formComponent={CategoryEditorForm} size="md" />;
}
