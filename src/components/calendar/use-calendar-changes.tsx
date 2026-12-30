"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 10_000;
const SLOW_MS = 60_000;

/**
 * Calls `onChange` when a booking, hold or block of the company has changed, made
 * by anyone or by a platform. Quiet while the tab is hidden; asks at once when it
 * comes back.
 */
export function useCalendarChanges(onChange: () => void) {
  const known = React.useRef<string | null>(null);
  const call = React.useRef(onChange);
  React.useEffect(() => {
    call.current = onChange;
  });

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let running = false;
    const ask = async () => {
      clearTimeout(timer);
      if (stopped || running || document.visibilityState !== "visible") return;
      let wait = EVERY_MS;
      running = true;
      try {
        const res = await fetch("/api/calendar/stamp");
        if (res.status === 401 || res.status === 403) return void (stopped = true);
        if (!res.ok) throw new Error();
        const { stamp } = (await res.json()) as { stamp: string };
        if (known.current === null) known.current = stamp;
        else if (stamp !== known.current && !stopped) {
          known.current = stamp;
          call.current();
        }
      } catch {
        wait = SLOW_MS; // No connection: ask less often until it is back.
      } finally {
        running = false;
        if (!stopped) timer = setTimeout(ask, wait);
      }
    };
    const onShow = () => void ask();
    void ask();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);
}

/** For pages drawn on the server: draws them again; open windows and typed text stay. */
export function RefreshOnCalendarChange() {
  const router = useRouter();
  useCalendarChanges(() => router.refresh());
  return null;
}
