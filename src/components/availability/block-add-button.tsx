"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { CalendarBlockForm } from "./calendar-block-form";

export function CalendarBlockAddButton({
  villas,
  label = "Close days",
}: {
  villas: { id: string; label: string }[];
  label?: string;
}) {
  return (
    <ModalFirstAddButton
      label={label}
      modalTitle="Close days"
      modalDescription="For repairs, a big cleaning or days you keep for yourself. Guests cannot book them."
      formComponent={CalendarBlockForm}
      formProps={{ villas }}
      newRouteHref="/dashboard/availability/blocks/new"
      size="xl"
      testId="calendar-block-add-trigger"
    />
  );
}
