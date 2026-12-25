"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";

export interface ProfileLink {
  href: string;
  label: string;
}

/** The person in the header: who is signed in, their settings, the way out. */
export function ProfileMenu({ name, meta, initials, links = [] }: { name: string; meta?: string; initials: string; links?: ProfileLink[] }) {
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
  return (
    <details
      ref={ref}
      className="profile"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        close();
        ref.current?.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={`${name}, account menu`}>
        <span className="ava" aria-hidden>{initials}</span>
        <span className="who">
          <span className="name">{name}</span>
          {meta && <span className="meta">{meta}</span>}
        </span>
        <ChevronDown className="chev" width={16} height={16} aria-hidden />
      </summary>
      <div className="menu">
        <div className="card">
          <span className="ava" aria-hidden>{initials}</span>
          <span className="who">
            <span className="name">{name}</span>
            {meta && <span className="meta">{meta}</span>}
          </span>
        </div>
        {links.map((l) => (
          <Link key={l.href} href={l.href} onClick={close}>{l.label}</Link>
        ))}
        <SignOutButton variant="item" className="out" />
      </div>
    </details>
  );
}
