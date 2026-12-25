"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveListingCardAction } from "@/features/villas/listing-card-actions";
import type { ListingCardValues } from "@/features/villas/listing-card-pure";

const toForm = (c: ListingCardValues | null) => ({
  title: c?.title ?? "",
  summary: c?.summary ?? "",
  description: c?.description ?? "",
  amenities: (c?.amenities ?? []).join("\n"),
  maxGuests: c?.maxGuests ? String(c.maxGuests) : "",
  houseRules: c?.houseRules ?? "",
  checkInFrom: c?.checkInFrom?.slice(0, 5) ?? "",
  checkOutUntil: c?.checkOutUntil?.slice(0, 5) ?? "",
  cancellationPolicy: c?.cancellationPolicy ?? "",
  freeCancelDays: c?.freeCancelDays?.toString() ?? "",
  driverAddress: c?.driverAddress ?? "",
});

export function ListingCardForm({ villaId, card }: { villaId: string; card: ListingCardValues | null }) {
  const router = useRouter();
  const [values, setValues] = useState(() => toForm(card));
  const [beds, setBeds] = useState(() => (card?.beds ?? []).map((b) => ({ ...b, count: String(b.count) })));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const bind = (name: keyof typeof values) => ({
    id: `listing-${name}`,
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  const setBed = (i: number, patch: Partial<(typeof beds)[number]>) => setBeds((all) => all.map((b, n) => (n === i ? { ...b, ...patch } : b)));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setMessage(null);
        start(async () => {
          const r = await saveListingCardAction({ villaId, ...values, beds: beds.map((b) => ({ ...b, count: Number(b.count) })) });
          setMessage(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error });
          if (r.ok) router.refresh();
        });
      }}
    >
      <Field label="Title" htmlFor="listing-title">
        <Input {...bind("title")} className="min-h-11 w-full" maxLength={120} />
      </Field>
      <Field label="Summary" htmlFor="listing-summary" help="One or two sentences shown first.">
        <Textarea {...bind("summary")} className="w-full" rows={2} maxLength={500} />
      </Field>
      <Field label="Description" htmlFor="listing-description">
        <Textarea {...bind("description")} className="w-full" rows={7} maxLength={10000} />
      </Field>
      <Field label="Amenities" htmlFor="listing-amenities" help="One per line.">
        <Textarea {...bind("amenities")} className="w-full" rows={5} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Guests" htmlFor="listing-maxGuests">
          <Input {...bind("maxGuests")} className="min-h-11 w-full" type="number" min={1} max={100} inputMode="numeric" />
        </Field>
        <Field label="Check-in from" htmlFor="listing-checkInFrom">
          <Input {...bind("checkInFrom")} className="min-h-11 w-full" type="time" />
        </Field>
        <Field label="Check-out until" htmlFor="listing-checkOutUntil">
          <Input {...bind("checkOutUntil")} className="min-h-11 w-full" type="time" />
        </Field>
      </div>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="field-label mb-1">Beds</legend>
        {beds.length === 0 && <p className="m-0 text-sm text-ink-tertiary">No beds listed yet.</p>}
        {beds.map((b, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr] gap-2 sm:grid-cols-[2fr_2fr_90px_auto]">
            <Input aria-label={`Bed ${i + 1}: room`} placeholder="Room" className="min-h-11 min-w-0" value={b.room} onChange={(e) => setBed(i, { room: e.target.value })} required maxLength={60} />
            <Input aria-label={`Bed ${i + 1}: bed type`} placeholder="Bed type, e.g. King" className="min-h-11 min-w-0" value={b.type} onChange={(e) => setBed(i, { type: e.target.value })} required maxLength={60} />
            <Input aria-label={`Bed ${i + 1}: number`} type="number" min={1} max={20} className="min-h-11 min-w-0" value={b.count} onChange={(e) => setBed(i, { count: e.target.value })} required />
            <Button type="button" variant="ghost" className="h-11" aria-label={`Remove bed ${i + 1}`} onClick={() => setBeds((all) => all.filter((_, n) => n !== i))}>
              <Trash2 className="h-4 w-4" aria-hidden /> Remove
            </Button>
          </div>
        ))}
        <Button type="button" variant="secondary" className="h-11 self-start" onClick={() => setBeds((all) => [...all, { room: "", type: "", count: "1" }])}>
          <Plus className="h-4 w-4" aria-hidden /> Add bed
        </Button>
      </fieldset>
      <Field label="House rules" htmlFor="listing-houseRules">
        <Textarea {...bind("houseRules")} className="w-full" rows={4} maxLength={5000} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Cancellation policy" htmlFor="listing-cancellationPolicy">
          <Select {...bind("cancellationPolicy")} className="min-h-11 w-full">
            <option value="">Not stated</option>
            <option value="flexible">Flexible</option>
            <option value="moderate">Moderate</option>
            <option value="firm">Firm</option>
            <option value="strict">Strict</option>
            <option value="non_refundable">Non-refundable</option>
          </Select>
        </Field>
        {values.cancellationPolicy !== "non_refundable" && (
          <Field label="Free cancellation, days before check-in" htmlFor="listing-freeCancelDays" help="Your booking site shows guests the exact date. Leave empty to promise nothing.">
            <Input {...bind("freeCancelDays")} className="min-h-11 w-full" type="number" min={0} max={365} inputMode="numeric" />
          </Field>
        )}
      </div>
      <Field label="Address for a driver" htmlFor="listing-driverAddress" help="In Indonesian, with a landmark. Guests show it to a taxi driver from their cabinet.">
        <Textarea {...bind("driverAddress")} className="w-full" rows={3} maxLength={400} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="accent" className="h-11" disabled={pending}>
          {pending ? "Saving…" : "Save listing card"}
        </Button>
        {message && (
          <span role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-success" : "text-danger"}`}>
            {message.text}
          </span>
        )}
      </div>
    </form>
  );
}
