"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { PageArrival } from "@/components/navigation/page-arrival";
import { pageBand } from "./page-band";

/** The page frame shared by Management OS and Development OS. */
export function AppMain({ children }: { children: React.ReactNode }) {
  const band = pageBand(usePathname() ?? "");
  return (
    <main
      className="app-main"
      data-band={band ? "" : undefined}
      style={band ? ({ "--band": `url(${band})` } as React.CSSProperties) : undefined}
    >
      <PageArrival>{children}</PageArrival>
    </main>
  );
}
