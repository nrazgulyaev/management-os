"use client";

import { FormButton, Row } from "@/components/finance/finance-form";
import { createTemplateAction, generateFromTemplateAction } from "@/features/documents/app-actions";
import type { TemplateRow } from "@/features/documents/app-services";
import type { Place } from "@/features/documents/places";
import { PlaceFields } from "./place-fields";
import { KIND, SEEN_BY } from "./words";

export function TemplateButtons({ templates, places }: { templates: TemplateRow[]; places: Record<string, Place[]> }) {
  const active = templates.filter((t) => t.isActive);
  const first = active[0];
  return (
    <>
      <FormButton
        label="New template"
        className="btn btn-ghost"
        title="New template"
        description="A text you use again and again. In the text, {{owner_name}} is replaced by the name of the owner."
        submit="Save the template"
        initial={{ name: "", documentType: "contract", description: "", body: "", defaultVisibility: "internal" }}
        save={(v) => createTemplateAction(v as Parameters<typeof createTemplateAction>[0])}
      >
        {(v, set) => (
          <>
            <Row label="Name" wide>
              <input required minLength={2} value={v.name} placeholder="Agreement with an owner" onChange={(e) => set({ name: e.target.value })} />
            </Row>
            <Row label="Kind">
              <select value={v.documentType} onChange={(e) => set({ documentType: e.target.value })}>
                {Object.entries(KIND)
                  .filter(([k]) => k !== "photo")
                  .map(([k, text]) => (
                    <option key={k} value={k}>
                      {text}
                    </option>
                  ))}
              </select>
            </Row>
            <Row label="Who sees it">
              <select value={v.defaultVisibility} onChange={(e) => set({ defaultVisibility: e.target.value })}>
                {Object.entries(SEEN_BY).map(([k, text]) => (
                  <option key={k} value={k}>
                    {text}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="When to use it" wide>
              <input value={v.description} onChange={(e) => set({ description: e.target.value })} />
            </Row>
            <Row label="Text" wide>
              <textarea rows={8} value={v.body} onChange={(e) => set({ body: e.target.value })} />
            </Row>
          </>
        )}
      </FormButton>
      {first && (
        <FormButton
          label="From a template"
          className="btn"
          title="New document from a template"
          submit="Make the document"
          initial={{ templateId: first.id, title: first.name, entityType: "owner", entityId: "" }}
          save={(v) => generateFromTemplateAction(v as Parameters<typeof generateFromTemplateAction>[0])}
        >
          {(v, set) => (
            <>
              <Row label="Template" wide>
                <select
                  value={v.templateId}
                  onChange={(e) => {
                    const t = active.find((x) => x.id === e.target.value)!;
                    set({ templateId: t.id, title: t.name });
                  }}
                >
                  {active.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Name of the document" wide>
                <input required minLength={2} value={v.title} onChange={(e) => set({ title: e.target.value })} />
              </Row>
              <PlaceFields places={places} type={v.entityType} id={v.entityId} onChange={set} />
            </>
          )}
        </FormButton>
      )}
    </>
  );
}
