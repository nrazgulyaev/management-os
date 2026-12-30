/**
 * Stage 10.6.B.4 — Modal-First Add for calendar feeds.
 *
 * Used on both /dashboard/bookings/sync and /dashboard/integrations/calendar-feeds.
 */
"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { CalendarFeedForm } from "./feed-form";

export function CalendarFeedAddButton({
  villas,
  channels,
  cancelHref,
  label = "Add a link",
}: {
  villas: { id: string; label: string }[];
  channels: { id: string; label: string }[];
  cancelHref: string;
  label?: string;
}) {
  return (
    <ModalFirstAddButton
      label={label}
      modalTitle="Add a calendar feed"
      modalDescription="Paste the calendar address from Airbnb, Booking.com, Vrbo or any other site."
      formComponent={CalendarFeedForm}
      formProps={{ villas, channels, cancelHref }}
      newRouteHref="/dashboard/integrations/calendar-feeds/new"
      size="lg"
      testId="calendar-feed-add-trigger"
    />
  );
}
