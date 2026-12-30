"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EntityModal } from "@/components/forms/entity-modal";
import { Field } from "@/components/admin/form-shell";
import { Button } from "@/components/ui/button";
import { CopyLine } from "@/components/ui/copy-line";
import { createApiKey } from "@/lib/development/server/api/api-key-actions";
import { errorText } from "@/lib/errors/user-error-pure";

/** Gives one partner a key. The key is shown once, then only its last four characters. */
export function NewPartnerKey() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [v, setV] = useState({ name: "", may: "inquiry", limit: "60" });

  function close() {
    setOpen(false);
    setKey(null);
    setError(null);
    setV({ name: "", may: "inquiry", limit: "60" });
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const r = await createApiKey({
          keyLabel: v.name.trim(),
          keyType: "live",
          scopes: v.may === "inquiry" ? ["partner:read", "partner:inquiry"] : ["partner:read"],
          rateLimitPerMinute: Number(v.limit) || 60,
        });
        if (!r.ok) return setError(r.error ?? "The key was not created. Try again.");
        setKey(r.fullKey);
        router.refresh();
      } catch (e) {
        setError(errorText(e, "The key was not created. Try again."));
      }
    });
  }

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        Give a key
      </Button>
      <EntityModal
        open={open}
        onClose={close}
        title={key ? "Copy the key now" : "A key for a partner"}
        description={key ? "It is shown only once. If it is lost, close it and give a new one." : "One key for each partner, so you can close one without touching the others."}
        size="md"
      >
        {key ? (
          <div className="pop-form">
            <CopyLine value={key} label="Key for the partner" />
            <div className="pop-foot">
              <Button type="button" onClick={close}>
                I saved it
              </Button>
            </div>
          </div>
        ) : (
          <form action={submit} className="pop-form">
            <Field label="Partner" required>
              <input className="input" type="text" required minLength={2} maxLength={80} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Bali Villa Agents" />
            </Field>
            <Field label="What they can do">
              <select className="select" value={v.may} onChange={(e) => setV({ ...v, may: e.target.value })}>
                <option value="inquiry">See free nights and prices, send requests</option>
                <option value="read">Only see free nights and prices</option>
              </select>
            </Field>
            <Field label="Questions a minute, at most" hint="60 is enough for most. More than that is refused for a minute.">
              <input className="input" type="number" min={1} max={1000} value={v.limit} onChange={(e) => setV({ ...v, limit: e.target.value })} />
            </Field>
            {error && (
              <p className="sheet-problem" role="alert">
                {error}
              </p>
            )}
            <div className="pop-foot">
              <Button type="button" variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating…" : "Create the key"}
              </Button>
            </div>
          </form>
        )}
      </EntityModal>
    </>
  );
}
