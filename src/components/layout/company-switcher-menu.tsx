"use client";

import { useState, useTransition } from "react";
import { switchOrganizationAction } from "@/features/auth/switch-org-actions";

/** Absolute URL on the right product subdomain in production. */
function hrefFor(path: string): string {
  const host = window.location.host;
  const target = path.startsWith("/development-os") ? "development" : "management";
  for (const sub of ["management", "development"]) {
    if (host.startsWith(`${sub}.`)) {
      return `${window.location.protocol}//${host.replace(`${sub}.`, `${target}.`)}${path}`;
    }
  }
  return path;
}

export function CompanySwitcherMenu({
  options,
  activeId,
}: {
  options: Array<{ id: string; name: string }>;
  activeId: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="flex items-center gap-2 text-[12px]" title={error ?? "Switch company"}>
      <span className="text-ink-3 hidden md:inline">Company</span>
      <select
        aria-label="Switch company"
        className="rounded border border-line-soft bg-canvas px-2 py-1 text-[12px] max-w-[220px]"
        value={activeId ?? ""}
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          setError(null);
          startTransition(async () => {
            const res = await switchOrganizationAction(id);
            if (!res.ok) {
              setError(res.error);
              return;
            }
            window.location.assign(hrefFor(res.href));
          });
        }}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
