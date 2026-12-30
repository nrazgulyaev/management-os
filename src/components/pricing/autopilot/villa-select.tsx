"use client";

import { usePathname, useRouter } from "next/navigation";

export function CurveVilla({ selected, villas }: { selected: string; villas: { id: string; name: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <label className="villa-pick">
      <span className="sr-only">Villa</span>
      <select value={selected} onChange={(e) => router.replace(`${path}?villa=${e.target.value}`, { scroll: false })}>
        {villas.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}
