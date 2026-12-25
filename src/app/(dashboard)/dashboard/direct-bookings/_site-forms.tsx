"use client";

import * as React from "react";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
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

export function SiteSettingsForm({ values, villas }: { values: SiteValues; villas: VillaOption[] }) {
  const { state, pending, onSubmit } = useForm(saveSiteAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title" help="Guests see it at the top of every page." htmlFor="site-title">
          <Input id="site-title" name="title" defaultValue={values.title} maxLength={80} required />
        </Field>
        <Field label="Address" help="The page is /book/your-address." htmlFor="site-slug">
          <Input id="site-slug" name="slug" defaultValue={values.slug} maxLength={40} required autoCapitalize="none" spellCheck={false} />
        </Field>
      </div>
      {(["en", "ru", "id"] as const).map((l) => (
        <Field key={l} label={`Intro text, ${{ en: "English", ru: "Russian", id: "Indonesian" }[l]}`} htmlFor={`intro-${l}`}>
          <Textarea id={`intro-${l}`} name={`intro_${l}`} rows={2} maxLength={1000} defaultValue={values.intro[l] ?? ""} />
        </Field>
      ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First language" htmlFor="site-lang" help="Villa descriptions are shown as you typed them.">
          <Select id="site-lang" name="defaultLanguage" defaultValue={values.defaultLanguage}>
            <option value="en">English</option>
            <option value="ru">Russian</option>
            <option value="id">Indonesian</option>
          </Select>
        </Field>
        <Field label="Contact email" htmlFor="site-email">
          <Input id="site-email" name="contactEmail" type="email" defaultValue={values.contactEmail ?? ""} />
        </Field>
        <Field label="Contact phone" htmlFor="site-phone">
          <Input id="site-phone" name="contactPhone" defaultValue={values.contactPhone ?? ""} />
        </Field>
        <Field label="WhatsApp" htmlFor="site-wa">
          <Input id="site-wa" name="contactWhatsapp" defaultValue={values.contactWhatsapp ?? ""} />
        </Field>
        <Field label="Rest of the price is due, days before check-in" htmlFor="site-balance" help="Guests see the date. Leave empty if you agree it with each guest.">
          <Input id="site-balance" name="balanceDueDays" type="number" inputMode="numeric" min={0} max={365} defaultValue={values.balanceDueDays ?? ""} />
        </Field>
      </div>
      <VillaChecks legend="Villas on the site" villas={villas} chosen={values.villaIds} />
      <Checkbox name="indexing" defaultChecked={values.indexing} label="Let search engines show this site" />
      <Result state={state} />
      <div>
        <button type="submit" className="btn btn-accent btn-sm" disabled={pending}>
          {pending ? "Saving…" : "Save site"}
        </button>
      </div>
    </form>
  );
}

export function PaymentRulesForm({ values }: { values: { chargeMode: string; depositPercent: number; paymentWindowMinutes: number; usdToIdr: string | null } }) {
  const { state, pending, onSubmit } = useForm(savePaymentRulesAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="The guest pays" htmlFor="pay-mode">
          <Select id="pay-mode" name="chargeMode" defaultValue={values.chargeMode}>
            <option value="full">The full price</option>
            <option value="deposit">A deposit</option>
          </Select>
        </Field>
        <Field label="Deposit, percent" help="Used only with a deposit." htmlFor="pay-percent">
          <Input id="pay-percent" name="depositPercent" type="number" min={1} max={100} defaultValue={values.depositPercent} />
        </Field>
        <Field label="Minutes to pay" htmlFor="pay-minutes">
          <Input id="pay-minutes" name="paymentWindowMinutes" type="number" min={30} max={1440} defaultValue={values.paymentWindowMinutes} />
        </Field>
        <Field label="Rupiah for one dollar" help="Empty: the daily rate." htmlFor="pay-rate">
          <Input id="pay-rate" name="usdToIdr" inputMode="decimal" defaultValue={values.usdToIdr?.replace(/\.?0+$/, "") ?? ""} />
        </Field>
      </div>
      <Result state={state} />
      <div>
        <button type="submit" className="btn btn-secondary btn-sm" disabled={pending}>
          {pending ? "Saving…" : "Save payment rules"}
        </button>
      </div>
    </form>
  );
}

export function CouponModalButton({ villas, currencies }: { villas: VillaOption[]; currencies: string[] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className="btn btn-accent btn-sm" data-testid="coupon-add-trigger" onClick={() => setOpen(true)}>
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={close}>
            {state?.ok ? "Close" : "Cancel"}
          </button>
          <button type="submit" className="btn btn-accent btn-sm" disabled={pending || Boolean(state?.ok)}>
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
      <button type="button" className="btn btn-accent btn-sm" data-testid="offer-add-trigger" onClick={() => setOpen(true)}>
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={close}>
            {state?.ok ? "Close" : "Cancel"}
          </button>
          <button type="submit" className="btn btn-accent btn-sm" disabled={pending || Boolean(state?.ok)}>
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
        className="btn btn-secondary btn-sm"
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

function RowButton({ label, run }: { label: string; run: () => Promise<{ ok: boolean; error?: string }> }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const res = await run().catch(() => ({ ok: false, error: "That did not work. Try again." }));
            if (res.ok) router.refresh();
            else setError(res.error ?? "That did not work. Try again.");
          })
        }
      >
        {label}
      </button>
      {error && (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </>
  );
}

export const CouponSwitch = ({ id, active }: { id: string; active: boolean }) => <RowButton label={active ? "Switch off" : "Switch on"} run={() => setCouponActiveAction({ id, active: !active })} />;
export const RevokeOffer = ({ id }: { id: string }) => <RowButton label="Withdraw" run={() => revokeOfferAction({ id })} />;
