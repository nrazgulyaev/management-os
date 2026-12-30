"use client";

import { Row } from "@/components/finance/finance-form";
import type { Place } from "@/features/documents/places";
import { PLACE } from "./words";

/** Two lists: what the document is about, and which one exactly. */
export function PlaceFields({ places, type, id, onChange }: { places: Record<string, Place[]>; type: string; id: string; onChange: (v: { entityType: string; entityId: string }) => void }) {
  return (
    <>
      <Row label="It is about">
        <select value={type} onChange={(e) => onChange({ entityType: e.target.value, entityId: "" })}>
          {Object.keys(places).map((k) => (
            <option key={k} value={k}>
              {PLACE[k]}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Which one">
        <select required value={id} onChange={(e) => onChange({ entityType: type, entityId: e.target.value })}>
          <option value="">{places[type]?.length ? "Choose" : "Nothing to choose yet"}</option>
          {places[type]?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Row>
    </>
  );
}
