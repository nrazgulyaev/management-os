"use client";

import * as React from "react";
import { useMenuPath } from "@/components/navigation/page-arrival";

/** Small menu of links. Closes on Escape, on a click outside and on navigation. */
export function NavPopover({
  label,
  className,
  buttonClassName,
  children,
}: {
  label: React.ReactNode;
  className?: string;
  buttonClassName?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const id = React.useId();
  const pathname = useMenuPath();

  React.useEffect(() => setOpen(false), [pathname]);

  React.useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div ref={ref} className={"nav-pop" + (className ? ` ${className}` : "")}>
      <button
        ref={button}
        type="button"
        className={buttonClassName}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      <div id={id} className="nav-pop-panel" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
