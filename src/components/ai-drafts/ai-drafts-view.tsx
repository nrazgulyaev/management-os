import "server-only";

import { listAiDrafts } from "@/lib/ai/drafts/review";
import { AiDraftsList, type DraftView } from "./ai-drafts-client";

const s = (v: unknown) => (v === null || v === undefined || v === "" ? "-" : String(v));

function toView(d: Awaited<ReturnType<typeof listAiDrafts>>[number]): DraftView {
  const p = d.payload;
  const lines: DraftView["lines"] = [];
  if (d.kind === "maintenance_ticket") {
    lines.push(
      { label: "Villa", value: s(p.villa) },
      { label: "Title", value: s(p.title) },
      { label: "Category", value: s(p.category) },
      { label: "Severity", value: s(p.severity) },
      { label: "Description", value: s(p.description) },
    );
  } else if (d.kind === "lead_followup") {
    lines.push(
      { label: "Lead", value: s(p.lead_code) },
      { label: "Task", value: s(p.title) },
      { label: "Due", value: s(p.due_date) },
      { label: "Priority", value: s(p.priority) },
      { label: "Notes", value: s(p.notes) },
    );
  } else if (d.kind === "thread_reply") {
    lines.push({ label: "Conversation", value: s(p.subject) }, { label: "Channel", value: s(p.channel) }, { label: "Reply text", value: s(p.text) });
  }
  return {
    id: d.id,
    kind: d.kind,
    status: d.status,
    summary: d.summary,
    lines,
    createdAt: d.createdAt.slice(0, 16).replace("T", " "),
    reviewedAt: d.reviewedAt,
  };
}

/** Server wrapper: org-scoped list of AI drafts for the given kinds. */
export async function AiDraftsView({ organizationId, kinds }: { organizationId: string; kinds: string[] }) {
  const drafts = await listAiDrafts(organizationId, { kinds }).catch(() => []);
  return <AiDraftsList drafts={drafts.map(toView)} />;
}
