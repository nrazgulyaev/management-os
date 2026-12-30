"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { askConfirm } from "@/components/ui/ask";
import { assignInternalRoleAction, revokeInternalRoleAction } from "@/features/team/actions";
import { roleAbout, roleName } from "@/features/team/role-name";

/** Roles that open the sections of Management OS: add one, take one away. */
export function InternalRolesForm({
  userId,
  userName,
  currentRoleKeys,
  assignableRoles,
  canManage,
}: {
  userId: string;
  userName: string;
  currentRoleKeys: string[];
  assignableRoles: Array<{ key: string; label: string }>;
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [selected, setSelected] = useState("");
  const free = assignableRoles.filter((r) => !currentRoleKeys.includes(r.key));

  function run(work: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    startTransition(async () => {
      const r = await work();
      setSaid(r.ok ? { ok: true, text: done } : { ok: false, text: r.error });
      if (r.ok) {
        setSelected("");
        router.refresh();
      }
    });
  }

  async function revoke(roleKey: string) {
    if (!(await askConfirm(`Take away the role ${roleName(roleKey)}? ${userName} will stop seeing its sections at once.`, "Take away", { danger: true }))) return;
    run(() => revokeInternalRoleAction({ userId, roleKey }), `${roleName(roleKey)} is taken away.`);
  }

  return (
    <div className="sheet-form">
      {currentRoleKeys.length === 0 ? (
        <p className="case-none">No role yet, so almost nothing is open.</p>
      ) : (
        <ul className="stays entries">
          {currentRoleKeys.map((k) => (
            <li key={k}>
              <div className="when">
                <b>{roleName(k)}</b>
                {roleAbout(k) && <small>{roleAbout(k)}</small>}
              </div>
              {canManage && (
                <div className="quiet-acts">
                  <Button type="button" variant="ghost" disabled={pending} onClick={() => revoke(k)}>
                    Take away
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        free.length > 0 && (
          <div className="set-line">
            <label>
              <span className="text-label">{currentRoleKeys.length > 0 ? "One more role" : "Role"}</span>
              <select value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">Choose a role</option>
                {free.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <Button type="button" disabled={pending || !selected} onClick={() => run(() => assignInternalRoleAction({ userId, roleKey: selected }), `${userName} is now ${roleName(selected)}.`)}>
              {pending ? "Saving…" : "Give role"}
            </Button>
            {selected && roleAbout(selected) && <p>{roleAbout(selected)}</p>}
          </div>
        )
      ) : (
        <p className="case-none">Only an administrator or a director can change roles.</p>
      )}
      {said && (
        <p className={said.ok ? "sheet-note" : "sheet-problem"} role={said.ok ? "status" : "alert"}>
          {said.text}
        </p>
      )}
    </div>
  );
}
