"use client";

import { useState } from "react";
import { Share } from "lucide-react";
import { tripText } from "@/features/booking-site/trip-text";
import type { SiteLang } from "@/features/booking-site/pure";

/**
 * Opens the phone's own share sheet (Messages, AirDrop, WhatsApp, Telegram, Quick Share).
 * Where a browser has none, it copies the link.
 */
export function ShareButton({ path, title, text, label, lang, className = "btn btn-secondary btn-sm" }: { path: string; title: string; text?: string; label?: string; lang: SiteLang; className?: string }) {
  const t = tripText(lang);
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const [url, setUrl] = useState("");

  async function onClick() {
    const link = new URL(path, window.location.origin).href;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url: link, ...(text ? { text } : {}) });
        return;
      } catch (e) {
        // The person closed the sheet. Anything else falls back to copying.
        if (e instanceof DOMException && e.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      setUrl(link);
      setState("manual");
    }
  }

  return (
    <span className="inline-flex min-w-0 flex-col gap-1">
      <button type="button" onClick={onClick} className={`${className} min-h-11 justify-center`}>
        <Share aria-hidden className="h-4 w-4 shrink-0" />
        <span aria-live="polite">{state === "copied" ? t.copied : (label ?? t.share)}</span>
      </button>
      {state === "manual" && (
        <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
          {t.copyByHand}
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="input w-full !text-base" />
        </label>
      )}
    </span>
  );
}
