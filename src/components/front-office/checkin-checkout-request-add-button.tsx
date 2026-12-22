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
      modalTitle="New check-in / check-out request"
      modalDescription="Log an early check-in, late check-out, expected-checkout update, or early-checkout notice."
      formComponent={CheckinCheckoutRequestForm}
      formProps={{ bookings }}
    />
  );
}
