"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/** Resting this long on a menu link means the person is about to press it. */
const INTENT_MS = 70;

/**
 * Loads the page of a menu link while the pointer rests on it, so the click
 * finds it ready. Only for menus: a page behind a row may mark something as
 * read when it opens. The copy is used for 30 seconds (`staleTimes` in
 * next.config.mjs), and any saved form drops it.
 */
export function useHoverPrefetch() {
  const router = useRouter();
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  return (href: string) => ({
    onPointerEnter: (e: React.PointerEvent) => {
      clearTimeout(timer.current);
      if (e.pointerType === "touch") return;
      timer.current = setTimeout(() => router.prefetch(href), INTENT_MS);
    },
    onPointerLeave: () => clearTimeout(timer.current),
    onPointerDown: () => {
      clearTimeout(timer.current);
    },
  });
}
