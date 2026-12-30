"use client";

/**
 * Sprint 3b — Upgrade button (post packaging rewrite).
 *
 * Posts `{ packaging_key, billing_cycle }` to /api/billing/checkout.
 * Expects `{ ok, sessionUrl }` JSON, hard-redirects to the Stripe
 * Checkout Session. On 503 (stripe_not_configured) surfaces a clear
 * message about live Stripe activation pending.
 */

import { useState, useTransition } from "react";

export function UpgradeButton({
  packagingKey,
  displayName,
  billingCycle = "monthly",
  scope = "mgmt",
}: {
  packagingKey: string;
  displayName: string;
  billingCycle?: "monthly" | "annual";
  scope?: "mgmt" | "dev";
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function start(): void {
    setError(null);
    startTransition(async () => {
      const resp = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          packaging_key: packagingKey,
          billing_cycle: billingCycle,
          scope,
        }),
      });
      const body = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        sessionUrl?: string;
        reason?: string;
      };
      if (!resp.ok || !body.ok || !body.sessionUrl) {
        if (body.reason === "stripe_not_configured") {
          setError(
            "Paying online is not switched on yet. Write to support@arconique.com, and we change the plan for you.",
          );
        } else if (body.reason === "packaging_not_purchasable") {
          setError(
            `${displayName} is not on sale yet. Write to support@arconique.com.`,
          );
        } else if (body.reason === "packaging_not_found") {
          setError(
            `${displayName} was not found. Write to support@arconique.com.`,
          );
        } else {
          setError("The payment page did not open. Try again in a minute.");
        }
        return;
      }
      // Hard redirect — Stripe Checkout lives outside our origin.
      window.location.href = body.sessionUrl;
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={start}
        disabled={pending}
        className="btn btn-primary btn-sm"
      >
        {pending ? "Opening…" : `Choose ${displayName}`}
      </button>
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
