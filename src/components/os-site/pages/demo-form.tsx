"use client";

/**
 * os.arconique.com — "Book a demo" and "Contact" form.
 * Posts JSON to POST /api/os/demo-request; falls back to a classic form post
 * (the route redirects back with ?sent=1) when JavaScript is unavailable.
 */
import * as React from "react";
import Link from "next/link";
import { DEMO_SLOTS } from "@/lib/os-site/demo-times";
import { OS_ROUTES } from "../site-nav";

type Kind = "demo" | "contact";

const PRODUCTS = [
  { value: "management", label: "Management OS (villa management)" },
  { value: "development", label: "Development OS (villa development)" },
  { value: "bundle", label: "Both — the bundle" },
  { value: "not_sure", label: "Not sure yet" },
];

const SIZES = ["1–5 villas", "6–20 villas", "21–100 villas", "100+ villas", "1 project", "2–5 projects", "6+ projects"];

export function DemoForm({
  kind = "demo",
  sent = false,
  product = "",
  days = [],
}: {
  kind?: Kind;
  sent?: boolean;
  /** System chosen on the page the visitor came from. */
  product?: string;
  /** Days on offer, worked out on the server so both renders agree. */
  days?: { value: string; label: string }[];
}) {
  const [status, setStatus] = React.useState<"idle" | "pending" | "done">(sent ? "done" : "idle");
  const [error, setError] = React.useState<string | null>(null);
  const [asked, setAsked] = React.useState<string | null>(null);
  const isDemo = kind === "demo";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const body: Record<string, string> = {};
    fd.forEach((v, k) => {
      if (typeof v === "string" && v.trim() !== "") body[k] = v;
    });
    body.kind = kind;
    body.sourcePath = window.location.pathname;
    setStatus("pending");
    setError(null);
    try {
      const res = await fetch("/api/os/demo-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setStatus("idle");
        return;
      }
      const day = days.find((d) => d.value === body.demoDay)?.label;
      setAsked(day ? [day, body.demoSlot && `${body.demoSlot} Bali time`].filter(Boolean).join(", ") : null);
      setStatus("done");
      form.reset();
    } catch {
      setError("Network error. Please check your connection and try again.");
      setStatus("idle");
    }
  }

  if (status === "done") {
    return (
      <div className="osx-card p-8 md:p-10" role="status">
        <span className="osx-chip osx-live">Received</span>
        <h2 className="osx-h3 mt-4" style={{ fontSize: 28 }}>
          Thanks — we&apos;ll reply within one business day.
        </h2>
        <p className="osx-body mt-3 mb-0">
          {isDemo
            ? `${asked ? `You asked for ${asked}. ` : ""}The time is set once we confirm it by email. You can look around yourself in the meantime.`
            : "Your message is with the team. We will answer by email."}
        </p>
        {isDemo ? <Link href={OS_ROUTES.trial} className="osx-btn osx-btn-dark mt-6">Start free trial</Link> : null}
      </div>
    );
  }

  return (
    <form
      method="post"
      action="/api/os/demo-request"
      onSubmit={onSubmit}
      className="osx-card p-6 md:p-9 flex flex-col gap-5"
      noValidate={false}
    >
      <input type="hidden" name="kind" value={kind} />
      {/* Honeypot: real users never see or fill this. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}>
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      {isDemo && days.length > 0 ? (
        <>
          <fieldset className="osx-choices grid-cols-2 sm:grid-cols-3">
            <legend>Which day suits you?</legend>
            {days.map((d) => (
              <label key={d.value} className="osx-choice">
                <input type="radio" name="demoDay" value={d.value} required />
                {d.label}
              </label>
            ))}
          </fieldset>
          <fieldset className="osx-choices grid-cols-2 sm:grid-cols-4">
            <legend>What time? Bali time, GMT+8</legend>
            {DEMO_SLOTS.map((s) => (
              <label key={s} className="osx-choice whitespace-nowrap">
                <input type="radio" name="demoSlot" value={s} required />
                {s}
              </label>
            ))}
          </fieldset>
        </>
      ) : null}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <label className="osx-field">
          Full name
          <input className="osx-input" name="fullName" required minLength={2} maxLength={120} autoComplete="name" />
        </label>
        <label className="osx-field">
          Work email
          <input className="osx-input" type="email" name="email" required maxLength={200} autoComplete="email" />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <label className="osx-field">
          Company
          <input className="osx-input" name="company" maxLength={160} autoComplete="organization" />
        </label>
        {isDemo ? (
          <label className="osx-field">
            Phone or WhatsApp (optional)
            <input className="osx-input" type="tel" name="phone" maxLength={40} autoComplete="tel" />
          </label>
        ) : null}
      </div>

      {isDemo ? (
        <>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <label className="osx-field">
              Which product?
              <select className="osx-input" name="product" defaultValue={product}>
                <option value="">Select…</option>
                {PRODUCTS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </label>
            <label className="osx-field">
              Portfolio size
              <select className="osx-input" name="portfolioSize" defaultValue="">
                <option value="">Select…</option>
                {SIZES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <label className="osx-field">
              Country (optional)
              <input className="osx-input" name="country" maxLength={80} autoComplete="country-name" />
            </label>
          </div>
        </>
      ) : null}

      <label className="osx-field">
        {isDemo ? "Anything we should know? (optional)" : "How can we help?"}
        <textarea className="osx-input" name="message" maxLength={2000} required={!isDemo} />
      </label>

      {error ? (
        <p role="alert" className="m-0 text-[14px]" style={{ color: "var(--os-red)" }}>
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className="osx-btn osx-btn-dark" disabled={status === "pending"} aria-busy={status === "pending"}>
          {status === "pending" ? "Sending…" : isDemo ? "Book this time" : "Send message"}
        </button>
        <span className="osx-small">{isDemo ? "We confirm by email within one business day." : "We reply within one business day."}</span>
      </div>
    </form>
  );
}
