"use client";

import { useRouter } from "next/navigation";
import { selectCls } from "@/components/admin/form-shell";

/** A list to choose from that opens the page of what was chosen. */
export function PickLink({ label, value, options }: { label: string; value: string; options: { value: string; label: string; href: string }[] }) {
  const router = useRouter();
  return (
    <select aria-label={label} className={`${selectCls} fin-pick`} value={value} onChange={(e) => router.push(options.find((o) => o.value === e.target.value)!.href, { scroll: false })}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
