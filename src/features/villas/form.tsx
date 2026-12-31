"use client";

import Link from "next/link";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import { AcFormFields } from "@/components/villas/villa-facts";
import type { AcCount } from "./ac-pure";
import { createVillaAction, updateVillaAction } from "./actions";
import type { ActionResult } from "@/features/projects/actions";

export interface VillaFormDefaults {
  id?: string;
  projectId?: string;
  unitCode?: string;
  slug?: string;
  name?: string | null;
  status?: string;
  bedrooms?: number;
  bathrooms?: number | null;
  builtAreaSqm?: number | null;
  landAreaSqm?: number | null;
  poolAreaSqm?: number | null;
  ac?: AcCount[];
  viewType?: string | null;
  managementModel?: string;
  currentNightlyRateUsd?: number | null;
  /** "lat, lng" string for the location input. */
  coordinates?: string;
}

const VILLA_STATUS = {
  ready: "Ready",
  available: "Free",
  occupied: "Guests inside",
  checkout_pending: "Guests leave",
  cleaning: "Being cleaned",
  inspection: "Being checked",
  maintenance_blocked: "Closed for repairs",
  owner_stay: "The owner stays",
  out_of_service: "Not in use",
  archived: "Archived",
};

export function VillaForm({
  mode,
  projects,
  defaults,
  defaultProjectId,
  cancelHref = "/dashboard/villas",
  onSuccess,
  onCancel,
  basicOnly = false,
}: {
  mode: "create" | "edit";
  /** Row quick-edit: omit bathrooms / areas / view type. The update action
   *  keeps any column whose input is not submitted, so the quick edit can
   *  never wipe values it does not show. */
  basicOnly?: boolean;
  projects: { id: string; name: string }[];
  defaults?: VillaFormDefaults;
  defaultProjectId?: string;
  cancelHref?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}) {
  const action = mode === "edit" ? updateVillaAction : createVillaAction;
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(
    action,
    { onSuccess },
  );
  const errs = state && !state.ok ? state.fieldErrors ?? {} : {};
  const v = defaults ?? {};

  return (
    <form action={submitAction}>
      {mode === "edit" && v.id && <input type="hidden" name="id" value={v.id} />}
      <FormShell
        title={mode === "edit" ? "Edit villa" : "Villa details"}
        footer={
          <>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                Cancel
              </Button>
            ) : (
              <Button asChild variant="ghost">
                <Link href={cancelHref}>Cancel</Link>
              </Button>
            )}
            <SubmitButton>{mode === "edit" ? "Save changes" : "Create villa"}</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <div className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">
            {state.error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Project" required error={errs.projectId?.[0]}>
            <select
              name="projectId"
              required
              defaultValue={v.projectId ?? defaultProjectId ?? ""}
              className={selectCls}
            >
              <option value="" disabled>
                Pick a project
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Number of the villa" required error={errs.unitCode?.[0]}>
            <input
              name="unitCode"
              required
              defaultValue={v.unitCode}
              className={inputCls}
              placeholder="ES-S5"
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Name in links" required error={errs.slug?.[0]}>
            <input
              name="slug"
              required
              defaultValue={v.slug}
              className={inputCls}
              placeholder="enso-s5"
            />
          </Field>
          <Field label="Name" error={errs.name?.[0]}>
            <input
              name="name"
              defaultValue={v.name ?? ""}
              className={inputCls}
              placeholder="Enso S5"
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Field label="Status" required error={errs.status?.[0]} hint="An archived villa is hidden from the lists">
            <select name="status" defaultValue={v.status ?? "ready"} className={selectCls}>
              {Object.entries(VILLA_STATUS).map(([s, label]) => (
                <option key={s} value={s}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bedrooms" required>
            <input
              name="bedrooms"
              type="number"
              min={0}
              defaultValue={v.bedrooms ?? 3}
              className={inputCls}
            />
          </Field>
          {!basicOnly && (
          <Field label="Bathrooms">
            <input
              name="bathrooms"
              type="number"
              min={0}
              step="0.5"
              defaultValue={v.bathrooms ?? undefined}
              className={inputCls}
            />
          </Field>
          )}
        </div>

        {!basicOnly && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Field label="Villa area, m²" hint="Used to split the service charge">
            <input
              name="builtAreaSqm"
              type="number"
              min={0}
              step="0.1"
              defaultValue={v.builtAreaSqm ?? undefined}
              className={inputCls}
            />
          </Field>
          <Field label="Land area, m²">
            <input
              name="landAreaSqm"
              type="number"
              min={0}
              step="0.1"
              defaultValue={v.landAreaSqm ?? undefined}
              className={inputCls}
            />
          </Field>
          <Field label="Pool area, m²">
            <input
              name="poolAreaSqm"
              type="number"
              min={0}
              step="0.1"
              defaultValue={v.poolAreaSqm ?? undefined}
              className={inputCls}
            />
          </Field>
        </div>
        )}

        {!basicOnly && <AcFormFields initial={v.ac ?? []} />}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {!basicOnly && (
          <Field label="View">
            <input
              name="viewType"
              defaultValue={v.viewType ?? ""}
              className={inputCls}
              placeholder="Ocean, rice field, jungle, garden"
            />
          </Field>
          )}
          <Field
            label="How the income is shared"
            required
            hint="Shared pool: all villas of the project divide the income. Mixed: own income, shared costs."
          >
            <select
              name="managementModel"
              defaultValue={v.managementModel ?? "individual"}
              className={selectCls}
            >
              <option value="individual">The villa keeps its own income</option>
              <option value="pooled">Shared pool</option>
              <option value="hybrid">Mixed</option>
            </select>
          </Field>
          <div className="flex flex-col gap-2">
            <Field
              label="Starting price per night, USD (optional)"
              hint={
                v.id
                  ? "Leave it empty if you do not know it yet. It is only the first number for the price rules. What a night costs by date and by platform is set here:"
                  : "Leave it empty if you do not know it yet. When the villa is saved, set what a night costs by date and by platform in Prices and in the calendar."
              }
            >
              <input
                name="currentNightlyRateUsd"
                type="number"
                min={0}
                step="0.01"
                defaultValue={v.currentNightlyRateUsd ?? undefined}
                className={inputCls}
              />
            </Field>
            {v.id && (
              // New tab: what is typed in this form stays.
              <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <a href={`/dashboard/pricing?villa=${v.id}`} target="_blank" rel="noopener" className="font-medium text-accent hover:underline">
                  Rules and platforms
                </a>
                <a href="/dashboard/bookings/calendar" target="_blank" rel="noopener" className="font-medium text-accent hover:underline">
                  Calendar of prices
                </a>
              </p>
            )}
          </div>
        </div>

        {!basicOnly && (
          <Field
            label="Place on the map"
            hint="In Google Maps, right-click the villa and click the coordinates to copy them, then paste here. A Google Maps link also works. Leave empty to clear."
            error={errs.coordinates?.[0]}
          >
            <input
              name="coordinates"
              defaultValue={v.coordinates ?? ""}
              className={inputCls}
              placeholder="-8.650000, 115.130000"
              autoComplete="off"
            />
          </Field>
        )}
      </FormShell>
    </form>
  );
}
