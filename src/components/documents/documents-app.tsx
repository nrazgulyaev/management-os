"use client";

import * as React from "react";
import { StateDot } from "@/components/dashboard/work-page";
import type { DocAppRow } from "@/features/documents/app-services";
import { CATEGORY_ORDER } from "@/features/documents/category-meta";
import { stayDay } from "@/lib/stay-dates";
import { DocumentPane } from "./documents-pane";
import { PLACE, docState, kind, waitsForSign } from "./words";

export type DocWithPlace = DocAppRow & { place: string | null };
export type Reader = { id: string; name: string };
export type Reading = { documentId: string; agentId: string; agentName: string; whole: boolean; state: string; error: string | null };

const SHOW = { all: "All", soon: "Run out", sign: "Wait for a signature", read: "Read by assistants", away: "Put away" } as const;
type Show = keyof typeof SHOW;

const fits: Record<Show, (d: DocWithPlace, read: Set<string>) => boolean> = {
  all: (d) => d.status === "active",
  soon: (d) => d.status === "active" && (d.expired || d.expiringSoon),
  sign: (d) => d.status === "active" && waitsForSign(d),
  read: (d, read) => d.status === "active" && read.has(d.id),
  away: (d) => d.status === "archived",
};

const rank = (d: DocWithPlace) => (d.expired ? 0 : d.expiringSoon ? 1 : 2);
export const fullDay = (iso: string) => `${stayDay(iso.slice(0, 10))} ${iso.slice(0, 4)}`;

export function DocumentsApp({ docs, readers, readings, canRead, initialDocId }: { docs: DocWithPlace[]; readers: Reader[]; readings: Reading[]; canRead: boolean; initialDocId: string | null }) {
  const read = React.useMemo(() => new Set(readings.map((r) => r.documentId)), [readings]);
  const [show, setShow] = React.useState<Show>("all");
  const [type, setType] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [openId, setOpenId] = React.useState(initialDocId);
  const pane = React.useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const list = docs
    .filter((d) => fits[show](d, read) && (!type || d.documentType === type) && (!q || [d.title, kind(d.documentType), d.place, d.fileName].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
  const open = docs.find((d) => d.id === openId) ?? list[0] ?? null;
  const shown = (Object.keys(SHOW) as Show[]).filter((k) => k === "all" || k === show || docs.some((d) => fits[k](d, read)));
  const kinds = CATEGORY_ORDER.filter((c) => docs.some((d) => d.documentType === c));

  return (
    <div className="doc-desk">
      <section className="work-card">
        <div className="doc-tools">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find by name, villa or owner" aria-label="Find a document" />
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Kind">
            <option value="">All kinds</option>
            {kinds.map((c) => (
              <option key={c} value={c}>
                {kind(c)}
              </option>
            ))}
          </select>
        </div>
        {shown.length > 1 && (
          <div className="chat-who doc-show">
            {shown.map((k) => (
              <button key={k} type="button" aria-pressed={k === show} onClick={() => setShow(k)}>
                {SHOW[k]} {docs.filter((d) => fits[k](d, read)).length}
              </button>
            ))}
          </div>
        )}
        {list.length === 0 ? (
          <p className="case-none">Nothing found.</p>
        ) : (
          <ul className="doc-rows">
            {list.map((d) => {
              const state = docState(d);
              return (
                <li key={d.id}>
                  <button
                    type="button"
                    aria-pressed={d.id === open?.id}
                    onClick={() => {
                      setOpenId(d.id);
                      // On a phone the open document stands above the list.
                      if (window.matchMedia("(max-width: 1080px)").matches) pane.current?.scrollIntoView({ block: "start" });
                    }}
                  >
                    <span className="sheet" aria-hidden />
                    <span className="who">
                      <b>{d.title}</b>
                      <small>{[kind(d.documentType), d.place ?? PLACE[d.entityType]].filter(Boolean).join(", ")}</small>
                    </span>
                    <span className="till">
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                      {d.expiresAt && <small>{`Until ${fullDay(d.expiresAt)}`}</small>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div ref={pane} className="doc-open" data-first={openId === null || undefined}>
        {open && <DocumentPane key={open.id} doc={open} readers={readers} readings={readings.filter((r) => r.documentId === open.id)} canRead={canRead} onGone={() => setOpenId(null)} />}
      </div>
    </div>
  );
}
