"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

/** Our marketing header and footer, except on booking pages: those belong to the company. */
export function MarketingFrame({ header, footer, children }: { header: React.ReactNode; footer: React.ReactNode; children: React.ReactNode }) {
  const booking = usePathname()?.startsWith("/book/");
  return (
    <>
      {!booking && header}
      <main>{children}</main>
      {!booking && footer}
    </>
  );
}
