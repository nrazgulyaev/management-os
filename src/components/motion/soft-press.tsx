"use client";

import * as React from "react";
import { NOT_PRESSABLE, PRESSABLE, pressScale } from "./soft-press-pure";

const DOWN = { duration: 130, easing: "cubic-bezier(0.3, 0.7, 0.4, 1)", fill: "forwards" } as const;
const UP = { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" } as const;
/** A finger that starts to scroll must not press the row under it. */
const TOUCH_WAIT_MS = 50;
const MOVED_PX = 10;

/**
 * Soft press for every button, tab and clickable card in the signed-in
 * products, like on arconique.com: it gives way under the finger and eases
 * back. One listener for the whole document, so no component has to opt in.
 *
 * It animates the separate `scale` property, so hover and drag transforms of
 * the element keep working. A quick tap still plays in full, which `:active`
 * alone does not do on a phone.
 */
export function SoftPress() {
  React.useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let el: HTMLElement | null = null;
    let down: Animation | null = null;
    let wait: ReturnType<typeof setTimeout> | undefined;
    let x = 0;
    let y = 0;

    const press = () => {
      wait = undefined;
      if (!el) return;
      const box = el.getBoundingClientRect();
      down = el.animate([{ scale: "1" }, { scale: String(pressScale(box.width, box.height)) }], DOWN);
    };
    const release = (tapped: boolean) => {
      if (wait !== undefined) {
        clearTimeout(wait);
        if (tapped) press();
      }
      wait = undefined;
      const pressed = el;
      const hold = down;
      el = down = null;
      if (!pressed || !hold) return;
      // let a quick tap reach the bottom before it comes back
      hold.finished
        .then(() => {
          pressed.animate([{ scale: getComputedStyle(pressed).scale }, { scale: "1" }], UP);
          hold.cancel();
        })
        .catch(() => {});
    };

    const onDown = (e: PointerEvent) => {
      release(false);
      if (e.button !== 0 || !e.isPrimary || calm.matches || !(e.target instanceof Element)) return;
      const hit = e.target.closest<HTMLElement>(PRESSABLE);
      if (!hit || hit.matches(NOT_PRESSABLE) || !hit.closest("[data-product]")) return;
      if (typeof hit.animate !== "function" || getComputedStyle(hit).display === "inline") return;
      el = hit;
      x = e.clientX;
      y = e.clientY;
      if (e.pointerType === "touch") wait = setTimeout(press, TOUCH_WAIT_MS);
      else press();
    };
    const onMove = (e: PointerEvent) => {
      if (el && e.isPrimary && Math.hypot(e.clientX - x, e.clientY - y) > MOVED_PX) release(false);
    };
    const onUp = () => release(true);
    const onCancel = () => release(false);

    const quiet = { capture: true, passive: true } as const;
    document.addEventListener("pointerdown", onDown, quiet);
    document.addEventListener("pointermove", onMove, quiet);
    document.addEventListener("pointerup", onUp, quiet);
    document.addEventListener("pointercancel", onCancel, quiet);
    window.addEventListener("blur", onCancel);
    return () => {
      release(false);
      document.removeEventListener("pointerdown", onDown, quiet);
      document.removeEventListener("pointermove", onMove, quiet);
      document.removeEventListener("pointerup", onUp, quiet);
      document.removeEventListener("pointercancel", onCancel, quiet);
      window.removeEventListener("blur", onCancel);
    };
  }, []);
  return null;
}
