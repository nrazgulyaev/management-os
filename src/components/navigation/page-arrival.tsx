"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { clearPendingPage, usePendingPage } from "./pending-page";

/** Quick answers show no placeholder at all, only the line on top. */
const PLACEHOLDER_AFTER_MS = 140;

/** The page to light up in the menus: the one asked for, else the open one. */
export function useMenuPath(): string {
  const pathname = usePathname() ?? "";
  return usePendingPage() ?? pathname;
}

/**
 * The content area of a signed-in frame. From the click until the next page is
 * in place it shows a thin line on top, then a placeholder. The old page stays
 * mounted underneath, so nothing is lost if the navigation does not happen.
 *
 * This replaces `loading.tsx`, which must not be used in these areas: with it
 * a filter or a form result on the same page often never appeared (Next 15.5,
 * tests/query-navigation-boundaries.test.ts).
 */
export function PageArrival({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const pending = usePendingPage();
  const leaving = pending !== null && pending !== pathname;
  const [late, setLate] = React.useState(false);

  React.useLayoutEffect(() => clearPendingPage(), [pathname]);
  React.useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLate(true), PLACEHOLDER_AFTER_MS);
    return () => {
      clearTimeout(t);
      setLate(false);
    };
  }, [leaving]);

  const placeholder = leaving && late;
  return (
    <>
      {pending !== null && <div className="nav-line" aria-hidden="true" />}
      {placeholder && <Placeholder />}
      <div className="page-arrival" hidden={placeholder}>
        {children}
      </div>
    </>
  );
}

function Placeholder() {
  return (
    <div className="nav-wait" role="status">
      <span className="sr-only">Loading the page</span>
      <i className="title" />
      <div className="tiles">
        <i />
        <i />
        <i />
        <i />
      </div>
      <i className="block" />
    </div>
  );
}
