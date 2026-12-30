"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { fieldNav } from "@/config/navigation";
import { cn } from "@/lib/utils";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { FieldProfileMenu } from "@/components/field/field-profile-menu";
import { ServiceWorkerRegister } from "@/components/development/pwa/service-worker-register";
import { InstallPrompt } from "@/components/development/pwa/install-prompt";
import { PhotoSyncStatus } from "@/components/field/photo-sync-status";
import { LangSwitch } from "@/components/field/lang-switch";
import { fieldWords, type FieldLang } from "@/features/field/i18n";
import { OfflineIndicator } from "@/components/development/pwa/offline-indicator";

/**
 * Stage 10.K — Field-app shell now mounts the full PWA stack.
 *
 * Service worker registration, offline-queue indicator (top-right of
 * header), install prompt (bottom-right). Components are reused from
 * src/components/development/pwa/* — they're product-agnostic; the
 * folder name is historical (Stage 5.I shipped them under dev-os).
 *
 * Touch target sizes reach the 44px+ thumb-zone minimum (header
 * buttons + bottom-nav links) per Stage 10.D mobile-primitives spec.
 */
export interface FieldProfile {
  initials: string;
  name: string | null;
  email: string | null;
}

export function FieldShell({
  children,
  profile,
  demoMode = false,
  stock = true,
  linen = true,
  office = true,
  lang,
}: {
  children: React.ReactNode;
  profile: FieldProfile;
  /** True only in the no-DB demo mode. Signed-in staff never see the
   *  "Demo" walkthrough tab. */
  demoMode?: boolean;
  /** May the person see what is in stock, and open the back office? */
  stock?: boolean;
  /** Does the person count linen? */
  linen?: boolean;
  office?: boolean;
  lang: FieldLang;
}) {
  const t = fieldWords(lang);
  const words: Record<string, string> = { "/field": t.today, "/field/linen": t.linen, "/field/inventory": t.stock };
  const pathname = usePathname();
  const navItems = demoMode
    ? fieldNav
    : fieldNav.filter((item) => item.href !== "/field/tasks/demo" && (stock || item.href !== "/field/inventory") && (linen || item.href !== "/field/linen"));
  return (
    <div data-product="management" data-surface="field" lang={lang} className="field min-h-screen flex flex-col">
      <ServiceWorkerRegister />
      <header className="field-top sticky top-0 z-30">
        <div className="max-w-[560px] mx-auto flex items-center justify-between px-4 h-16 gap-2">
          <Logo variant="mark" />
          <div className="flex items-center gap-2">
            <OfflineIndicator />
            <LangSwitch lang={lang} />
            <FieldProfileMenu
              initials={profile.initials}
              name={profile.name}
              email={profile.email}
              office={office}
            />
          </div>
        </div>
      </header>
      <main className="flex-1 max-w-[560px] w-full mx-auto px-4 pt-1 pb-32">
        <div className="mb-4 empty:hidden">
          <PhotoSyncStatus drive lang={lang} />
        </div>
        {children}
      </main>
      <nav className="field-tabs" aria-label="Field app">
        <div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/field"
                ? pathname === "/field"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn("field-tab", active && "on")}
                aria-current={active ? "page" : undefined}
              >
                {Icon && <Icon className="w-5 h-5" strokeWidth={1.75} />}
                <span>{words[item.href] ?? item.label}</span>
              </Link>
            );
          })}
          <SignOutButton
            variant="item"
            label={t.signOut}
            className="field-tab"
          />
        </div>
      </nav>
      <InstallPrompt />
    </div>
  );
}
