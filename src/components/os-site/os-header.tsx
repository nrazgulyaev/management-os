import Link from "next/link";
import { OS_ROUTES, PORTALS } from "./site-nav";

/**
 * os.arconique.com header. No client JS: the Portals menu and the mobile
 * menu are <details> elements.
 */
export function OsWordmark() {
  return (
    <Link href={OS_ROUTES.home} className="inline-flex items-center gap-2.5" aria-label="Arconique OS home">
      <span
        aria-hidden="true"
        className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] text-[15px] font-semibold text-white"
        style={{ background: "linear-gradient(135deg, #141414 0%, #3b5bdb 140%)" }}
      >
        A
      </span>
      <span className="text-[17px] font-medium tracking-[-0.02em]">
        Arconique <span style={{ color: "var(--os-muted)" }}>OS</span>
      </span>
    </Link>
  );
}

function PortalsMenu() {
  return (
    <details className="osx-menu">
      <summary className="osx-nav-link inline-flex items-center gap-1">
        Portals
        <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      </summary>
      <div className="osx-menu-panel">
        {PORTALS.map((p) => (
          <Link key={p.href} href={p.href} className="osx-menu-item">
            <span aria-hidden="true" className="osx-menu-ico" style={{ background: p.tone }}>{p.glyph}</span>
            <span className="min-w-0">
              <span className="block text-[14.5px] font-medium">{p.label}</span>
              <span className="block text-[12.5px] mt-0.5" style={{ color: "var(--os-sub)" }}>{p.desc}</span>
              <span className="block text-[11px] mt-1" style={{ color: "var(--os-muted)" }}>{p.product}</span>
            </span>
          </Link>
        ))}
      </div>
    </details>
  );
}

export function OsHeader() {
  return (
    <header className="osx-header">
      <div className="osx-wrap flex h-[72px] items-center justify-between gap-6">
        <OsWordmark />
        <nav aria-label="Main" className="hidden lg:flex items-center gap-1">
          <Link href={OS_ROUTES.management} className="osx-nav-link">Management OS</Link>
          <Link href={OS_ROUTES.development} className="osx-nav-link">Development OS</Link>
          <PortalsMenu />
          <Link href={OS_ROUTES.pricing} className="osx-nav-link">Pricing</Link>
          <Link href={OS_ROUTES.customers} className="osx-nav-link">Customers</Link>
        </nav>
        <div className="hidden lg:flex items-center gap-2">
          <a href={OS_ROUTES.login} className="osx-nav-link">Log in</a>
          <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-dark osx-btn-sm">Book a demo</Link>
        </div>
        <details className="osx-menu lg:hidden">
          <summary className="osx-btn osx-btn-light osx-btn-sm" aria-label="Menu">Menu</summary>
          <div
            className="absolute right-0 top-[calc(100%+10px)] w-[min(300px,calc(100vw-24px))] rounded-[20px] p-3 flex flex-col gap-1"
            style={{ background: "#fff", border: "1px solid var(--os-line)", boxShadow: "var(--os-shadow-lg)" }}
          >
            <Link href={OS_ROUTES.management} className="osx-menu-item">Management OS</Link>
            <Link href={OS_ROUTES.development} className="osx-menu-item">Development OS</Link>
            {PORTALS.map((p) => (
              <Link key={p.href} href={p.href} className="osx-menu-item text-[14px]" style={{ color: "var(--os-sub)" }}>
                {p.label}
              </Link>
            ))}
            <Link href={OS_ROUTES.pricing} className="osx-menu-item">Pricing</Link>
            <Link href={OS_ROUTES.customers} className="osx-menu-item">Customers</Link>
            <a href={OS_ROUTES.login} className="osx-menu-item">Log in</a>
            <Link href={OS_ROUTES.demo} className="osx-btn osx-btn-dark mt-2">Book a demo</Link>
          </div>
        </details>
      </div>
    </header>
  );
}
