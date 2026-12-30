"use client";

import * as React from "react";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { WorkCard } from "@/components/dashboard/work-page";
import { ActButton } from "@/components/direct-booking/act-button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/checkbox";
import {
  createOfferAction,
  revokeOfferAction,
  saveCouponAction,
  savePaymentRulesAction,
  saveSiteAction,
  setCouponActiveAction,
  type SiteFormState,
} from "@/features/booking-site/admin-actions";

export interface VillaOption {
  id: string;
  name: string;
  note?: string;
}

function Result({ state }: { state: SiteFormState }) {
  return state?.error ? (
    <p role="alert" className="m-0 text-sm text-danger">
      {state.error}
    </p>
  ) : state?.ok ? (
    <p role="status" className="m-0 text-sm text-success">
      {state.ok}
    </p>
  ) : null;
}

/** A form that keeps what was typed when the server says no. */
function useForm(action: (prev: SiteFormState, f: FormData) => Promise<SiteFormState>) {
  const [state, dispatch, pending] = useActionState(async (prev: SiteFormState, f: FormData) => {
    try {
      return await action(prev, f);
    } catch {
      return { error: "That did not work. Check your access and try again." };
    }
  }, null);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => dispatch(data));
  };
  return { state, pending, onSubmit };
}

function VillaChecks({ villas, chosen, legend }: { villas: VillaOption[]; chosen: string[]; legend: string }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="field-label mb-1">{legend}</legend>
      <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">
        {villas.length === 0 && <p className="m-0 text-sm text-ink-3">No villas yet.</p>}
        {villas.map((v) => (
          <div key={v.id} className="flex min-w-0 flex-wrap items-center gap-x-2">
            <Checkbox name="villaIds" value={v.id} defaultChecked={chosen.includes(v.id)} label={<span className="break-words">{v.name}</span>} />
            {v.note && <span className="text-xs text-ink-3">{v.note}</span>}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export interface SiteValues {
  slug: string;
  title: string;
  intro: Partial<Record<"en" | "ru" | "id", string>>;
  defaultLanguage: string;
  contactEmail: string | null;
  contactPhone: string | null;
  contactWhatsapp: string | null;
  indexing: boolean;
  villaIds: string[];
  balanceDueDays: number | null;
}

/** One line of a page form: what it is, the field, and a word of help. */
function Line({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label>
      <span className="text-label">{label}</span>
      {children}
      {help && <small>{help}</small>}
    </label>
  );
}

const LANGUAGES = { en: "English", ru: "Russian", id: "Indonesian" } as const;

export function SiteSettingsForm({ values, villas }: { values: SiteValues; villas: VillaOption[] }) {
  const { state, pending, onSubmit } = useForm(saveSiteAction);
  return (
    <form onSubmit={onSubmit} className="sheet-form site-form">
      <WorkCard title="What guests read">
        <div className="two">
          <Line label="Name of the site" help="Guests see it at the top of every page.">
            <input name="title" defaultValue={values.title} maxLength={80} required />
          </Line>
          <Line label="Address" help="The site opens at /book/your-address.">
            <input name="slug" defaultValue={values.slug} maxLength={40} required autoCapitalize="none" spellCheck={false} />
          </Line>
        </div>
        <Line label="First language" help="Villa descriptions are shown as you typed them.">
          <select name="defaultLanguage" defaultValue={values.defaultLanguage}>
            {Object.entries(LANGUAGES).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Line>
        {(Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]).map((l) => (
          <Line key={l} label={`Welcome text in ${LANGUAGES[l]}`}>
            <textarea name={`intro_${l}`} rows={3} maxLength={1000} defaultValue={values.intro[l] ?? ""} />
          </Line>
        ))}
      </WorkCard>
      <WorkCard title="Villas on the site" count={villas.length}>
        {villas.length === 0 ? (
          <p className="case-none">No villas yet.</p>
        ) : (
          <div className="site-villas">
            {villas.map((v) => (
              <label key={v.id}>
                <input type="checkbox" name="villaIds" value={v.id} defaultChecked={values.villaIds.includes(v.id)} />
                <span>
                  <b>{v.name}</b>
                  {v.note && <small>{v.note}</small>}
                </span>
              </label>
            ))}
          </div>
        )}
      </WorkCard>
      <WorkCard title="Contacts and rules">
        <div className="two">
          <Line label="Email">
            <input name="contactEmail" type="email" defaultValue={values.contactEmail ?? ""} />
          </Line>
          <Line label="Phone">
            <input name="contactPhone" defaultValue={values.contactPhone ?? ""} />
          </Line>
          <Line label="WhatsApp">
            <input name="contactWhatsapp" defaultValue={values.contactWhatsapp ?? ""} />
          </Line>
          <Line label="Days before arrival to pay the rest" help="Guests see the date. Leave it empty to agree with each guest.">
            <input name="balanceDueDays" type="number" inputMode="numeric" min={0} max={365} defaultValue={values.balanceDueDays ?? ""} />
          </Line>
        </div>
        <div className="site-villas" data-one>
          <label>
            <input type="checkbox" name="indexing" defaultChecked={values.indexing} />
            <span>
              <b>Search engines may show this site</b>
            </span>
          </label>
        </div>
        <div className="set-go">
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? "Saving…" : "Save the site"}
          </button>
        </div>
        <Result state={state} />
      </WorkCard>
    </form>
  );
}

export function PaymentRulesForm({ values }: { values: { chargeMode: string; depositPercent: number; paymentWindowMinutes: number; usdToIdr: string | null } }) {
  const { state, pending, onSubmit } = useForm(savePaymentRulesAction);
  const [mode, setMode] = React.useState(values.chargeMode);
  return (
    <form onSubmit={onSubmit} className="sheet-form site-form">
      <Line label="The guest pays">
        <select name="chargeMode" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="full">The full price</option>
          <option value="deposit">A part of the price</option>
        </select>
      </Line>
      <div hidden={mode !== "deposit"}>
        <Line label="How much, percent">
          <input name="depositPercent" type="number" min={1} max={100} defaultValue={values.depositPercent} />
        </Line>
      </div>
      <Line label="Minutes to pay" help="After that the dates are free again.">
        <input name="paymentWindowMinutes" type="number" min={30} max={1440} defaultValue={values.paymentWindowMinutes} />
      </Line>
      <Line label="Rupiah for one dollar" help="Leave it empty to use the rate of the day.">
        <input name="usdToIdr" inputMode="decimal" defaultValue={values.usdToIdr?.replace(/\.?0+$/, "") ?? ""} />
      </Line>
      <button type="submit" className="btn btn-secondary" disabled={pending}>
        {pending ? "Saving…" : "Save payment rules"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function CouponModalButton({ villas, currencies }: { villas: VillaOption[]; currencies: string[] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" data-testid="coupon-add-trigger" onClick={() => setOpen(true)}>
        New coupon
      </button>
      {open && <CouponModal villas={villas} currencies={currencies} close={() => setOpen(false)} />}
    </>
  );
}

function CouponModal({ villas, currencies, close }: { villas: VillaOption[]; currencies: string[]; close: () => void }) {
  const { state, pending, onSubmit } = useForm(saveCouponAction);
  const [kind, setKind] = React.useState("percent");
  return (
    <Modal open onOpenChange={(o) => !o && close()} size="md">
      <ModalHeader title="New coupon" onClose={close} />
      <form onSubmit={onSubmit}>
        <ModalBody>
          <div className="flex flex-col gap-3">
            <Field label="Code" htmlFor="c-code">
              <Input id="c-code" name="code" required maxLength={40} autoCapitalize="characters" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Discount" htmlFor="c-kind">
                <Select id="c-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="percent">Percent off</option>
                  <option value="fixed">Amount off</option>
                </Select>
              </Field>
              {kind === "percent" ? (
                <Field label="Percent" htmlFor="c-percent">
                  <Input id="c-percent" name="percent" type="number" min={1} max={99} required />
                </Field>
              ) : (
                <div className="grid grid-cols-[1fr_90px] gap-2">
                  <Field label="Amount" htmlFor="c-amount">
                    <Input id="c-amount" name="amount" inputMode="decimal" required />
                  </Field>
                  <Field label="Currency" htmlFor="c-cur">
                    <Select id="c-cur" name="currency">
                      {currencies.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
              <Field label="Can be used from" htmlFor="c-vf">
                <Input id="c-vf" name="validFrom" type="date" />
              </Field>
              <Field label="Can be used until" htmlFor="c-vu">
                <Input id="c-vu" name="validUntil" type="date" />
              </Field>
              <Field label="First night covered" htmlFor="c-sf">
                <Input id="c-sf" name="stayFrom" type="date" />
              </Field>
              <Field label="Last night covered" htmlFor="c-st">
                <Input id="c-st" name="stayTo" type="date" />
              </Field>
              <Field label="Minimum nights" htmlFor="c-min">
                <Input id="c-min" name="minNights" type="number" min={1} max={60} defaultValue={1} />
              </Field>
              <Field label="Limit of uses" help="Empty: no limit." htmlFor="c-max">
                <Input id="c-max" name="maxUses" type="number" min={1} />
              </Field>
            </div>
            <VillaChecks legend="Only these villas (none ticked: all)" villas={villas} chosen={[]} />
            <Result state={state} />
          </div>
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-ghost" onClick={close}>
            {state?.ok ? "Close" : "Cancel"}
          </button>
          <button type="submit" className="btn btn-primary" disabled={pending || Boolean(state?.ok)}>
            {pending ? "Saving…" : "Create coupon"}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

export function OfferModalButton({ villas, today }: { villas: VillaOption[]; today: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" data-testid="offer-add-trigger" onClick={() => setOpen(true)}>
        New offer
      </button>
      {open && <OfferModal villas={villas} today={today} close={() => setOpen(false)} />}
    </>
  );
}

function OfferModal({ villas, today, close }: { villas: VillaOption[]; today: string; close: () => void }) {
  const { state, pending, onSubmit } = useForm(createOfferAction);
  return (
    <Modal open onOpenChange={(o) => !o && close()} size="md">
      <ModalHeader title="Personal offer" description="One villa, fixed dates and price, behind a link for one guest." onClose={close} />
      <form onSubmit={onSubmit}>
        <ModalBody>
          <div className="flex flex-col gap-3">
            <Field label="Villa" htmlFor="o-villa">
              <Select id="o-villa" name="villaId" required>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.note ? ` (${v.note})` : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Check-in" htmlFor="o-in">
                <Input id="o-in" name="checkIn" type="date" min={today} required />
              </Field>
              <Field label="Check-out" htmlFor="o-out">
                <Input id="o-out" name="checkOut" type="date" min={today} required />
              </Field>
              <Field label="Price of the whole stay" help="In the villa's currency." htmlFor="o-price">
                <Input id="o-price" name="price" inputMode="decimal" required />
              </Field>
              <Field label="Last day of the offer" help="Bali time." htmlFor="o-exp">
                <Input id="o-exp" name="expiresOn" type="date" min={today} required />
              </Field>
            </div>
            <Result state={state} />
            {state?.link && <CopyLink path={state.link} />}
          </div>
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-ghost" onClick={close}>
            {state?.ok ? "Close" : "Cancel"}
          </button>
          <button type="submit" className="btn btn-primary" disabled={pending || Boolean(state?.ok)}>
            {pending ? "Saving…" : "Create offer"}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

export function CopyLink({ path }: { path: string }) {
  const [done, setDone] = React.useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          const url = `${window.location.origin}${path}`;
          // Where the clipboard is closed to us, show the link to copy by hand.
          (navigator.clipboard?.writeText(url) ?? Promise.reject()).then(
            () => setDone("Copied"),
            () => setDone(url),
          );
        }}
      >
        Copy link
      </button>
      {done && <span className="text-xs text-ink-3 break-all">{done}</span>}
    </span>
  );
}

/** On or off for guests. */
export function CouponSwitch({ id, code, active }: { id: string; code: string; active: boolean }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const flip = () =>
    start(async () => {
      const res = await setCouponActiveAction({ id, active: !active }).catch(() => ({ ok: false, error: undefined }));
      setError(res.ok ? null : (res.error ?? "That did not work. Try again."));
      if (res.ok) router.refresh();
    });
  return (
    <span className="flip">
      <button type="button" role="switch" aria-checked={active} aria-label={`Coupon ${code}`} disabled={busy} onClick={flip}>
        <i aria-hidden />
        <span aria-hidden>{active ? "On" : "Off"}</span>
      </button>
      {error && <em role="alert">{error}</em>}
    </span>
  );
}

export const RevokeOffer = ({ id }: { id: string }) => (
  <ActButton
    action={() => revokeOfferAction({ id })}
    values={{}}
    label="Withdraw"
    look="btn-ghost"
    confirm={{ text: "The guest's link stops working. Withdraw this offer?", danger: true }}
  />
);
