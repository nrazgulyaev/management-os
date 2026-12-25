"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import {
  PayoutLineForm,
  type PayoutLineFormOption,
} from "@/components/finance/payout-line-form";

export function PayoutLineAddButton({
  owners,
  batches,
}: {
  owners: PayoutLineFormOption[];
  batches: PayoutLineFormOption[];
}) {
  return (
    <ModalFirstAddButton
      label="New payout"
      modalTitle="New payout"
      modalDescription="A transfer to an owner. It can go on its own or in a batch."
      formComponent={PayoutLineForm}
      formProps={{ owners, batches }}
      variant="secondary"
      size="lg"
      testId="payout-line-add-trigger"
    />
  );
}
