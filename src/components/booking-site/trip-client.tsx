"use client";

import * as React from "react";
import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { tripText } from "@/features/booking-site/trip-text";
import type { TripState } from "@/features/booking-site/trip-actions";
import type { SiteLang } from "@/features/booking-site/pure";

type Action = (state: TripState, form: FormData) => Promise<TripState>;

/** A lost connection becomes an answer under the form instead of a broken page. */
function useTripAction(action: Action) {
  const [offline, setOffline] = React.useState(false);
  const [state, run, pending] = useActionState<TripState, FormData>(async (prev, form) => {
    setOffline(false);
    try {
      return await action(prev, form);
    } catch (e) {
      // A redirect travels as an error and has to pass through.
      if (typeof (e as { digest?: unknown })?.digest === "string") throw e;
      setOffline(true);
      return { ok: false, problem: "gone", at: Date.now(), text: String(form.get("body") ?? form.get("name") ?? "") };
    }
  }, null);
  return { state, run, pending, offline };
}

function Problem({ state, offline, lang }: { state: TripState; offline: boolean; lang: SiteLang }) {
  if (!state || state.ok) return null;
  const t = tripText(lang);
  return (
    <p role="alert" className="text-sm text-danger">
      {offline ? t.failed : t.problem[state.problem]}
    </p>
  );
}

/** Hidden fields and buttons come from the server; this adds waiting and the answer. */
export function TripForm({ action, lang, className, children }: { action: Action; lang: SiteLang; className?: string; children: React.ReactNode }) {
  const { state, run, pending, offline } = useTripAction(action);
  return (
    // React clears a form after its action, also after a refusal. What was typed stays.
    <form action={run} onReset={(e) => e.preventDefault()} aria-busy={pending} className={className}>
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      <Problem state={state} offline={offline} lang={lang} />
    </form>
  );
}

export function CommentForm({ action, lang, label, hidden }: { action: Action; lang: SiteLang; label: string; hidden: Record<string, string> }) {
  const t = tripText(lang);
  const { state, run, pending, offline } = useTripAction(action);
  const kept = state && !state.ok ? (state.text ?? "") : "";
  return (
    <form action={run} aria-busy={pending} className="flex flex-col gap-2">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex items-end gap-2">
        {/* 16px text: iPhone zooms the page into anything smaller. */}
        <textarea key={state?.at ?? 0} name="body" rows={1} required maxLength={1000} defaultValue={kept} aria-label={label} placeholder={t.comment} readOnly={pending} className="input min-h-11 min-w-0 flex-1 resize-none !text-base [field-sizing:content]" />
        <button type="submit" disabled={pending} className="btn btn-secondary btn-sm min-h-11 shrink-0">
          {pending ? t.sending : t.send}
        </button>
      </div>
      <Problem state={state} offline={offline} lang={lang} />
    </form>
  );
}

const EVERY_MS = 10_000;

/** Shows what friends changed without a reload by hand. Silent while the page is in the background. */
export function TripPulse({ token, at }: { token: string; at: string }) {
  const router = useRouter();
  useEffect(() => {
    let stopped = false;
    let seen = at;
    async function check() {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/v1/trips/${token}/pulse`, { cache: "no-store" });
        const now = res.ok ? ((await res.json()) as { at: string | null }).at : null;
        if (!stopped && ((now && now !== seen) || res.status === 404)) {
          seen = now ?? seen;
          if (res.status === 404) stopped = true;
          router.refresh();
        }
      } catch {
        // No connection: the next check tries again.
      }
    }
    const timer = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [token, at, router]);
  return null;
}
