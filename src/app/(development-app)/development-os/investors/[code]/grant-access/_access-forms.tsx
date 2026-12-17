"use client";

/**
 * Investor portal access — client forms. The one-time set-password link is
 * returned by the server action and shown here once (with Copy), so staff can
 * forward it when email isn't configured. It is deliberately NOT put in the
 * page URL (browser history / request logs).
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  REPORTING_LANGUAGES,
  REPORTING_LANGUAGE_LABEL,
} from "@/lib/development/constants/investor-constants";

export type AccessActionState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "ok"; notes: string; link: string | null };

type Action = (prev: AccessActionState, formData: FormData) => Promise<AccessActionState>;

const IDLE: AccessActionState = { status: "idle" };

function ResultPanel({ state }: { state: AccessActionState }) {
  const router = useRouter();
  const [copied, setCopied] = React.useState(false);
  if (state.status === "idle") return null;
  if (state.status === "error") {
    return (
      <div className="rounded-md border border-danger/40 bg-danger/5 px-4 py-3 text-sm text-danger" role="alert">
        <strong>Failed:</strong> {state.message}
      </div>
    );
  }
  return (
    <div className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 space-y-2">
      <div>
        <strong>OK:</strong> {state.notes}
      </div>
      {state.link && (
        <>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={state.link}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 rounded-md border border-emerald-300 bg-white px-2 py-1 font-mono text-xs"
              aria-label="One-time sign-in link"
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                await navigator.clipboard.writeText(state.link!);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="text-xs">
            The link works once and expires in about an hour. The investor opens it, sets a
            password, then signs in to the portal with their email and that password.
          </p>
        </>
      )}
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => router.refresh()}>
        Done
      </button>
    </div>
  );
}

function FormField({
  label,
  children,
  full,
}: {
  label: string;
  children: React.ReactNode;
  full?: boolean;
}) {
  return (
    <label className={`flex flex-col gap-1.5 ${full ? "md:col-span-2" : ""}`}>
      <span className="text-[11px] uppercase tracking-wide text-ink-tertiary">{label}</span>
      {children}
    </label>
  );
}

export function GrantAccessForm({
  action,
  defaultEmail,
  defaultLanguage,
}: {
  action: Action;
  defaultEmail: string;
  defaultLanguage: string;
}) {
  const [state, formAction, pending] = React.useActionState(action, IDLE);
  const [method, setMethod] = React.useState<"magic_link" | "password">("magic_link");

  if (state.status === "ok") return <ResultPanel state={state} />;

  return (
    <div className="space-y-4">
      <ResultPanel state={state} />
      <form action={formAction} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormField label="Email">
          <input
            type="email"
            name="email"
            required
            defaultValue={defaultEmail}
            placeholder="investor@example.com"
            className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm"
          />
        </FormField>
        <FormField label="How they sign in">
          <select
            name="authMethod"
            value={method}
            onChange={(e) => setMethod(e.target.value as "magic_link" | "password")}
            className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm"
          >
            <option value="magic_link">Sign-in link — they set their own password (recommended)</option>
            <option value="password">Initial password — you choose it</option>
          </select>
        </FormField>
        {method === "password" && (
          <FormField label="Initial password">
            <input
              type="text"
              name="initialPassword"
              required
              minLength={12}
              placeholder="≥12 chars, mixed case + number"
              className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm font-mono"
            />
          </FormField>
        )}
        <FormField label="Reporting language">
          <select
            name="language"
            defaultValue={defaultLanguage}
            className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm"
          >
            {REPORTING_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {REPORTING_LANGUAGE_LABEL[l]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Welcome message (optional)" full>
          <textarea
            name="welcomeMessage"
            rows={3}
            maxLength={2000}
            placeholder="Personal note included in the welcome email…"
            className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm"
          />
        </FormField>
        <div className="md:col-span-2 flex items-center justify-between gap-3">
          <div className="text-xs text-ink-tertiary">
            {method === "magic_link"
              ? "You'll get a one-time link to forward; it's also emailed when email is set up."
              : "Rate limit: 5 grants per staff member per hour."}
          </div>
          <button type="submit" className="btn btn-accent" disabled={pending}>
            {pending ? "Granting…" : "Grant access"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function SendSignInLinkForm({ action, email }: { action: Action; email: string }) {
  const [state, formAction, pending] = React.useActionState(action, IDLE);
  return (
    <div className="space-y-3">
      <form action={formAction} className="flex items-center gap-3">
        <button type="submit" className="btn btn-secondary" disabled={pending}>
          {pending ? "Creating link…" : "Send new sign-in link"}
        </button>
        <span className="text-xs text-ink-tertiary">
          For a first login, a forgotten password or an expired link. Goes to {email}.
        </span>
      </form>
      <ResultPanel state={state} />
    </div>
  );
}
