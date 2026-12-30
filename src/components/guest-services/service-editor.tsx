"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, FormShell, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import type { GuestService } from "@/lib/db/schema/guest-services";
import { upsertServiceAction } from "@/features/guest-services/actions";
import { keyOf } from "@/features/guest-services/key-of";
import { PRICE_WAYS, SERVICE_KINDS } from "@/features/guest-services/service-words";

export interface CategoryOption {
  id: string;
  name: string;
}
export interface ProjectOption {
  id: string;
  name: string;
}
export interface VillaOption {
  id: string;
  unitCode: string | null;
  projectName: string | null;
}
/** A service that is already on the menu. The same name for one villa takes over its code and replaces it there. */
export interface NamedService {
  name: string;
  serviceKey: string;
}

const CURRENCIES = ["IDR", "USD", "EUR", "AUD", "SGD"];

export function ServiceEditorForm({
  service,
  categories,
  projects,
  villas,
  known = [],
  onSuccess,
  onCancel,
}: {
  service?: GuestService;
  categories: CategoryOption[];
  projects: ProjectOption[];
  villas: VillaOption[];
  known?: NamedService[];
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const [state, dispatch, pending] = React.useActionState(upsertServiceAction, null);
  const router = useRouter();
  const problem = React.useRef<HTMLParagraphElement>(null);
  const [name, setName] = React.useState(service?.name ?? "");
  const [way, setWay] = React.useState(service?.pricingModel ?? "fixed");
  const [currency, setCurrency] = React.useState(service?.currency ?? "IDR");
  React.useEffect(() => {
    if (state?.ok) {
      if (onSuccess) onSuccess();
      else if (!service) router.push("/dashboard/guest-services/catalog");
    } else if (state) problem.current?.scrollIntoView({ block: "center" });
  }, [state, onSuccess, service, router]);
  const same = known.find((k) => k.name.trim().toLowerCase() === name.trim().toLowerCase());
  const priced = way !== "free" && way !== "quote_required";

  return (
    <form action={dispatch} className="svc-form">
      {service && <input type="hidden" name="id" value={service.id} />}
      <input type="hidden" name="serviceKey" value={service?.serviceKey ?? same?.serviceKey ?? keyOf(name, 80)} />
      <FormShell
        footer={
          <>
            {state?.ok && !onSuccess && (
              <p className="said" role="status">
                Saved
              </p>
            )}
            {onCancel && (
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : service ? "Save changes" : "Add to the menu"}
            </button>
          </>
        }
      >
        {state && !state.ok && (
          <p ref={problem} role="alert" className="sheet-note sheet-problem">
            {state.error}
          </p>
        )}

        <Field label="Name" required>
          <input name="name" required minLength={2} maxLength={160} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="Airport pickup" />
        </Field>
        <Field label="One line for the guest">
          <input name="shortDescription" maxLength={280} defaultValue={service?.shortDescription ?? ""} className={inputCls} placeholder="A driver with your name on a sign" />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Kind of service" required>
            <select name="serviceType" required defaultValue={service?.serviceType ?? "transfer"} className={selectCls}>
              {Object.entries(SERVICE_KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Group in the menu">
            <select name="categoryId" defaultValue={service?.categoryId ?? ""} className={selectCls}>
              <option value="">No group</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <fieldset className="svc-part">
          <legend>Price</legend>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="How it is counted">
              <select name="pricingModel" value={way} onChange={(e) => setWay(e.target.value)} className={selectCls}>
                {Object.entries(PRICE_WAYS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Currency">
              <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
                {[...new Set([currency, ...CURRENCIES])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            {priced ? (
              <MoneyInput label="Price for the guest" name="basePriceMinor" required currency={currency} defaultValue={service?.basePriceMinor} />
            ) : (
              <input type="hidden" name="basePriceMinor" value={service?.basePriceMinor.toString() ?? "0"} />
            )}
            <MoneyInput label="What it costs us" name="internalCostMinor" currency={currency} defaultValue={service?.internalCostMinor} hint="Guests never see it" />
          </div>
        </fieldset>

        <fieldset className="svc-part">
          <legend>Where guests can order it</legend>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Project">
              <select name="projectId" defaultValue={service?.projectId ?? ""} className={selectCls}>
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Villa" hint="The same name for one villa replaces the general service there">
              <select name="villaId" defaultValue={service?.villaId ?? ""} className={selectCls}>
                <option value="">All villas</option>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {[v.unitCode, v.projectName].filter(Boolean).join(", ")}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>

        <fieldset className="svc-part">
          <legend>What the guest must tell us</legend>
          <div className="svc-ticks">
            <Toggle name="requiresDate" defaultChecked={service?.requiresDate ?? true} label="The day" />
            <Toggle name="requiresTime" defaultChecked={service?.requiresTime ?? false} label="The time" />
            <Toggle name="requiresGuestCount" defaultChecked={service?.requiresGuestCount ?? false} label="How many people" />
            <Toggle name="allowMultipleDays" defaultChecked={service?.allowMultipleDays ?? false} label="Several days at once" />
            <Toggle name="requiresAdminConfirmation" defaultChecked={service?.requiresAdminConfirmation ?? true} label="We confirm each order" />
            <Toggle name="guestVisible" defaultChecked={service?.guestVisible ?? true} label="Guests see it" />
          </div>
        </fieldset>

        <details className="svc-more">
          <summary>Description, limits and photo</summary>
          <Field label="Full description">
            <textarea name="descriptionMd" rows={4} defaultValue={service?.descriptionMd ?? ""} className={textareaCls} />
          </Field>
          <Field label="If the guest cancels">
            <textarea name="cancellationPolicyMd" rows={2} defaultValue={service?.cancellationPolicyMd ?? ""} className={textareaCls} placeholder="Free until 24 hours before" />
          </Field>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Order ahead, hours">
              <input name="leadTimeHours" type="number" min={0} max={720} defaultValue={service?.leadTimeHours ?? ""} className={inputCls} />
            </Field>
            <Field label="Place in the group" hint="1 comes first">
              <input name="sortOrder" type="number" min={0} max={9999} defaultValue={service?.sortOrder ?? 0} className={inputCls} />
            </Field>
            <Field label="Smallest order">
              <input name="minQuantity" type="number" min={1} max={999} defaultValue={service?.minQuantity ?? 1} className={inputCls} />
            </Field>
            <Field label="Largest order">
              <input name="maxQuantity" type="number" min={1} max={999} defaultValue={service?.maxQuantity ?? ""} className={inputCls} placeholder="No limit" />
            </Field>
            <Field label="Link to a photo">
              <input name="imageUrl" type="url" defaultValue={service?.imageUrl ?? ""} className={inputCls} />
            </Field>
            <Field label="State">
              <select name="status" defaultValue={service?.status ?? "active"} className={selectCls}>
                <option value="active">On the menu</option>
                <option value="paused">Paused</option>
                <option value="archived">Removed</option>
              </select>
            </Field>
          </div>
        </details>
      </FormShell>
    </form>
  );
}

function Toggle({ name, defaultChecked, label }: { name: string; defaultChecked: boolean; label: string }) {
  return (
    <label className="svc-tick">
      {/* PROD-4 — an unticked checkbox posts nothing; send "false" first so
          switching a default-on option off is saved (the tick's "true" wins). */}
      <input type="hidden" name={name} value="false" />
      <input type="checkbox" name={name} defaultChecked={defaultChecked} value="true" />
      {label}
    </label>
  );
}
