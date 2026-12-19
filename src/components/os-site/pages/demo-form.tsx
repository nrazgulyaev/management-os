"use client";

/**
 * os.arconique.com — "Book a demo" and "Contact" form.
 * Posts JSON to POST /api/os/demo-request; falls back to a classic form post
 * (the route redirects back with ?sent=1) when JavaScript is unavailable.
 */
import * as React from "react";

type Kind = "demo" | "contact";

const PRODUCTS = [
  { value: "management", label: "Management OS (villa management)" },
  { value: "development", label: "Development OS (villa development)" },
  { value: "bundle", label: "Both — the bundle" },
  { value: "not_sure", label: "Not sure yet" },
];

const SIZES = ["1–5 villas", "6–20 villas", "21–100 villas", "100+ villas", "1 project", "2–5 projects", "6+ projects"];

export function DemoForm({ kind = "demo", sent = false }: { kind?: Kind; sent?: boolean }) {
  const [status, setStatus] = React.useState<"idle" | "pending" | "done">(sent ? "done" : "idle");
  const [error, setError] = React.useState<string | null>(null);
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
            ? "We will email you to confirm a time for the 30-minute walkthrough. If you would rather look around yourself first, the free trial is open."
            : "Your message is with the team. We will answer by email."}
        </p>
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
            Country
            <input className="osx-input" name="country" maxLength={80} autoComplete="country-name" />
          </label>
        ) : null}
      </div>

      {isDemo ? (
        <>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <label className="osx-field">
              Which product?
              <select className="osx-input" name="product" defaultValue="">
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
              Phone (optional)
              <input className="osx-input" type="tel" name="phone" maxLength={40} autoComplete="tel" />
            </label>
            <label className="osx-field">
              Preferred time
              <input className="osx-input" name="preferredTime" maxLength={120} placeholder="e.g. weekdays after 14:00 Bali time" />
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
          {status === "pending" ? "Sending…" : isDemo ? "Request a demo" : "Send message"}
        </button>
        <span className="osx-small">We reply within one business day.</span>
      </div>
    </form>
  );
}
