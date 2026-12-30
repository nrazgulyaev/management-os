"use client";

import { useRouter } from "next/navigation";
import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { archiveComplianceItemAction, createComplianceItemAction, markRenewedAction, markRenewingAction, updateComplianceItemAction } from "@/features/compliance/actions";
import { CATEGORIES, CATEGORY_LABEL, type ComplianceCategory, type RadarEntry } from "@/lib/compliance/compliance-pure";

type Options = { villas: { id: string; label: string }[]; staff: { id: string; label: string }[]; users: { id: string; label: string }[] };
type Answer = { ok: true } | { ok: false; error: string };
const answer = async (call: Promise<{ ok: boolean; error?: string }>): Promise<Answer> => {
  const r = await call;
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "That did not work. Try again." };
};

type Values = {
  category: ComplianceCategory;
  title: string;
  referenceNumber: string;
  issuer: string;
  issuedOn: string;
  expiresOn: string;
  renewalLeadDays: string;
  villaId: string;
  staffId: string;
  responsibleUserId: string;
  documentUrl: string;
  notes: string;
};
const EMPTY: Values = {
  category: "permit",
  title: "",
  referenceNumber: "",
  issuer: "",
  issuedOn: "",
  expiresOn: "",
  renewalLeadDays: "60",
  villaId: "",
  staffId: "",
  responsibleUserId: "",
  documentUrl: "",
  notes: "",
};

function Pick({ value, empty, options, onChange }: { value: string; empty: string; options: { id: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Fields({ options, v, set }: { options: Options; v: Values; set: (part: Partial<Values>) => void }) {
  return (
    <>
      <Row label="What it is" wide>
        <input required maxLength={200} value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="Pondok wisata licence" />
      </Row>
      <Row label="Kind">
        <select value={v.category} onChange={(e) => set({ category: e.target.value as ComplianceCategory })}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Villa">
        <Pick value={v.villaId} empty="The whole company" options={options.villas} onChange={(villaId) => set({ villaId })} />
      </Row>
      <Row label="Given on">
        <input type="date" value={v.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} />
      </Row>
      <Row label="Runs out on">
        <input type="date" value={v.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} />
      </Row>
      <Row label="Number">
        <input value={v.referenceNumber} onChange={(e) => set({ referenceNumber: e.target.value })} />
      </Row>
      <Row label="Who gave it">
        <input value={v.issuer} onChange={(e) => set({ issuer: e.target.value })} />
      </Row>
      <Row label="Who renews it" hint="Gets the reminders. Nobody means the director and the operations manager.">
        <Pick value={v.responsibleUserId} empty="Nobody yet" options={options.users} onChange={(responsibleUserId) => set({ responsibleUserId })} />
      </Row>
      <Row label="Remind this many days before">
        <input type="number" min={1} max={730} value={v.renewalLeadDays} onChange={(e) => set({ renewalLeadDays: e.target.value })} />
      </Row>
      <Row label="Person" hint="For a visa, a KITAS or a work contract">
        <Pick value={v.staffId} empty="Not about a person" options={options.staff} onChange={(staffId) => set({ staffId })} />
      </Row>
      <Row label="Link to the paper">
        <input type="url" value={v.documentUrl} onChange={(e) => set({ documentUrl: e.target.value })} placeholder="https://" />
      </Row>
      <Row label="Note" wide>
        <textarea rows={2} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Row>
    </>
  );
}
const toInput = (v: Values) => ({ ...v, renewalLeadDays: Number(v.renewalLeadDays) || 60 });

export function NewItemButton({ options }: { options: Options }) {
  return (
    <FormButton label="Add a paper" title="New paper with a date" submit="Add" initial={EMPTY} save={(v) => answer(createComplianceItemAction(toInput(v)))}>
      {(v, set) => <Fields options={options} v={v} set={set} />}
    </FormButton>
  );
}

export function ItemButtons({ entry: e, options }: { entry: RadarEntry; options: Options }) {
  const id = e.registerId;
  if (!id) return null;
  const initial: Values = {
    ...EMPTY,
    category: e.category,
    title: e.title,
    referenceNumber: e.reference ?? "",
    expiresOn: e.expiry ?? "",
    villaId: e.villaId ?? "",
    issuer: e.extra?.issuer ?? "",
    issuedOn: e.extra?.issuedOn ?? "",
    staffId: e.extra?.staffId ?? "",
    documentUrl: e.extra?.documentUrl ?? "",
    notes: e.extra?.notes ?? "",
    responsibleUserId: e.responsibleUserId ?? "",
    renewalLeadDays: String(e.leadDays),
  };
  return (
    <>
      <FormButton
        label="Renewed"
        className="btn btn-sm btn-ghost"
        title="It is renewed"
        description={e.title}
        submit="Save"
        size="sm"
        initial={{ until: "", number: "" }}
        save={(v) => answer(markRenewedAction(id, v.until, v.number))}
      >
        {(v, set) => (
          <>
            <Row label="Now runs out on" wide>
              <input type="date" required value={v.until} onChange={(x) => set({ until: x.target.value })} />
            </Row>
            <Row label="New number" hint="If it has changed" wide>
              <input value={v.number} onChange={(x) => set({ number: x.target.value })} />
            </Row>
          </>
        )}
      </FormButton>
      <FormButton label="Change" className="btn btn-sm btn-ghost" title={e.title} submit="Save" initial={initial} save={(v) => answer(updateComplianceItemAction(id, toInput(v)))}>
        {(v, set) => (
          <>
            <Fields options={options} v={v} set={set} />
            <div className="fin-row" data-wide>
              <div className="chat-press">
                {e.status !== "renewing" && <ActButton label="We are renewing it" act={() => answer(markRenewingAction(id))} />}
                <ActButton label="Put away" sure="Put this paper away? Its reminders stop." act={() => answer(archiveComplianceItemAction(id))} />
              </div>
            </div>
          </>
        )}
      </FormButton>
    </>
  );
}

/** Shows another villa at once, without a button. */
export function VillaPick({ value, villas, category }: { value: string; villas: { id: string; label: string }[]; category: string }) {
  const router = useRouter();
  return (
    <select
      className="later-pick"
      aria-label="Villa"
      value={value}
      onChange={(e) => {
        const q = new URLSearchParams({ ...(e.target.value && { villa: e.target.value }), ...(category && { category }) }).toString();
        router.push(`/dashboard/compliance${q ? `?${q}` : ""}`);
      }}
    >
      <option value="">All villas</option>
      <option value="company">The whole company</option>
      {villas.map((v) => (
        <option key={v.id} value={v.id}>
          {v.label}
        </option>
      ))}
    </select>
  );
}
