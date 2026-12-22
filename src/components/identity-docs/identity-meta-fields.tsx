"use client";

import { useEffect, useState } from "react";
import {
  IDENTITY_DOC_TYPE_LABEL,
  countryOptions,
  type IdentityDocType,
} from "@/lib/identity-docs/rules";

export interface IdentityMetaValue {
  docType: string;
  country: string;
  expiryDate: string;
  documentNumber: string;
}

export const EMPTY_IDENTITY_META = (docType: string): IdentityMetaValue => ({
  docType,
  country: "",
  expiryDate: "",
  documentNumber: "",
});

const cls =
  "h-9 w-full rounded-sm border border-line-soft bg-surface px-2.5 text-xs text-ink focus:outline-none focus:border-line-strong";

/** Document type / issuing country / expiry / optional number (stored masked). */
export function IdentityMetaFields({
  value,
  onChange,
  docTypes,
  disabled,
}: {
  value: IdentityMetaValue;
  onChange: (v: IdentityMetaValue) => void;
  docTypes: IdentityDocType[];
  disabled?: boolean;
}) {
  // Filled after mount: Intl country names and sort order differ between the
  // server and the browser, so rendering them on the server breaks hydration.
  const [countries, setCountries] = useState<ReturnType<typeof countryOptions>>([]);
  useEffect(() => setCountries(countryOptions()), []);
  const set = (patch: Partial<IdentityMetaValue>) => onChange({ ...value, ...patch });
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-[11px] text-ink-3">
        Document type
        <select
          className={cls}
          value={value.docType}
          disabled={disabled}
          onChange={(e) => set({ docType: e.target.value })}
        >
          {docTypes.map((t) => (
            <option key={t} value={t}>
              {IDENTITY_DOC_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-ink-3">
        Issuing country
        <select
          className={cls}
          value={value.country}
          disabled={disabled}
          onChange={(e) => set({ country: e.target.value })}
        >
          <option value="">Select…</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-ink-3">
        Expiry date{value.docType === "ktp" ? " (leave empty if lifetime)" : ""}
        <input
          type="date"
          className={cls}
          value={value.expiryDate}
          disabled={disabled}
          onChange={(e) => set({ expiryDate: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-ink-3">
        Document number (optional - only the last 4 characters are kept)
        <input
          type="text"
          autoComplete="off"
          className={cls}
          value={value.documentNumber}
          disabled={disabled}
          maxLength={40}
          onChange={(e) => set({ documentNumber: e.target.value })}
        />
      </label>
    </div>
  );
}

export function metaPayload(v: IdentityMetaValue) {
  return {
    docType: v.docType,
    country: v.country || null,
    expiryDate: v.expiryDate || null,
    documentNumber: v.documentNumber || null,
  };
}
