"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Client-side replacement for a server redirect(), with a link as fallback. */
export function ReplaceRoute({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return (
    <p className="text-sm text-ink-3">
      Opening… <Link href={href} className="underline">Continue</Link>
    </p>
  );
}
