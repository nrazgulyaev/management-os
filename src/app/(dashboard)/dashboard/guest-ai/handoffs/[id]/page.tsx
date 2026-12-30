import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CHATS } from "@/components/guest-ai/chat-parts";
import { AcknowledgeHandoffButton, ResolveHandoffButton } from "@/components/guest-ai/handoff-actions-buttons";
import { RealtimeHandoffAdminClient } from "@/components/guest-ai/realtime-handoff-admin-client";
import { StaffReplyForm } from "@/components/guest-ai/staff-reply-form";
import { askSaid, askState, FILE_STATE, isOpen, PRIORITY, tookSaid } from "@/components/guest-ai/words";
import { requireOrgId } from "@/features/auth/require-org";
import { hasPermission } from "@/features/auth/permission-matrix";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { formatBytes } from "@/features/guest-ai-concierge/attachments-pure";
import { listAdminAttachmentsForHandoff } from "@/features/guest-ai-concierge/attachments-services";
import { getHandoffDetail } from "@/features/guest-ai-concierge/handoff-services";
import { listReadReceiptsForHandoff, recordStaffReadReceipts, replySeenByGuest } from "@/features/guest-ai-concierge/read-receipts-services";
import { listAdminRepliesForHandoff, markStaffReadAt } from "@/features/guest-ai-concierge/replies-services";
import { humanize } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Guest's request" };
export const dynamic = "force-dynamic";

const since = (from: Date, to: Date | null) => (to ? tookSaid((to.getTime() - from.getTime()) / 1000) : "Not yet");

export default async function HandoffDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const detail = await getHandoffDetail(id);
  if (!detail) notFound();
  const { handoff, serviceRequest } = detail;
  const ctx = await getCurrentUserContext();
  const canSeeNotes = hasPermission(ctx, "guest_ai.handoff.notes.read");
  const canManage = hasPermission(ctx, "guest_ai.handoff.manage");
  // Notes for the team never reach the page of someone who may not read them.
  const replies = (await listAdminRepliesForHandoff(id)).filter((r) => canSeeNotes || r.visibility !== "internal_only");
  if (handoff.staffUnreadCount && handoff.staffUnreadCount > 0) await markStaffReadAt({ handoffId: id, organizationId });
  await recordStaffReadReceipts({ handoffId: id, appUserId: ctx.appUser?.id ?? null });
  const [receipts, allFiles] = await Promise.all([listReadReceiptsForHandoff(id), listAdminAttachmentsForHandoff(id)]);
  const files = allFiles.filter((a) => a.uploadStatus === "uploaded" && (canSeeNotes || a.visibility !== "internal_only"));

  const before = parseSnapshot(handoff.lastMessagesJson);
  const state = askState(handoff);
  const open = isOpen(handoff.status);
  const taken = handoff.status === "acknowledged";
  const name = handoff.guestName ?? "Guest without a name";

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href={CHATS}>Concierge</Link>
        <Link href="/dashboard/guest-ai/handoffs">Asked for us</Link>
        <span>{name}</span>
      </nav>
      <section className="case">
        <div className="body">
          <div className="top">
            <div>
              <h1>{name}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>{askSaid(handoff.handoffType)}</b>
              <span>{stayMoment(handoff.createdAt)}</span>
            </div>
          </div>
          <p className="chat-ask">{handoff.guestSummary}</p>
          <dl className="case-facts">
            <div>
              <dt>Villa</dt>
              <dd>{handoff.villaCode ?? "Not known"}</dd>
            </div>
            <div>
              <dt>Booking</dt>
              <dd>{handoff.bookingId ? <Link href={`/dashboard/bookings/${handoff.bookingId}`}>{handoff.bookingCode ?? "Open"}</Link> : "Not known"}</dd>
            </div>
            <div>
              <dt>How important</dt>
              <dd>{PRIORITY[handoff.priority] ?? humanize(handoff.priority)}</dd>
            </div>
            <div>
              <dt>Whole chat</dt>
              <dd>
                <Link href={`/dashboard/guest-ai/sessions/${handoff.guestAiConciergeSessionId}`}>Read it</Link>
              </dd>
            </div>
          </dl>
          {canManage && open && (
            <div className="acts">
              {!taken && <AcknowledgeHandoffButton id={handoff.id} />}
              <ResolveHandoffButton id={handoff.id} primary={taken} />
            </div>
          )}
        </div>
      </section>

      <div className="chat-page">
        <WorkCard title="Conversation" aside={<RealtimeHandoffAdminClient handoffId={handoff.id} />}>
          {before.length + replies.length === 0 ? (
            <p className="case-none">The guest asked for a person right away. Write the first answer below.</p>
          ) : (
            <ol className="talk">
              {before.map((m, n) => (
                <li key={n} data-them={m.role === "user" || undefined}>
                  <small>
                    <b>{m.role === "user" ? name : "Assistant"}</b>
                  </small>
                  <p>{m.content}</p>
                </li>
              ))}
              <li data-note>{name} asked for us, {stayMoment(handoff.createdAt)}</li>
              {replies.map((r) => {
                const inside = r.visibility === "internal_only";
                const mine = files.filter((f) => f.replyId === r.id);
                if (r.authorType === "system")
                  return (
                    <li key={r.id} data-note>
                      {r.bodyRedacted}
                    </li>
                  );
                return (
                  <li key={r.id} data-them={r.authorType === "guest" || undefined} data-inside={inside || undefined}>
                    <small>
                      <b>{r.authorType === "guest" ? name : (r.authorName ?? "Our team")}</b> {stayMoment(r.createdAt)}
                    </small>
                    <p>{inside ? r.body : r.bodyRedacted}</p>
                    {mine.length > 0 && (
                      <ul className="chat-files">
                        {mine.map((f) => (
                          <li key={f.id}>
                            {f.signedUrl && ["stripped", "not_required", "warning"].includes(f.metadataStatus) ? (
                              <a href={f.signedUrl} target="_blank" rel="noreferrer">
                                {f.fileName}
                              </a>
                            ) : (
                              <b>{f.fileName}</b>
                            )}
                            <small>
                              {formatBytes(Number(f.processedSizeBytes ?? f.sizeBytes))}, {(FILE_STATE[f.metadataStatus] ?? humanize(f.metadataStatus)).toLowerCase()}
                            </small>
                          </li>
                        ))}
                      </ul>
                    )}
                    {inside ? (
                      <small className="after">Note for the team, the guest does not see it</small>
                    ) : (
                      r.authorType === "staff" && <small className="after">{replySeenByGuest(r.id, receipts) ? "The guest has read it" : "Not read yet"}</small>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {canManage &&
            (handoff.status === "cancelled" ? (
              <p className="case-none">The guest took this request back, so it takes no more replies.</p>
            ) : (
              <StaffReplyForm handoffId={handoff.id} canAttach={hasPermission(ctx, "guest_ai.handoff.attachments.write")} />
            ))}
        </WorkCard>
        <div className="chat-side">
          <WorkCard title="How fast we were">
            <dl className="case-facts chat-facts">
              <div>
                <dt>Somebody took it</dt>
                <dd>{since(handoff.createdAt, handoff.acknowledgedAt)}</dd>
              </div>
              <div>
                <dt>First answer</dt>
                <dd>{since(handoff.createdAt, handoff.firstStaffReplyAt)}</dd>
              </div>
              <div>
                <dt>Done</dt>
                <dd>{since(handoff.createdAt, handoff.resolvedAt)}</dd>
              </div>
            </dl>
          </WorkCard>
          <WorkCard title="Job for the team">
            {serviceRequest ? (
              <ul className="chat-asks">
                <li>
                  <b>{serviceRequest.title}</b>
                  <small>
                    {serviceRequest.requestCode}, {humanize(serviceRequest.status).toLowerCase()}
                  </small>
                  <Link href="/dashboard/operations">Open operations</Link>
                </li>
              </ul>
            ) : (
              <p className="case-none">No job was made from this request.</p>
            )}
          </WorkCard>
        </div>
      </div>
    </div>
  );
}

function parseSnapshot(value: unknown): { role: "user" | "assistant"; content: string }[] {
  if (!Array.isArray(value)) return [];
  return value.filter((m) => m && typeof m === "object" && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
}
