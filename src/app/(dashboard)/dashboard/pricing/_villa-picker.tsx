"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

export function VillaPicker({
  villas,
  selected,
}: {
  villas: { id: string; label: string }[];
  selected: string;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <label className="villa-pick">
      <span className="sr-only">Villa</span>
      <select
        value={selected}
        disabled={pending}
        onChange={(e) =>
          start(() => router.push(`/dashboard/pricing?villa=${e.target.value}`))
        }
      >
        {villas.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
    </label>
  );
}
