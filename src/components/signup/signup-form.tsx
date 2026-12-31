"use client";

import * as React from "react";
import Link from "next/link";
import { SIGN_IN, type OsProduct } from "@/components/os-site/site-nav";
import { signupAction, type SignupResult } from "@/features/signup/actions";

/**
 * Trial sign-up form on os.arconique.com. One page, no wizard. The server
 * action validates everything again. Anti-bot: hidden `company` honeypot.
 *
 * With JS the action is called from onSubmit: React clears a form after its
 * `action` runs, so a wrong password used to wipe everything already typed.
 */
const PRODUCTS: { value: OsProduct; label: string; hint: string }[] = [
  { value: "mgmt", label: "Management OS", hint: "I manage villas" },
  { value: "dev", label: "Development OS", hint: "I develop projects" },
  { value: "both", label: "Both", hint: "I build and manage" },
];

const OPENS: Record<OsProduct, string> = {
  mgmt: `Your workspace opens at ${SIGN_IN[0].host}.`,
  dev: `Your workspace opens at ${SIGN_IN[1].host}.`,
  both: `You start in Management OS. Development OS is at ${SIGN_IN[1].host}, with the same email and password.`,
};

export function SignupForm({ defaultProduct }: { defaultProduct?: OsProduct }) {
  const [state, action, pending] = React.useActionState(signupAction, null as SignupResult | null);
  const [product, setProduct] = React.useState<OsProduct | undefined>(defaultProduct);
  const [values, setValues] = React.useState({ organizationName: "", email: "", password: "", confirmPassword: "" });
  const [terms, setTerms] = React.useState(false);
  const errors = state && !state.ok ? state.fieldErrors ?? {} : {};

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => action(data));
  }

  const field = (name: keyof typeof values) => ({
    name,
    required: true,
    className: "osx-input",
    value: values[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const { value } = e.currentTarget;
      setValues((v) => ({ ...v, [name]: value }));
    },
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
  });
  const problem = (name: string) =>
    errors[name] ? <p id={`${name}-error`} className="osx-field-error">{errors[name]}</p> : null;

  return (
    <form action={action} onSubmit={submit} className="osx-card p-6 md:p-9 flex flex-col gap-6">
      <fieldset className="osx-choices sm:grid-cols-3">
        <legend>What do you want to try?</legend>
        {PRODUCTS.map((p) => (
          <label key={p.value} className="osx-choice">
            <input
              type="radio"
              name="product"
              value={p.value}
              required
              checked={product === p.value}
              onChange={() => setProduct(p.value)}
            />
            {p.label}
            <small>{p.hint}</small>
          </label>
        ))}
        {product ? <p className="osx-small m-0 sm:col-span-3" aria-live="polite">{OPENS[product]}</p> : null}
        {problem("product")}
      </fieldset>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <label className="osx-field">
          Company name
          <input type="text" minLength={2} autoComplete="organization" {...field("organizationName")} />
          {problem("organizationName")}
        </label>
        <label className="osx-field">
          Work email
          <input type="email" autoComplete="email" {...field("email")} />
          {problem("email")}
        </label>
        <label className="osx-field">
          Password, 12 characters or more
          <input type="password" minLength={12} autoComplete="new-password" {...field("password")} />
          {problem("password")}
        </label>
        <label className="osx-field">
          Repeat the password
          <input type="password" minLength={12} autoComplete="new-password" {...field("confirmPassword")} />
          {problem("confirmPassword")}
        </label>
      </div>

      <label className="flex items-start gap-3 text-[14px] leading-relaxed" style={{ color: "var(--os-ink-2)" }}>
        <input
          type="checkbox"
          name="terms"
          required
          checked={terms}
          onChange={(e) => setTerms(e.currentTarget.checked)}
          className="mt-[3px] h-[18px] w-[18px] shrink-0"
          style={{ accentColor: "var(--os-ink)" }}
        />
        <span>
          I agree to the <Link href="/legal/terms" className="osx-link">Terms</Link> and the{" "}
          <Link href="/legal/privacy" className="osx-link">Privacy Policy</Link>.
        </span>
      </label>
      {problem("terms")}

      {/* Honeypot: hidden from people, bots fill every input. */}
      <input
        type="text"
        name="company"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="absolute -left-[10000px] w-0 h-0 overflow-hidden"
      />

      {state && !state.ok && state.error ? (
        <p role="alert" className="osx-field-error" style={{ fontSize: 14 }}>
          {state.error}
          {errors.email ? <> <Link href="/login" className="osx-link">Log in</Link></> : null}
        </p>
      ) : null}

      <button type="submit" disabled={pending} aria-busy={pending} className="osx-btn osx-btn-dark self-start">
        {pending ? "Opening your workspace…" : "Start free trial"}
      </button>
    </form>
  );
}
