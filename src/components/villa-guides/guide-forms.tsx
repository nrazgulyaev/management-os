"use client";

import * as React from "react";
import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import {
  archiveEmergencyContactAction,
  archiveGuideSectionAction,
  archiveNeighborhoodPlaceAction,
  archiveWifiCredentialAction,
  restoreWifiCredentialAction,
  upsertEmergencyContactAction,
  upsertGuideSectionAction,
  upsertNeighborhoodPlaceAction,
  upsertWifiAction,
} from "@/features/villa-guides/actions";
import type { ActionResult } from "@/features/projects/actions";
import { CONTACTS, PAGES, PLACES, type Anchor, type Where } from "./kinds";

export interface Places {
  complexes: Where[];
  villas: Where[];
}
type Values = Record<string, string | boolean>;
type Act = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
const FAILED = "That did not work. Try again.";

async function send(act: Act, values: Values) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, String(v));
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? FAILED };
}

/** "p:…" for a complex, "v:…" for one villa. */
const anchorOf = (at: string) => ({ projectId: at.startsWith("p:") ? at.slice(2) : "", villaId: at.startsWith("v:") ? at.slice(2) : "" });

function WhereRow({ places, value, onChange, wide }: { places: Places; value: string; onChange: (v: string) => void; wide?: boolean }) {
  return (
    <Row label="Who it is for" hint="What is written for one villa is shown there instead of the text for the complex" wide={wide}>
      <select required className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>
          Choose
        </option>
        <optgroup label="Every villa of a complex">
          {places.complexes.map((p) => (
            <option key={p.id} value={`p:${p.id}`}>
              {p.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="One villa">
          {places.villas.map((v) => (
            <option key={v.id} value={`v:${v.id}`}>
              {v.label}
            </option>
          ))}
        </optgroup>
      </select>
    </Row>
  );
}

const Pick = ({ words, value, onChange }: { words: Record<string, string>; value: string; onChange: (v: string) => void }) => (
  <select required className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="" disabled>
      Choose
    </option>
    {Object.entries(words).map(([k, label]) => (
      <option key={k} value={k}>
        {label}
      </option>
    ))}
  </select>
);

const Shown = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => (
  <label className="fin-tick">
    <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
    Guests see it
  </label>
);

const Text = ({ value, set, max = 160, ...rest }: { value: string; set: (v: string) => void; max?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) => (
  <input className={inputCls} maxLength={max} value={value} onChange={(e) => set(e.target.value)} {...rest} />
);

const EDIT = "btn btn-ghost btn-sm";
const firstPlace = (p: Places) => (p.complexes.length === 1 ? `p:${p.complexes[0]!.id}` : "");

/** Files under a key keep their place in the list: it is saved back as it was. */
interface Saved extends Anchor {
  id: string;
  sortOrder: number;
  guestVisible: boolean;
}

export function PageButton({ places, page, startOpen }: { places: Places; page?: Saved & { sectionKey: string; title: string; bodyMd: string | null }; startOpen?: boolean }) {
  return (
    <FormButton
      label={page ? "Edit" : "Write a page"}
      className={page ? EDIT : undefined}
      title={page ? page.title : "Write a page of the guide"}
      submit="Save"
      size="lg"
      startOpen={startOpen}
      initial={{ at: firstPlace(places), sectionKey: page?.sectionKey ?? "", title: page?.title ?? "", bodyMd: page?.bodyMd ?? "", guestVisible: page?.guestVisible ?? true }}
      save={({ at, ...v }) => send(upsertGuideSectionAction, { ...v, sortOrder: String(page?.sortOrder ?? 0), ...(page ? { id: page.id } : anchorOf(at)) })}
    >
      {(v, set) => (
        <>
          {!page && (
            <>
              <WhereRow places={places} value={v.at} onChange={(at) => set({ at })} />
              <Row label="What it is about">
                <Pick words={PAGES} value={v.sectionKey} onChange={(k) => set({ sectionKey: k, title: v.title && v.title !== PAGES[v.sectionKey as keyof typeof PAGES] ? v.title : PAGES[k as keyof typeof PAGES] })} />
              </Row>
            </>
          )}
          <Row label="Heading" wide>
            <Text required minLength={2} value={v.title} set={(title) => set({ title })} />
          </Row>
          <Row label="Text" hint="Start a line with a dash to make a list. **Two stars** around a word make it bold." wide>
            <textarea rows={12} maxLength={8000} className={textareaCls} value={v.bodyMd} onChange={(e) => set({ bodyMd: e.target.value })} />
          </Row>
          <Shown on={v.guestVisible} set={(guestVisible) => set({ guestVisible })} />
        </>
      )}
    </FormButton>
  );
}

export function WifiButton({ places, wifi, startOpen }: { places: Places; wifi?: { id: string; networkName: string; instructionsMd: string | null; hasPassword: boolean }; startOpen?: boolean }) {
  return (
    <FormButton
      label={wifi ? "Edit" : "Add Wi-Fi"}
      className={wifi ? EDIT : undefined}
      title={wifi ? wifi.networkName : "Add a Wi-Fi network"}
      description="The password is stored encrypted. A guest sees it only after confirming who they are."
      submit="Save"
      startOpen={startOpen}
      initial={{ at: firstPlace(places), networkName: wifi?.networkName ?? "", displayPassword: "", instructionsMd: wifi?.instructionsMd ?? "" }}
      save={({ at, ...v }) => send(upsertWifiAction, { ...v, ...(wifi ? { id: wifi.id } : anchorOf(at)) })}
    >
      {(v, set) => (
        <>
          {!wifi && <WhereRow wide places={places} value={v.at} onChange={(at) => set({ at })} />}
          <Row label="Network name">
            <Text required value={v.networkName} set={(networkName) => set({ networkName })} />
          </Row>
          <Row label={wifi?.hasPassword ? "New password" : "Password"} hint={wifi?.hasPassword ? "Leave empty to keep the one we have" : undefined}>
            <Text value={v.displayPassword} set={(displayPassword) => set({ displayPassword })} autoComplete="off" spellCheck={false} />
          </Row>
          <Row label="A tip for the guest" wide>
            <textarea rows={3} maxLength={2000} className={textareaCls} placeholder="The signal is best in the living room" value={v.instructionsMd} onChange={(e) => set({ instructionsMd: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function ContactButton({ places, contact }: { places: Places; contact?: Saved & { label: string; contactType: string; phone: string | null; whatsapp: string | null; email: string | null; address: string | null; notesMd: string | null } }) {
  return (
    <FormButton
      label={contact ? "Edit" : "Add a contact"}
      className={contact ? EDIT : undefined}
      title={contact ? contact.label : "Add a contact"}
      submit="Save"
      size="lg"
      initial={{
        at: firstPlace(places),
        contactType: contact?.contactType ?? "",
        label: contact?.label ?? "",
        phone: contact?.phone ?? "",
        whatsapp: contact?.whatsapp ?? "",
        email: contact?.email ?? "",
        address: contact?.address ?? "",
        notesMd: contact?.notesMd ?? "",
        guestVisible: contact?.guestVisible ?? true,
      }}
      save={({ at, ...v }) => send(upsertEmergencyContactAction, { ...v, sortOrder: String(contact?.sortOrder ?? 0), ...(contact ? { id: contact.id } : anchorOf(at)) })}
    >
      {(v, set) => (
        <>
          {!contact && <WhereRow places={places} value={v.at} onChange={(at) => set({ at })} />}
          <Row label="Who it is">
            <Pick words={CONTACTS} value={v.contactType} onChange={(contactType) => set({ contactType })} />
          </Row>
          <Row label="Name" hint="As the guest reads it">
            <Text required minLength={2} value={v.label} set={(label) => set({ label })} />
          </Row>
          <Row label="Phone">
            <Text type="tel" max={40} value={v.phone} set={(phone) => set({ phone })} />
          </Row>
          <Row label="WhatsApp">
            <Text type="tel" max={40} value={v.whatsapp} set={(whatsapp) => set({ whatsapp })} />
          </Row>
          <Row label="Email">
            <Text type="email" value={v.email} set={(email) => set({ email })} />
          </Row>
          <Row label="Address" wide>
            <Text max={500} value={v.address} set={(address) => set({ address })} />
          </Row>
          <Row label="Note for the guest" wide>
            <textarea rows={2} maxLength={2000} className={textareaCls} value={v.notesMd} onChange={(e) => set({ notesMd: e.target.value })} />
          </Row>
          <Shown on={v.guestVisible} set={(guestVisible) => set({ guestVisible })} />
        </>
      )}
    </FormButton>
  );
}

export function PlaceButton({
  places,
  place,
}: {
  places: Places;
  place?: Saved & { name: string; category: string; descriptionMd: string | null; address: string | null; googleMapsUrl: string | null; distanceLabel: string | null; travelTimeLabel: string | null; imageUrl: string | null };
}) {
  return (
    <FormButton
      label={place ? "Edit" : "Add a place"}
      className={place ? EDIT : undefined}
      title={place ? place.name : "Add a place nearby"}
      submit="Save"
      size="lg"
      initial={{
        at: firstPlace(places),
        category: place?.category ?? "",
        name: place?.name ?? "",
        distanceLabel: place?.distanceLabel ?? "",
        travelTimeLabel: place?.travelTimeLabel ?? "",
        address: place?.address ?? "",
        googleMapsUrl: place?.googleMapsUrl ?? "",
        imageUrl: place?.imageUrl ?? "",
        descriptionMd: place?.descriptionMd ?? "",
        guestVisible: place?.guestVisible ?? true,
      }}
      save={({ at, ...v }) => send(upsertNeighborhoodPlaceAction, { ...v, sortOrder: String(place?.sortOrder ?? 0), ...(place ? { id: place.id } : anchorOf(at)) })}
    >
      {(v, set) => (
        <>
          {!place && <WhereRow places={places} value={v.at} onChange={(at) => set({ at })} />}
          <Row label="What it is">
            <Pick words={PLACES} value={v.category} onChange={(category) => set({ category })} />
          </Row>
          <Row label="Name" wide>
            <Text required minLength={2} value={v.name} set={(name) => set({ name })} />
          </Row>
          <Row label="How far">
            <Text max={80} placeholder="1.2 km" value={v.distanceLabel} set={(distanceLabel) => set({ distanceLabel })} />
          </Row>
          <Row label="How long it takes">
            <Text max={80} placeholder="4 minutes by scooter" value={v.travelTimeLabel} set={(travelTimeLabel) => set({ travelTimeLabel })} />
          </Row>
          <Row label="Address" wide>
            <Text max={500} value={v.address} set={(address) => set({ address })} />
          </Row>
          <Row label="Link to Google Maps" wide>
            <Text type="url" max={2000} value={v.googleMapsUrl} set={(googleMapsUrl) => set({ googleMapsUrl })} />
          </Row>
          <Row label="Link to a photo" wide>
            <Text type="url" max={2000} value={v.imageUrl} set={(imageUrl) => set({ imageUrl })} />
          </Row>
          <Row label="Why we like it" wide>
            <textarea rows={3} maxLength={2000} className={textareaCls} value={v.descriptionMd} onChange={(e) => set({ descriptionMd: e.target.value })} />
          </Row>
          <Shown on={v.guestVisible} set={(guestVisible) => set({ guestVisible })} />
        </>
      )}
    </FormButton>
  );
}

const REMOVE: Record<"page" | "contact" | "place" | "wifi", { act: Act; what: string }> = {
  page: { act: archiveGuideSectionAction, what: "page" },
  contact: { act: archiveEmergencyContactAction, what: "contact" },
  place: { act: archiveNeighborhoodPlaceAction, what: "place" },
  wifi: { act: archiveWifiCredentialAction, what: "network" },
};

export function RemoveButton({ kind, id, name }: { kind: keyof typeof REMOVE; id: string; name: string }) {
  const { act, what } = REMOVE[kind];
  return <ActButton label="Remove" busyLabel="Removing…" sure={`Remove the ${what} “${name}”? Guests will no longer see it.`} act={() => send(act, { id })} />;
}

export function RestoreWifiButton({ id }: { id: string }) {
  return <ActButton label="Show to guests again" act={() => send(restoreWifiCredentialAction, { id })} />;
}
