"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { ExpenseForm, type ExpenseFormProps } from "./expense-form";

export function ExpenseAddButton(props: Pick<ExpenseFormProps, "villas" | "projects" | "pools" | "poolId" | "today">) {
  return <ModalFirstAddButton label={props.poolId ? "Add a pool cost" : "Add expense"} modalTitle={props.poolId ? "Add a pool cost" : "Add expense"} formComponent={ExpenseForm} formProps={props} size="lg" testId="expense-add-trigger" />;
}
