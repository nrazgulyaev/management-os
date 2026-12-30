"use client";

import Link from "next/link";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { createCalendarFeedAction } from "@/features/integrations/calendar-sync/actions";
import type { ActionResult } from "@/features/projects/actions";

interface Option {
  id: string;
  label: string;
}

const initial: ActionResult | null = null;

export function CalendarFeedForm({
  villas,
  channels,
  cancelHref,
  onSuccess,
  onCancel,
}: {
  villas: Option[];
  channels: Option[];
  cancelHref: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const [state, dispatch] = useActionState(createCalendarFeedAction, initial);
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) {
      if (onSuccess) onSuccess();
      else if (state.redirectTo) router.push(state.redirectTo);
    }
  }, [state, router, onSuccess]);

  return (
    <form action={dispatch}>
      <FormShell
        title="The calendar"
        description="On Airbnb: Calendar, Availability, Connect to another website. On Booking.com: Rates and availability, Sync calendars."
        footer={
          <>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : (
              <Button asChild variant="ghost"><Link href={cancelHref}>Cancel</Link></Button>
            )}
            <SubmitButton>Add the link</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <div className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">
            {state.error}
          </div>
        )}
        <Field label="Name" required error={errs.feedName?.[0]}>
          <input
            name="feedName"
            required
            className={inputCls}
            placeholder="Airbnb, Villa Laut"
          />
        </Field>
        <Field label="Villa" required error={errs.villaId?.[0]}>
          <select name="villaId" defaultValue="" required className={selectCls}>
            <option value="" disabled>Choose the villa</option>
            {villas.map((v) => (
              <option key={v.id} value={v.id}>{v.label}</option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Platform">
            <select name="bookingChannelId" defaultValue="" className={selectCls}>
              <option value="">Another one</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Kind of calendar">
            <select name="feedType" defaultValue="ical" className={selectCls}>
              <option value="ical">Usual calendar</option>
              <option value="airbnb_ical">From Airbnb</option>
              <option value="booking_ical">From Booking.com</option>
              <option value="vrbo_ical">From Vrbo</option>
              <option value="manual_ics">A file kept by hand</option>
            </select>
          </Field>
        </div>
        <Field
          label="Address of the calendar"
          required
          hint="It starts with https. Owners and guests never see it."
          error={errs.feedUrl?.[0]}
        >
          <input
            name="feedUrl"
            type="url"
            required
            className={inputCls}
            placeholder="https://www.airbnb.com/calendar/ical/123456.ics?s=..."
          />
        </Field>
        <Field label="Read it every, minutes">
          <input
            type="number"
            min={5}
            max={60 * 24}
            name="syncIntervalMinutes"
            defaultValue={5}
            className={inputCls}
          />
        </Field>
      </FormShell>
    </form>
  );
}
