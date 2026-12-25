"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Compass, ConciergeBell, Home, MessageCircle } from "lucide-react";

const TABS = [
  { sub: "", label: "Stay", icon: Home },
  { sub: "services", label: "Services", icon: ConciergeBell },
  { sub: "concierge", label: "Concierge", icon: MessageCircle },
  { sub: "neighborhood", label: "Nearby", icon: Compass },
  { sub: "guide", label: "Guide", icon: BookOpen },
];

/** Guest cabinet tabs. Check-in is one flow, so the tabs step aside there. */
export function StayTabBar({ basePath }: { basePath: string }) {
  const segment = (usePathname() ?? "").slice(basePath.length).split("/")[1] ?? "";
  if (segment === "check-in" || segment === "verify") return null;
  const active = TABS.some((t) => t.sub === segment) ? segment : "";
  return (
    <nav className="phone-tabs" aria-label="Your stay">
      {TABS.map((t) => (
        <Link
          key={t.label}
          href={t.sub ? `${basePath}/${t.sub}` : basePath}
          className={"rail-item" + (t.sub === active ? " on" : "")}
          aria-current={t.sub === active ? "page" : undefined}
        >
          <t.icon size={21} strokeWidth={1.7} aria-hidden="true" />
          <span>{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}
