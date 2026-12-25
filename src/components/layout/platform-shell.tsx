import * as React from "react";
import {
  PlatformMobileNav,
  PlatformSidebar,
} from "@/components/layout/platform-sidebar";

/**
 * Platform console frame. It wears the Development palette (limestone and
 * olive), so the shared cards, tables and buttons look the same here as in
 * the two products. The layout above owns sign-in and the impersonation bar.
 */
export function PlatformShell({ children }: { children: React.ReactNode }) {
  return (
    <div data-product="development" className="platform-frame">
      <PlatformSidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        <PlatformMobileNav />
        {children}
      </div>
    </div>
  );
}
