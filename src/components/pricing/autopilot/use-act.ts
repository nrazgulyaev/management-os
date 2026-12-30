"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

/** Runs a change, says what went wrong, then shows the page as it now is. */
export function useAct() {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const act = <T,>(fn: () => Promise<Result<T>>, done?: (r: { ok: true } & T) => void) =>
    start(async () => {
      setError(null);
      const res = await fn().catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) setError(res.error);
      else done?.(res);
      router.refresh();
    });
  return { act, busy, error, setError };
}
