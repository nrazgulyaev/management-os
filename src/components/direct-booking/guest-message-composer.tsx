"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { guestReplyToBookingThreadAction } from "@/features/direct-booking/guest-status-actions";
import { siteText } from "@/features/booking-site/i18n";
import type { SiteLang } from "@/features/booking-site/pure";

export function GuestMessageComposer({
  token,
  disabled,
  disabledReason,
  lang = "en",
}: {
  token: string;
  disabled: boolean;
  disabledReason: string | null;
  lang?: SiteLang;
}) {
  const t = siteText(lang).messages;
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (disabled) {
    return (
      <div className="rounded-md border border-line-soft bg-muted/40 p-4 text-xs text-ink-tertiary">
        {disabledReason ?? t.closed}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setSuccess(null);
        const text = body.trim();
        if (text.length < 2) {
          setError(t.short);
          return;
        }
        startTransition(async () => {
          const out = await guestReplyToBookingThreadAction(token, text);
          if (out.ok) {
            setBody("");
            setSuccess(t.sent);
          } else {
            const reason = out.reason ?? "unknown";
            if (reason === "rate_limited") {
              setError(t.slow);
            } else if (reason === "messaging_disabled") {
              setError(t.closed);
            } else if (reason === "thread_closed") {
              setError(t.closed);
            } else if (reason.startsWith("invalid_body")) {
              setError(t.short);
            } else {
              setError(t.failed);
            }
          }
        });
      }}
      className="flex flex-col gap-2"
    >
      <textarea
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t.placeholder}
        className="w-full rounded-md border border-line-soft bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-tertiary focus:outline-none focus:ring-2 focus:ring-accent/50"
        maxLength={4000}
      />
      {error && <p className="text-xs text-danger">{error}</p>}
      {success && <p className="text-xs text-success">{success}</p>}
      <Button type="submit" disabled={pending}>
        {pending ? t.sending : t.send}
      </Button>
    </form>
  );
}
