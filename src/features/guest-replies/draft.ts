import "server-only";

import { sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { callGuestConcierge } from "@/features/guest-ai-concierge/provider";
import { baliDate } from "@/features/availability/villa-availability";
import { draftFacts, threadContext, wifiOf } from "./facts";
import { checkDraft, DRAFT_SYSTEM, draftPrompt, FACT_TOKEN_WIFI, holdsAccess, parseDraft, type DraftFact } from "./draft-pure";

export interface ReplyDraft {
  draft: string;
  language: string;
  sources: Array<{ label: string; text: string; href?: string }>;
  /** What is not known, for the person who reads the draft. */
  missing: string[];
  removed: number;
}
type Ask = typeof callGuestConcierge;

/** A draft for a person. Never sends anything. The caller has checked the permission and the company. */
export async function draftReply(organizationId: string, threadId: string, ask: Ask = callGuestConcierge): Promise<{ ok: true; reply: ReplyDraft } | { ok: false; error: string }> {
  const context = await threadContext(organizationId, threadId);
  if (!context) return { ok: false, error: "This conversation was not found." };
  const talk = rowsOf<{ direction: string; text: string }>(
    await requireDb().execute(sql`
      select direction, left(content_text, 1500) as text from conversation_messages
       where thread_id = ${threadId} and organization_id = ${organizationId} and content_text is not null
         and content_type <> 'system' and channel <> 'internal_note' and status not in ('cancelled', 'failed', 'scheduled')
       order by coalesce(received_at, sent_at, created_at) desc limit 12`),
  ).reverse();
  const last = talk.findLast((m) => m.direction === "inbound");
  if (!last) return { ok: false, error: "The guest has not written anything yet." };
  const today = baliDate();
  const { facts, notes } = await draftFacts(context, last.text, today);
  // What we wrote about codes and passwords stays out of the AI's sight too.
  const quoted = talk.map((m) => (m.direction === "inbound" ? { from: "guest" as const, text: m.text } : { from: "us" as const, text: holdsAccess(m.text) ? "(a message about access, not shown)" : m.text }));
  const answer = await ask(DRAFT_SYSTEM, draftPrompt(facts, quoted));
  if (!answer.ok || !answer.text) return { ok: false, error: "The AI helper is not available right now. Write the reply yourself or use a saved one." };
  const checked = checkDraft(parseDraft(answer.text), facts, context.guestName);
  let draft = checked.text;
  if (draft.includes(FACT_TOKEN_WIFI)) {
    const wifi = context.villa && (await wifiOf(context.villa));
    if (!wifi) return { ok: false, error: "The Wi-Fi password could not be read. Check it in the villa guide." };
    draft = draft.replaceAll(FACT_TOKEN_WIFI, () => wifi.password);
  }
  const show = (f: DraftFact) => ({ label: f.label, text: f.text.replaceAll(FACT_TOKEN_WIFI, "••••").slice(0, 400), href: f.href });
  return { ok: true, reply: { draft, language: checked.language, sources: checked.sources.map(show), missing: [...checked.missing, ...notes], removed: checked.removed } };
}
