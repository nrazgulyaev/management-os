"use client";

/**
 * Stage 2 — "Add employee" form, shared by Management OS
 * (/dashboard/settings/team) and Development OS
 * (/development-os/settings/users-and-roles). Each product passes its own
 * slug and sees only its own roles.
 */

import { useState, useTransition } from "react";
import { addStaffMemberAction, type AddStaffResult } from "@/features/team/add-staff-actions";
import { staffRolesFor } from "@/features/team/product-staff-roles";

const inputCls =
  "mt-1 w-full rounded border border-line-soft bg-canvas px-3 py-2 text-sm";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function AddStaffForm({
  product,
  canGrantAdmin,
}: {
  product: "mgmt" | "dev";
  canGrantAdmin: boolean;
}) {
  const roles = staffRolesFor(product).filter((r) => canGrantAdmin || !r.adminOnly);
  const defaultRole = roles.find((r) => !r.adminOnly)?.key ?? roles[0]?.key ?? "";
  const [mode, setMode] = useState<"password" | "invite">("password");
  const [roleKey, setRoleKey] = useState(defaultRole);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<AddStaffResult | null>(null);
  const selected = roles.find((r) => r.key === roleKey);

  function submit(formData: FormData) {
    setResult(null);
    const email = String(formData.get("email") ?? "").trim();
    const fullName = String(formData.get("fullName") ?? "").trim();
    startTransition(async () => {
      const res = await addStaffMemberAction({
        product,
        mode,
        email,
        fullName,
        roleOption: roleKey,
      });
      setResult(res);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <form action={submit} className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-3xl">
        <label className="block text-sm">
          <span className="text-ink-secondary">Full name</span>
          <input name="fullName" required maxLength={200} className={inputCls} placeholder="Made Wirawan" />
        </label>
        <label className="block text-sm">
          <span className="text-ink-secondary">Email (their login)</span>
          <input name="email" type="email" required className={inputCls} placeholder="made@company.com" />
        </label>
        <label className="block text-sm">
          <span className="text-ink-secondary">Role</span>
          <select
            name="roleOption"
            value={roleKey}
            onChange={(e) => setRoleKey(e.target.value)}
            className={inputCls}
          >
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <p className="md:col-span-3 text-[12px] text-ink-3 -mt-1">{selected.description}</p>
        )}
        <fieldset className="md:col-span-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === "password"}
              onChange={() => setMode("password")}
            />
            Create login now (temporary password)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === "invite"}
              onChange={() => setMode("invite")}
            />
            Send an invitation link
          </label>
        </fieldset>
        <div className="md:col-span-3 flex items-center gap-3">
          <button type="submit" disabled={pending} className="btn btn-accent btn-sm">
            {pending ? "Adding…" : "Add employee"}
          </button>
          {result && !result.ok && (
            <p className="text-xs text-danger" role="alert">
              {result.error}
            </p>
          )}
        </div>
      </form>

      {result?.ok && result.mode === "password" && (
        <div className="rounded border border-line-soft bg-muted/20 px-3 py-3 text-sm max-w-3xl" role="status">
          <p className="text-success mb-2">
            Login created for {result.email}. Give them these details — the password is shown only
            once. They will choose their own password at first sign-in.
          </p>
          <div className="grid grid-cols-[110px_1fr_auto] gap-x-3 gap-y-1.5 items-center">
            <span className="text-ink-3 text-[12px]">Sign-in page</span>
            <code className="mono text-[12px] break-all">{result.loginUrl}</code>
            <CopyButton text={result.loginUrl} />
            <span className="text-ink-3 text-[12px]">Email</span>
            <code className="mono text-[12px] break-all">{result.email}</code>
            <CopyButton text={result.email} />
            <span className="text-ink-3 text-[12px]">Temporary password</span>
            <code className="mono text-[12px]">{result.temporaryPassword}</code>
            <CopyButton text={result.temporaryPassword} />
          </div>
        </div>
      )}

      {result?.ok && result.mode === "existing" && (
        <div className="rounded border border-line-soft bg-muted/20 px-3 py-3 text-sm max-w-3xl" role="status">
          <p className="text-success">
            {result.email} already has an Arconique login, so they were added to your company with
            that login. They sign in with their usual password at {result.loginUrl} and choose your
            company in the Company menu at the top.
          </p>
        </div>
      )}

      {result?.ok && result.mode === "invite" && (
        <div className="rounded border border-line-soft bg-muted/20 px-3 py-3 text-sm max-w-3xl" role="status">
          <p className="text-success mb-2">
            {result.emailDelivered
              ? `Invitation emailed to ${result.email}. The link is valid for 7 days.`
              : `Invitation created for ${result.email}. Email is not set up yet — send them this link (valid 7 days):`}
          </p>
          {!result.emailDelivered && (
            <div className="flex items-center gap-3">
              <code className="mono text-[11px] break-all">{result.acceptUrl}</code>
              <CopyButton text={result.acceptUrl} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
