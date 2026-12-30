/**
 * Stage 10.M.2 — Account-security client controls.
 *
 * Two self-serve actions for the per-user account-security page:
 *   - <ChangePasswordForm> — old/new/confirm form, calls
 *     `changePasswordAction` (Supabase Auth update + audit event).
 *   - <SignOutOtherSessionsButton> — confirm dialog → calls
 *     `signOutOtherSessionsAction` (Supabase signOut scope:'others').
 *
 * Both use the 10.D primitives for confirms + leave the user on the
 * page after success (router.refresh) so the audit log row appears.
 */
"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field } from "@/components/admin/form-shell";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/primitives";
import {
  changePasswordAction,
  signOutOtherSessionsAction,
} from "@/features/auth/account-security-actions";

export function ChangePasswordForm() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPassword !== confirmPassword) {
      setError("The two passwords are different.");
      return;
    }
    if (newPassword.length < 12) {
      setError("Use at least 12 characters.");
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set("newPassword", newPassword);
      fd.set("confirmPassword", confirmPassword);
      const res = await changePasswordAction(null, fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setSuccess(res.message ?? "Password updated.");
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="sheet-form">
      <div className="sheet-row">
        <Field label="New password" hint="At least 12 characters. A few unrelated words with a digit work well.">
          <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={12} required />
        </Field>
        <Field label="The same once more">
          <input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={12} required />
        </Field>
      </div>
      {error && (
        <p className="sheet-problem" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="sheet-note" role="status">
          {success}
        </p>
      )}
      <div className="sheet-foot">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Change password"}
        </Button>
      </div>
    </form>
  );
}

export function SignOutOtherSessionsButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() => setConfirmOpen(true)}
      >
        {pending ? "Signing out…" : "Sign out on other devices"}
      </Button>
      {error && (
        <p className="text-xs text-danger mt-2">{error}</p>
      )}
      {success && (
        <p className="text-xs text-success mt-2">{success}</p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Sign out on other devices?"
        description="Every other phone, computer and browser where you are signed in will ask for the password again. This device stays signed in."
        confirmLabel="Sign out there"
        tone="destructive"
        warning="If you think somebody else got in, change your password right after."
        onConfirm={async () => {
          await new Promise<void>((resolve, reject) => {
            startTransition(async () => {
              setError(null);
              setSuccess(null);
              const res = await signOutOtherSessionsAction();
              if (!res.ok) {
                setError(res.error);
                reject(new Error(res.error));
                return;
              }
              setSuccess(res.message ?? "Other sessions signed out.");
              router.refresh();
              resolve();
            });
          });
        }}
      />
    </>
  );
}
