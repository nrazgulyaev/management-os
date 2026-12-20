import Link from "next/link";
import { OsWordmark } from "./os-header";
import { FOOTER_COLUMNS, OS_ROUTES } from "./site-nav";

export function OsFooter() {
  return (
    <footer className="osx-section-tight" style={{ borderTop: "1px solid var(--os-line)" }}>
      <div className="osx-wrap">
        <div className="grid grid-cols-2 gap-10 md:grid-cols-[1.4fr_repeat(4,1fr)]">
          <div className="col-span-2 md:col-span-1 flex flex-col gap-4">
            <OsWordmark />
            <p className="osx-small max-w-[280px] m-0">
              Software for villa developers and management companies — built and used by an operator.
            </p>
            <div className="flex gap-2">
              <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-dark osx-btn-sm">Book a demo</Link>
              <Link href={OS_ROUTES.trial} className="osx-btn osx-btn-light osx-btn-sm">Free trial</Link>
            </div>
          </div>
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title}>
              <div className="text-[13px] font-medium mb-3" style={{ color: "var(--os-muted)" }}>{col.title}</div>
              <ul className="m-0 p-0 list-none flex flex-col gap-2.5">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-[14px] hover:underline">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-12 pt-6 flex flex-wrap justify-between gap-3 osx-small" style={{ borderTop: "1px solid var(--os-line)" }}>
          <span>
            © {new Date().getFullYear()}{" "}
            <a href="https://arconique.com" className="hover:underline">Arconique</a>. All rights reserved.
          </span>
          <span>Made in Bali for property teams everywhere.</span>
        </div>
      </div>
    </footer>
  );
}
