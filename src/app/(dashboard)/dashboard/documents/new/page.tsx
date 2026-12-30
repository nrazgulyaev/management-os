import { WorkHead } from "@/components/dashboard/work-page";
import { listDocumentPlaces } from "@/features/documents/places";
import { getAiKnowledgeData } from "../ai-knowledge-queries";
import { DocumentForm } from "./form";

export const metadata = { title: "New document" };
export const dynamic = "force-dynamic";

export default async function NewDocumentPage() {
  const [places, ai] = await Promise.all([listDocumentPlaces(), getAiKnowledgeData().catch(() => ({ envReady: false, agents: [], assignments: [] }))]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/documents", label: "Documents" }} title="New document" lead="Write down what it is and what it is about." />
      <div className="sheet-form work-card">
        <DocumentForm places={places} agents={ai.envReady ? ai.agents.map((a) => ({ id: a.id, name: a.displayName })) : []} />
      </div>
    </div>
  );
}
