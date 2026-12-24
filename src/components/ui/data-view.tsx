import * as React from "react";
import { humanize, showMoment } from "@/lib/display";

/** Reads a stored object as a list of names and values instead of raw code. */
export function DataView({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return <span className="text-ink-3">Not set</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-ink-3">None</span>;
    if (value.every((v) => v === null || typeof v !== "object")) return <>{value.map(plain).join(", ")}</>;
    return (
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {value.map((v, i) => (
          <li key={i} className={i ? "border-t border-line pt-3" : undefined}><DataView value={v} /></li>
        ))}
      </ol>
    );
  }
  if (typeof value !== "object") return <>{plain(value)}</>;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return <span className="text-ink-3">None</span>;
  return (
    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(120px,200px)_1fr]">
      {entries.map(([key, v]) => (
        <React.Fragment key={key}>
          <dt className="text-ink-3">{label(key)}</dt>
          <dd className="m-0 min-w-0 text-ink [overflow-wrap:anywhere]">
            {isMinor(key, v) ? (Number(v) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }) : <DataView value={v} />}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

const isMinor = (key: string, v: unknown) =>
  /(_minor|Minor)$/.test(key) && v !== null && v !== "" && typeof v !== "object" && Number.isFinite(Number(v));

function label(key: string): string {
  const words = key.replace(/(_minor|Minor)$/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  return humanize(words).replace(/\bid\b/i, "ID");
}

function plain(v: unknown): string {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v !== "string") return String(v ?? "");
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) return String(showMoment(v));
  return /^[a-z]+(_[a-z]+)+$/.test(v) ? humanize(v) : v;
}
