import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { DocumentAddButton } from "@/components/documents/document-add-button";
import { DocumentsApp } from "@/components/documents/documents-app";
import { TemplateButtons } from "@/components/documents/template-buttons";
import { waitsForSign } from "@/components/documents/words";
import { listDocsForApp, listTemplates } from "@/features/documents/app-services";
import { listDocumentPlaces } from "@/features/documents/places";
import { getAiKnowledgeData } from "./ai-knowledge-queries";

export const metadata = { title: "Documents" };
export const dynamic = "force-dynamic";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  const [{ doc }, rows, templates, places, ai] = await Promise.all([
    searchParams,
    listDocsForApp(),
    listTemplates(),
    listDocumentPlaces(),
    getAiKnowledgeData().catch(() => ({ envReady: false, agents: [], assignments: [] })),
  ]);
  const names = new Map(Object.values(places).flatMap((list) => list.map((p) => [p.id, p.label] as const)));
  const docs = rows.map((d) => ({ ...d, place: names.get(d.entityId) ?? null }));
  const active = docs.filter((d) => d.status === "active");
  const [gone, soon, sign] = [active.filter((d) => d.expired).length, active.filter((d) => d.expiringSoon).length, active.filter(waitsForSign).length];
  const readers = ai.agents.map((a) => ({ id: a.id, name: a.displayName }));
  // While reading is paused, the choice of an assistant would do nothing.
  const add = <DocumentAddButton places={places} agents={ai.envReady ? readers : []} />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Documents"
        lead="Agreements, permits, insurance and papers of the villas. We say in advance which of them run out."
        actions={
          <>
            <TemplateButtons templates={templates} places={places} />
            {docs.length > 0 && add}
          </>
        }
      />
      <DbStatusNotice />
      {docs.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No documents yet" actions={add}>
          Write down the first agreement or permit. When its date comes close, you see it here and on the home page.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "In order", value: `${active.length - gone - soon} of ${active.length}`, share: active.length ? (active.length - gone - soon) / active.length : 0, sub: gone + soon ? "the rest need new dates" : "nothing runs out this month" }}
            rest={[
              { label: "Ran out", value: gone, sub: gone ? "renew them now" : "none", tone: gone ? "danger" : undefined },
              { label: "Run out within 30 days", value: soon, tone: soon ? "warn" : undefined },
              { label: "Wait for a signature", value: sign, tone: sign ? "warn" : undefined },
            ]}
          />
          <DocumentsApp
            docs={docs}
            readers={readers}
            readings={ai.assignments.map((a) => ({ documentId: a.documentId, agentId: a.agentId, agentName: a.agentName, whole: a.mode === "file", state: a.processingStatus, error: a.processingError }))}
            canRead={ai.envReady}
            initialDocId={docs.some((d) => d.id === doc) ? doc! : null}
          />
        </>
      )}
    </div>
  );
}
