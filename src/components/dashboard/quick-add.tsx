"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";

export interface QuickAddItem {
  href: string;
  label: string;
}

/** One button for everything a person creates from any page. */
export function QuickAdd({ items }: { items: QuickAddItem[] }) {
  const ref = React.useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  const close = () => ref.current?.removeAttribute("open");
  React.useEffect(close, [path]);
  React.useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  if (items.length === 0) return null;
  return (
    <details
      ref={ref}
      className="quick-add"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        close();
        ref.current?.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label="Add">
        <Plus width={17} height={17} aria-hidden />
        <span>Add</span>
      </summary>
      <div className="menu">
        {items.map((i) => (
          <Link key={i.href} href={i.href} onClick={close}>{i.label}</Link>
        ))}
      </div>
    </details>
  );
}
