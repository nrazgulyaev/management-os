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
}: {
  children: React.ReactNode;
  profile: FieldProfile;
  /** True only in the no-DB demo mode. Signed-in staff never see the
   *  "Demo" walkthrough tab. */
  demoMode?: boolean;
}) {
  const pathname = usePathname();
  const navItems = demoMode
    ? fieldNav
    : fieldNav.filter((item) => item.href !== "/field/tasks/demo");
  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <ServiceWorkerRegister />
      <header className="sticky top-0 z-30 border-b border-line-soft bg-canvas/90 backdrop-blur">
        <div className="max-w-[520px] mx-auto flex items-center justify-between px-5 h-14 gap-2">
          <Logo variant="mark" />
          <div className="flex items-center gap-2">
            <OfflineIndicator />
            <FieldProfileMenu
              initials={profile.initials}
              name={profile.name}
              email={profile.email}
            />
          </div>
        </div>
      </header>
      <main className="flex-1 max-w-[520px] w-full mx-auto px-5 py-6 pb-24">
        <div className="mb-4 empty:hidden">
          <PhotoSyncStatus drive />
        </div>
        {children}
      </main>
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-line-soft bg-canvas/95 backdrop-blur">
        <div className="max-w-[520px] mx-auto px-5 h-16 flex items-center justify-around">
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
                className={cn(
                  "flex flex-col items-center gap-0.5 text-[11px] px-3 py-2 rounded-md transition-colors min-h-[44px] min-w-[44px] justify-center",
                  active
                    ? "text-ink"
                    : "text-ink-tertiary hover:text-ink"
                )}
              >
                {Icon && <Icon className="w-5 h-5" strokeWidth={1.75} />}
                <span>{item.label}</span>
              </Link>
            );
          })}
          <SignOutButton
            variant="item"
            label="Sign out"
            className="flex flex-col items-center gap-0.5 text-[11px] px-3 py-2 rounded-md text-ink-tertiary hover:text-ink transition-colors min-h-[44px] min-w-[44px] justify-center"
          />
        </div>
      </nav>
      <InstallPrompt />
    </div>
  );
}
