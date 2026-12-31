"use client";

import * as React from "react";

/** Closes an open header menu on a click elsewhere, a chosen link or Escape. */
export function MenuCloser() {
  React.useEffect(() => {
    const open = () => document.querySelectorAll<HTMLDetailsElement>(".osx-menu[open]");
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      open().forEach((menu) => {
        if (!menu.contains(target) || target.closest("a")) menu.open = false;
      });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      open().forEach((menu) => {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      });
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return null;
}
