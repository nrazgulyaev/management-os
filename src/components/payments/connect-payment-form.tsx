"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Choice, Problem, Row } from "@/components/finance/finance-form";
import { createPaymentConnectionAction, testPaymentConnectionAction, type CreatePaymentConnectionInput } from "@/lib/payment-processors/connection-actions";

type ProviderKey = CreatePaymentConnectionInput["provider"];
type FieldDef = { name: string; label: string; hint?: string; example?: string; secret?: boolean; optional?: boolean };

const NAME: FieldDef = { name: "accountName", label: "Name for yourself", example: "Main account in rupiah" };

const PROVIDERS: Record<ProviderKey, { label: string; says: string; fields: FieldDef[] }> = {
  xendit: {
    label: "Xendit",
    says: "For Indonesia: QRIS, local wallets and bank accounts.",
    fields: [
      NAME,
      { name: "secretKey", label: "Secret key", example: "xnd_production_…", secret: true, hint: "In Xendit: Settings, API keys. A test key starts with xnd_development_." },
      { name: "callbackToken", label: "Token that proves the news is from Xendit", secret: true, hint: "In Xendit: Settings, Webhooks." },
    ],
  },
  stripe: {
    label: "Stripe",
    says: "Bank cards from all countries.",
    fields: [
      NAME,
      { name: "secretKey", label: "Secret key", example: "sk_live_…", secret: true },
      { name: "publishableKey", label: "Publishable key", example: "pk_live_…" },
      { name: "webhookSecret", label: "Secret for the news", example: "whsec_…", secret: true },
      { name: "accountId", label: "Account number", example: "acct_…", optional: true },
    ],
  },
  wise_payments: {
    label: "Wise",
    says: "Transfers between countries. Saved for later, it does not take money yet.",
    fields: [NAME, { name: "apiToken", label: "API token", secret: true }, { name: "profileId", label: "Profile number" }, { name: "webhookPublicKey", label: "Public key for the news", optional: true }],
  },
  paypal: {
    label: "PayPal",
    says: "Cards and PayPal wallets. Saved for later, it does not take money yet.",
    fields: [NAME, { name: "clientId", label: "Client ID" }, { name: "clientSecret", label: "Client secret", secret: true }, { name: "webhookId", label: "Number of the webhook", optional: true }],
  },
  manual: {
    label: "By hand",
    says: "Cash or a bank transfer that you mark as paid yourself.",
    fields: [NAME, { name: "label", label: "How people pay", example: "Transfer to our BCA account" }],
  },
};

export function ConnectPaymentForm({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const [key, setKey] = useState<ProviderKey>("xendit");
  const [mode, setMode] = useState<"live" | "test">("live");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const one = PROVIDERS[key];

  function handleSubmit(formData: FormData) {
    setError(null);
    setSaid(null);
    formData.set("mode", mode);
    const data = buildPayload(key, formData);
    if (!data) return setError("Fill in all the fields.");
    startTransition(async () => {
      // A thrown action (no permission, server fault) has to say so too.
      const failed = "Nothing was saved. Check that your role may add payment accounts, then try again.";
      const result = await createPaymentConnectionAction({ organizationId, data }).catch(() => ({ ok: false as const, error: failed }));
      if (!result.ok) return setError(result.error);
      setSaid("Saved. Checking the keys…");
      const test = await testPaymentConnectionAction({ connectionId: result.connectionId }).catch(() => ({ ok: false as const, error: "The account did not answer. Check it again on its page." }));
      if (test.ok && !test.connected && test.mode !== "dry_run") {
        // Stay here: the fields are kept, so the keys can be fixed and sent again.
        setSaid(null);
        return setError(String(test.details?.error ?? "Saved, but the keys do not work. Check them and send again."));
      }
      setSaid(!test.ok ? `Saved, but the check failed: ${test.error}` : test.mode === "dry_run" ? "Saved. This service does not take money here yet." : "It works. Opening the account…");
      setTimeout(() => router.push(`/dashboard/payments/providers/${result.connectionId}`), 1200);
    });
  }

  return (
    <form
      // Not `action=`: that empties every field after a refusal.
      onSubmit={(e) => {
        e.preventDefault();
        handleSubmit(new FormData(e.currentTarget));
      }}
    >
      <div className="pay-pick" role="radiogroup" aria-label="Service">
        {(Object.keys(PROVIDERS) as ProviderKey[]).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={k === key}
            disabled={pending}
            onClick={() => {
              setKey(k);
              setError(null);
              setSaid(null);
            }}
          >
            {PROVIDERS[k].label}
          </button>
        ))}
      </div>
      <p className="pay-says">{one.says}</p>
      <fieldset className="fin-form" disabled={pending} key={key}>
        {one.fields.map((f) => (
          <Row key={f.name} label={f.optional ? `${f.label}, if you have one` : f.label} hint={f.hint}>
            <input name={f.name} type={f.secret ? "password" : "text"} autoComplete="off" required={!f.optional} placeholder={f.example} />
          </Row>
        ))}
        {key !== "manual" && <Choice label="What it is for" name="mode" value={mode} options={{ live: "Real money", test: "Test payments" }} onChange={setMode} />}
      </fieldset>
      <Problem>{error}</Problem>
      <div className="chat-press handed-acts">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Saving…" : "Connect"}
        </button>
        {said && <span role="status">{said}</span>}
      </div>
    </form>
  );
}

function buildPayload(
  provider: ProviderKey,
  formData: FormData,
): CreatePaymentConnectionInput | null {
  const v = (k: string) => (formData.get(k) ?? "").toString().trim();
  switch (provider) {
    case "xendit":
      return {
        provider: "xendit",
        secretKey: v("secretKey"),
        callbackToken: v("callbackToken"),
        accountName: v("accountName"),
        mode: (v("mode") as "test" | "live") || "test",
      };
    case "stripe":
      return {
        provider: "stripe",
        secretKey: v("secretKey"),
        publishableKey: v("publishableKey"),
        webhookSecret: v("webhookSecret"),
        accountId: v("accountId") || "",
        accountName: v("accountName"),
        mode: (v("mode") as "test" | "live") || "test",
      };
    case "wise_payments":
      return {
        provider: "wise_payments",
        apiToken: v("apiToken"),
        profileId: v("profileId"),
        webhookPublicKey: v("webhookPublicKey") || "",
        accountName: v("accountName"),
        mode: (v("mode") as "test" | "live") || "test",
      };
    case "paypal":
      return {
        provider: "paypal",
        clientId: v("clientId"),
        clientSecret: v("clientSecret"),
        webhookId: v("webhookId") || "",
        accountName: v("accountName"),
        mode: (v("mode") as "test" | "live") || "test",
      };
    case "manual":
      return {
        provider: "manual",
        label: v("label"),
        accountName: v("accountName"),
        mode: "live",
      };
  }
}
