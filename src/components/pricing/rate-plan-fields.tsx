import { Field, inputCls, selectCls } from "@/components/admin/form-shell";

type Option = { id: string; label: string };

/** What a rate plan is made of. Shared by the new and the edit form. */
export function RatePlanFields({
  villas,
  projects,
  value,
}: {
  villas: Option[];
  projects: Option[];
  value?: { name: string; projectId: string | null; villaId: string | null; baseCurrency: string; baseNightlyRateMinor: number; managementFeePercent: string | null };
}) {
  return (
    <>
      <Field label="Name" required>
        <input type="text" name="name" required minLength={2} maxLength={160} defaultValue={value?.name} placeholder="For example, Standard prices" className={inputCls} />
      </Field>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field label="Project" hint="The plan works for every villa of this project">
          <select name="projectId" className={selectCls} defaultValue={value?.projectId ?? ""}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Only one villa" hint="A villa with its own plan does not use the project's one">
          <select name="villaId" className={selectCls} defaultValue={value?.villaId ?? ""}>
            <option value="">All villas of the project</option>
            {villas.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field label="Price of a night" hint="Used when no season or date price applies">
          <input type="number" name="baseNightlyRate" min={0} step="0.01" defaultValue={value ? value.baseNightlyRateMinor / 100 : undefined} placeholder="250" className={inputCls} />
        </Field>
        <Field label="Currency" hint="Three letters: USD, IDR, EUR">
          <input type="text" name="baseCurrency" defaultValue={value?.baseCurrency ?? "USD"} minLength={3} maxLength={3} className={inputCls} />
        </Field>
      </div>
    </>
  );
}

export const FEE_FIELD = { label: "Management fee, %", hint: "Leave empty if it is agreed elsewhere" };
