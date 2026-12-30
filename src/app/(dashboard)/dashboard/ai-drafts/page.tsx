import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AiHead } from "@/components/ai/ai-head";
import { DraftButtons } from "@/components/ai/draft-buttons";
import { requireInternalUser, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { AI_DRAFT_APPROVE_PERMISSION, type AiDraftKind } from "@/lib/ai/drafts/kinds";
import { listAiDrafts, type AiDraftRow } from "@/lib/ai/drafts/review";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Wait for your yes" };
export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { maintenance_ticket: "Repair", thread_reply: "Reply to a message" };
const HURRY: Record<string, string> = { p0: "Dangerous", p1: "Serious", p2: "Medium", p3: "Small" };
const PART: Record<string, string> = { ac: "Air conditioning", pool: "Pool", internet: "Internet", pest: "Insects and pests", structural: "Building", other: "Something else" };
const said = (v: unknown) => (typeof v === "string" && v ? v : null);
const word = (v: string) => PART[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

/** What the draft would do, fact by fact. */
function factsOf({ kind, payload: p }: AiDraftRow): [string, string][] {
  const rows: [string, string | null][] =
    kind === "maintenance_ticket"
      ? [
          ["Villa", said(p.villa)],
          ["What broke", said(p.category) && word(String(p.category))],
          ["How serious", said(p.severity) && (HURRY[String(p.severity)] ?? null)],
        ]
      : [
          ["Conversation", said(p.subject)],
          ["Where", said(p.channel) && word(String(p.channel))],
        ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}

const DONE: Record<string, { label: string; tone: "ok" | "quiet" }> = { approved: { label: "Agreed", tone: "ok" }, rejected: { label: "Refused", tone: "quiet" } };

export default async function AiDraftsPage() {
  const ctx = await requireInternalUser();
  const drafts = await listAiDrafts(await requireOrgId(), { kinds: Object.keys(KIND) }).catch(() => []);
  const open = drafts.filter((d) => d.status === "pending");
  const past = drafts.filter((d) => d.status !== "pending");

  return (
    <div className="work">
      <AiHead on="/dashboard/ai-drafts" title="Wait for your yes" lead="What an assistant wants to do. Nothing is made or sent until you agree." />
      {open.length === 0 && (
        <WorkEmpty photo="villa-courtyard" title={past.length > 0 ? "Everything is answered" : "Nothing waits"}>
          When an assistant connected to Arconique OS proposes a repair or a reply, it appears here first.
        </WorkEmpty>
      )}
      {open.length > 0 && (
        <ul className="ai-drafts">
          {open.map((d) => (
            <li key={d.id} className="work-card">
              <small>
                {KIND[d.kind]}, {stayMoment(d.createdAt)}
              </small>
              <h2>{d.kind === "maintenance_ticket" ? (said(d.payload.title) ?? d.summary) : d.summary}</h2>
              <p data-reply={d.kind === "thread_reply" || undefined}>{said(d.payload.description) ?? said(d.payload.text) ?? ""}</p>
              <dl>
                {factsOf(d).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {hasPermission(ctx, AI_DRAFT_APPROVE_PERMISSION[d.kind as AiDraftKind]) ? (
                <DraftButtons id={d.id} reply={d.kind === "thread_reply" ? (said(d.payload.text) ?? "") : null} />
              ) : (
                <p className="case-none">Your role cannot answer this one.</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <WorkCard title="Answered" count={past.length}>
          <ul className="stays runs">
            {past.map((d) => (
              <li key={d.id}>
                <div className="who">
                  {d.resultEntityType === "maintenance_ticket" && d.resultEntityId ? <Link href={`/dashboard/operations/maintenance/${d.resultEntityId}`}>{KIND[d.kind]}</Link> : <b>{KIND[d.kind]}</b>}
                </div>
                <p className="said one-line">{d.summary}</p>
                <StateDot tone={DONE[d.status]?.tone ?? "quiet"}>{DONE[d.status]?.label ?? "Closed"}</StateDot>
                <span className="at">{stayMoment(d.reviewedAt ?? d.createdAt)}</span>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
