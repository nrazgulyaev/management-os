"use client";

import { useMemo, useState, useTransition } from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { Button } from "@/components/ui/button";
import { MATRIX_CABINETS, MATRIX_ROLES, cellKey, defaultAccess } from "@/features/keystone/matrix";
import { saveRoleAccessMatrixAction } from "@/features/keystone/actions";
import type { RoleKey } from "@/features/auth/permission-matrix";
import { roleAbout, roleName } from "@/features/team/role-name";

/** Cells the page hands us: only those that differ from the usual rights. */
export type InitialOverride = { cabinet: string; roleKey: string; canAccess: boolean };

const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Guests and bookings", keys: ["bookings", "availability", "channels", "guests", "front_office", "pricing"] },
  { title: "Villas and daily work", keys: ["projects", "villas", "operations", "housekeeping", "maintenance", "inventory", "procurement", "documents"] },
  { title: "Money and owners", keys: ["finance", "owners", "owner_statement"] },
];
const placed = new Set(GROUPS.flatMap((g) => g.keys));
const SECTIONS = [
  ...GROUPS.map((g) => ({ title: g.title, items: MATRIX_CABINETS.filter((c) => g.keys.includes(c.key)) })),
  { title: "The system itself", items: MATRIX_CABINETS.filter((c) => !placed.has(c.key)) },
];

function build(overrides: InitialOverride[]): Map<string, boolean> {
  const m = new Map<string, boolean>();
  for (const c of MATRIX_CABINETS) for (const r of MATRIX_ROLES) m.set(cellKey(c.key, r), defaultAccess(c.key, r));
  for (const o of overrides) m.set(cellKey(o.cabinet, o.roleKey as RoleKey), o.canAccess);
  return m;
}

/** Choose a role on the left, see and change what it opens on the right. */
export function MatrixEditor({ initialOverrides, readOnly, viewerRoles = [] }: { initialOverrides: InitialOverride[]; readOnly: boolean; viewerRoles?: RoleKey[] }) {
  const [saved, setSaved] = useState(() => build(initialOverrides));
  const [state, setState] = useState(saved);
  const [role, setRole] = useState<RoleKey>(viewerRoles[0] ?? MATRIX_ROLES[0]!);
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  const opens = (r: RoleKey) => MATRIX_CABINETS.filter((c) => state.get(cellKey(c.key, r))).length;
  const unsaved = useMemo(() => [...state].filter(([k, v]) => saved.get(k) !== v).length, [state, saved]);
  const unusual = MATRIX_CABINETS.filter((c) => state.get(cellKey(c.key, role)) !== defaultAccess(c.key, role)).length;

  const change = (next: (m: Map<string, boolean>) => void) => {
    setSaid(null);
    setState((prev) => {
      const m = new Map(prev);
      next(m);
      return m;
    });
  };

  const save = () =>
    startTransition(async () => {
      const res = await saveRoleAccessMatrixAction({
        cells: MATRIX_CABINETS.flatMap((c) => MATRIX_ROLES.map((r) => ({ cabinet: c.key, roleKey: r, canAccess: state.get(cellKey(c.key, r)) ?? false }))),
      });
      if (res.ok) setSaved(state);
      setSaid(res.ok ? { ok: true, text: "Saved. People see the change on the next page they open." } : { ok: false, text: res.error });
    });

  return (
    <div className="role-cols">
      <WorkCard title="Roles" count={MATRIX_ROLES.length}>
        <label className="role-pick">
          <span className="sr-only">Role</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as RoleKey)}>
            {MATRIX_ROLES.map((r) => (
              <option key={r} value={r}>
                {roleName(r)}
              </option>
            ))}
          </select>
        </label>
        <ul className="role-list">
          {MATRIX_ROLES.map((r) => (
            <li key={r}>
              <button type="button" aria-pressed={r === role} onClick={() => setRole(r)}>
                <b>
                  {roleName(r)}
                  {viewerRoles.includes(r) && <em>you</em>}
                </b>
                <span>
                  {opens(r)} of {MATRIX_CABINETS.length}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </WorkCard>

      <WorkCard
        title={roleName(role)}
        note={roleAbout(role)}
        aside={
          !readOnly && unusual > 0 ? (
            <Button type="button" variant="ghost" disabled={pending} onClick={() => change((m) => MATRIX_CABINETS.forEach((c) => m.set(cellKey(c.key, role), defaultAccess(c.key, role))))}>
              Return to the usual rights
            </Button>
          ) : undefined
        }
      >
        <div className="role-sections">
          {SECTIONS.map((s) => (
            <fieldset key={s.title} disabled={readOnly || pending}>
              <legend>{s.title}</legend>
              {s.items.map((c) => {
                const k = cellKey(c.key, role);
                const on = state.get(k) ?? false;
                const usual = defaultAccess(c.key, role);
                return (
                  <label key={c.key}>
                    <input type="checkbox" checked={on} onChange={() => change((m) => m.set(k, !on))} />
                    <span>{c.label}</span>
                    {on !== usual && <small>usually {usual ? "open" : "closed"}</small>}
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
        {readOnly ? (
          <p className="case-none">Only a company administrator can change this.</p>
        ) : (
          <div className="role-save">
            <p role="status" data-bad={said && !said.ok ? true : undefined}>
              {said ? said.text : unsaved > 0 ? `${unsaved} ${unsaved === 1 ? "change" : "changes"} not saved yet` : "A tick opens the section: the person sees it in the menu and can read it."}
            </p>
            {unsaved > 0 && (
              <Button type="button" variant="ghost" disabled={pending} onClick={() => change((m) => saved.forEach((v, k) => m.set(k, v)))}>
                Undo
              </Button>
            )}
            <Button type="button" disabled={pending || unsaved === 0} onClick={save}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </WorkCard>
    </div>
  );
}
