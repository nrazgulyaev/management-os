import Link from "next/link";

/** "Page not found" inside a product shell, so the menu stays in place. */
export function NotFoundView({ homeHref, homeLabel }: { homeHref: string; homeLabel: string }) {
  return (
    <div className="flex min-h-[55vh] flex-col items-start justify-center gap-4 px-1">
      <h1 className="page-title">This page is not here</h1>
      <p className="m-0 max-w-[52ch] text-[16px] text-ink-secondary">
        The link may be old, or the record belongs to someone else. Nothing was changed.
      </p>
      <Link href={homeHref} className="btn btn-primary">
        {homeLabel}
      </Link>
    </div>
  );
}
