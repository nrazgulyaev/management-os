"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

/**
 * Pages without our marketing header and footer: booking pages belong to the
 * company, the others are part of signing in to one platform.
 */
const BARE = ["/book/", "/accept-invitation/", "/no-product-access", "/billing-locked"];

export function MarketingFrame({ header, footer, children }: { header: React.ReactNode; footer: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const bare = BARE.some((p) => pathname.startsWith(p));
  return (
    <>
      {!bare && header}
      <main>{children}</main>
      {!bare && footer}
    </>
  );
}
