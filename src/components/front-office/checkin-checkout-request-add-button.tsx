"use client";

import type { ComponentProps } from "react";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { CheckinCheckoutRequestForm } from "./checkin-checkout-request-form";

export function CheckinCheckoutRequestAddButton({
  bookings,
}: Pick<ComponentProps<typeof CheckinCheckoutRequestForm>, "bookings">) {
  return (
    <ModalFirstAddButton
      label="New request"
      modalTitle="New request"
      modalDescription="The guest wants to come earlier or leave later."
      formComponent={CheckinCheckoutRequestForm}
      formProps={{ bookings }}
    />
  );
}
