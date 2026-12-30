"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, RevokeConfirmDialog } from "@/components/ui/primitives";
import {
  disableMfaAction,
  revokeMfaFactorAction,
  startMfaEnrollmentAction,
} from "@/features/security-baseline/mfa-actions";

function PendingButton({
  label,
  busyLabel,
  small,
  variant,
}: {
  label: string;
  busyLabel: string;
  small?: boolean;
  variant?: "primary" | "secondary" | "destructive";
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      size={small ? "sm" : undefined}
      variant={variant ?? "primary"}
      disabled={pending}
    >
      {pending ? busyLabel : label}
    </Button>
  );
}

export function StartEnrolmentButton({ again = false }: { again?: boolean }) {
  const [state, action] = useActionState(startMfaEnrollmentAction, null);
  if (state?.ok && state.otpauthUrl) {
    return (
      <ol className="mfa-steps">
        <li>
          <b>Add this account in the app</b>
          {state.secret && (
            <>
              <span>Choose &ldquo;Enter a setup key&rdquo; and type:</span>
              <code>{state.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
            </>
          )}
          <a href={state.otpauthUrl}>On this phone: open the app with the key filled in</a>
        </li>
        <li>
          <b>Enter the code it shows</b>
          <a href="/setup/mfa/verify" className="btn btn-accent">
            I added it, enter the code
          </a>
        </li>
      </ol>
    );
  }
  return (
    <form action={action} className="mfa-start">
      <PendingButton label={again ? "Start again" : "Switch it on"} busyLabel="Starting…" variant={again ? "secondary" : "primary"} />
      {state && !state.ok && (
        <p className="sheet-problem" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

/**
 * Stage 10.E.7 — wrapped MFA disable + revoke actions in confirm
 * dialogs from the 10.D primitives. Both are destructive (account
 * security implications); the dialog ensures intentional action.
 */
export function DisableMfaButton({ factorId }: { factorId: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() => setConfirmOpen(true)}
      >
        {pending ? "…" : "Switch it off"}
      </Button>
      {error && (
        <span className="text-[11px] text-danger ml-2">{error}</span>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={async () => {
          await new Promise<void>((resolve, reject) => {
            startTransition(async () => {
              setError(null);
              const fd = new FormData();
              fd.set("factorId", factorId);
              const res = await disableMfaAction(null, fd);
              if (!res || !res.ok) {
                const msg = res?.error ?? "Disable failed";
                setError(msg);
                reject(new Error(msg));
                return;
              }
              resolve();
            });
          });
        }}
        title="Switch off two-step sign-in?"
        description="From the next sign-in the password alone will open your account."
        confirmLabel="Switch off"
        tone="destructive"
        warning="You can switch it on again here. Your backup codes stop working."
      />
    </>
  );
}

export function RevokeMfaFactorButton({ factorId }: { factorId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => setConfirmOpen(true)}
      >
        {pending ? "…" : "Reset the code"}
      </Button>
      {error && (
        <span className="text-[11px] text-danger ml-2">{error}</span>
      )}
      <RevokeConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={async () => {
          await new Promise<void>((resolve, reject) => {
            startTransition(async () => {
              setError(null);
              const fd = new FormData();
              fd.set("factorId", factorId);
              const res = await revokeMfaFactorAction(null, fd);
              if (!res || !res.ok) {
                const msg = res?.error ?? "That did not work. Try again.";
                setError(msg);
                reject(new Error(msg));
                return;
              }
              resolve();
              router.refresh();
            });
          });
        }}
        entityName="the second step"
        description="For a lost phone. The person signs in with the password alone and can switch the second step on again with a new phone."
      />
    </>
  );
}
