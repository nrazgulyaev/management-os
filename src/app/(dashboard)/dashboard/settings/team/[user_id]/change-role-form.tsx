"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Field } from "@/components/admin/form-shell";
import { Button } from "@/components/ui/button";
import { updateUserRoleAction } from "@/features/team/actions";
import { ROLE_DESCRIPTIONS } from "@/features/team/role-descriptions";
import { VALID_CABINET_ROLES, type CabinetRoleKey } from "@/features/team/role-keys";

/** The one role in Development OS. A new one replaces the old one. */
export function ChangeRoleForm({ userId, userName, currentRoleKey, canManage }: { userId: string; userName: string; currentRoleKey: string | null; canManage: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [selectedRole, setSelectedRole] = useState<CabinetRoleKey | "">((currentRoleKey as CabinetRoleKey) ?? "");
  const [reason, setReason] = useState("");
  const selectedDesc = selectedRole ? ROLE_DESCRIPTIONS[selectedRole] : null;

  if (!canManage) {
    return <p className="case-none">{currentRoleKey ? ROLE_DESCRIPTIONS[currentRoleKey as CabinetRoleKey]?.label : "No role there."}</p>;
  }

  function submit() {
    if (!selectedRole) return;
    startTransition(async () => {
      const result = await updateUserRoleAction({ userId, newRoleKey: selectedRole, scope: "company_wide", reason: reason.trim() || undefined });
      if (!result.ok) {
        setSaid({ ok: false, text: result.error });
        return;
      }
      setReason("");
      setSaid({ ok: true, text: `${userName} is now ${ROLE_DESCRIPTIONS[selectedRole].label} in Development OS.` });
      router.refresh();
    });
  }

  return (
    <form action={submit} className="sheet-form">
      <div className="sheet-row">
        <Field label="Role">
          <select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value as CabinetRoleKey)}>
            <option value="" disabled>
              No role there
            </option>
            {VALID_CABINET_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_DESCRIPTIONS[r].label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Why it changes" hint="Stays in the history. You can leave it empty.">
          <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      {selectedDesc && (
        <ul className="set-ticks">
          {selectedDesc.highlights.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}
      {said && (
        <p className={said.ok ? "sheet-note" : "sheet-problem"} role={said.ok ? "status" : "alert"}>
          {said.text}
        </p>
      )}
      <div className="sheet-foot">
        <Button type="submit" variant="secondary" disabled={pending || !selectedRole || selectedRole === currentRoleKey}>
          {pending ? "Saving…" : currentRoleKey ? "Change role" : "Give role"}
        </Button>
      </div>
    </form>
  );
}
