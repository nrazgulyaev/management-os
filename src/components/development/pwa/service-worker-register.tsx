"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Pages field staff must be able to reopen without a signal. */
const OFFLINE_PAGES = /^\/(field(\/|$)|dashboard\/operations\/inspections\/|development-os\/(punch-list|site-reports|operations\/site-reports|qa-qc))/;

/**
 * Stage 5.I — Registers the hand-rolled service worker on the client.
 *
 * Mounted from the development-app and field layouts and the inspection page
 * (never on public pages). On the offline-capable pages it also asks the worker
 * to store the page just opened.
 */
export function ServiceWorkerRegister() {
  const pathname = usePathname();

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !OFFLINE_PAGES.test(pathname ?? "")) return;
    let cancelled = false;
    // Small delay so the page's own chunks are all listed.
    const t = setTimeout(() => {
      void navigator.serviceWorker.ready.then((reg) => {
        if (cancelled || !navigator.onLine) return;
        const assets = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((n) => n.includes("/_next/static/"));
        reg.active?.postMessage({ type: "CACHE_PAGE", url: window.location.href, assets });
      });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "test") return;

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        if (process.env.NODE_ENV !== "production") {
          // eslint-disable-next-line no-console
          console.log("[PWA] Service worker registered", registration.scope);
        }
      })
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.warn("[PWA] Service worker registration failed", error);
      });
  }, []);

  return null;
}
