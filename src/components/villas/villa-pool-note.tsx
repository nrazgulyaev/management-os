import type * as React from "react";
import Link from "next/link";
import { poolSentence, type VillaPool } from "@/features/villa-pools/pure";

/** What decides how a villa's income is shared: its rental pool, never a field of the form. Leave `pool` out while it is not known. */
export function VillaPoolNote({ pool, children }: { pool?: VillaPool | null; children?: React.ReactNode }) {
  return (
    <p className="pool-note">
      {children}
      {poolSentence(pool)} A complex can have several pools, for example one for 2-bedroom and one for 3-bedroom villas.{" "}
      <Link href="/dashboard/finance/pools" target="_blank">
        {pool ? "Open the rental pools" : "Create a pool or add the villa to one"}
      </Link>
    </p>
  );
}
