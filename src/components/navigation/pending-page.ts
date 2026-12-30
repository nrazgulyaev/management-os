"use client";

import * as React from "react";

/**
 * Which page the person has just asked for, from the click until it shows.
 * The frame uses it to light up the new section at once and to put a
 * placeholder in the content area instead of leaving the old page frozen.
 */
let current: { path: string } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof current) {
  if (current === next) return;
  current = next;
  listeners.forEach((l) => l());
}

/** A link that disappears mid-way (a menu that closes) cannot tell when its
 *  page has arrived. The frame ends that wait; this is the last resort. */
const LOST_LINK_MS = 8_000;

/** `end` leaves a newer click alone. */
export function startPendingPage(path: string): { end: () => void; linkGone: () => void } {
  const mine = { path };
  set(mine);
  const end = () => {
    if (current === mine) set(null);
  };
  return { end, linkGone: () => void setTimeout(end, LOST_LINK_MS) };
}

/** For a menu that closes on the same click and takes its link with it. */
export function openingPage(path: string) {
  startPendingPage(path).linkGone();
}

/** The frame calls this when a new page is in place. */
export function clearPendingPage() {
  set(null);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Path being opened, or null when nothing is loading. */
export function usePendingPage(): string | null {
  return React.useSyncExternalStore(subscribe, () => current?.path ?? null, () => null);
}
