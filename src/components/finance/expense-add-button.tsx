"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { ExpenseForm, type ExpenseFormProps } from "./expense-form";

export function ExpenseAddButton(props: Pick<ExpenseFormProps, "villas" | "projects" | "today">) {
  return <ModalFirstAddButton label="Add expense" modalTitle="Add expense" formComponent={ExpenseForm} formProps={props} size="lg" testId="expense-add-trigger" />;
}
