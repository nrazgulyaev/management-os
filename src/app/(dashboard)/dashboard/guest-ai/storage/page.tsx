import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { ChatHead } from "@/components/guest-ai/chat-parts";
import { CleanupStaleButton, StripPendingButton, ValidateBucketButton } from "@/components/guest-ai/storage-action-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listFailedMetadata } from "@/features/guest-ai-concierge/attachment-cleanup";
import { getGuestRequestAttachmentStorageHealth, type CheckOutcome } from "@/features/guest-ai-concierge/storage-bucket";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Files from guest chats" };
export const dynamic = "force-dynamic";

const LEAD = "Photos and papers that guests and your team send in chats. Hidden data, such as the place where a photo was taken, is removed first.";

export default async function StorageHealthPage() {
  const { safeList } = await import("@/features/system/db-health");
  const [healthResult, failedResult, ctx] = await Promise.all([
    safeList("guest_ai_storage.health", async () => [await getGuestRequestAttachmentStorageHealth()]),
    safeList("guest_ai_storage.failed_metadata", () => listFailedMetadata(20)),
    getCurrentUserContext(),
  ]);
  const health = healthResult.value[0];
  const failed = failedResult.value;
  if (!health)
    return (
      <div className="work">
        <ChatHead on="/dashboard/guest-ai/storage" title="Files" lead={LEAD} />
        <WorkEmpty title="The files do not answer">Open the page again in a minute.</WorkEmpty>
      </div>
    );

  const canRun = hasPermission(ctx, "guest_ai.handoff.attachments.write");
  const checks: [string, string, CheckOutcome][] = [
    ["Place for files", "Where the files are kept", health.bucketExists],
    ["Closed from strangers", "A file opens only from the chat, for a short time", health.bucketPrivate],
    ["Sending a file", "A guest or your team adds one", health.signedUploadWorks],
    // The probe asks for a file that does not exist, so a plain "no" here is expected.
    ["Opening a file", "Checked for real when the first file is opened", health.signedDownloadWorks === "warning" ? "ok" : health.signedDownloadWorks],
  ];
  const broken = checks.filter(([, , s]) => s === "failed").length;

  return (
    <div className="work">
      <ChatHead on="/dashboard/guest-ai/storage" title="Files" lead={LEAD} />
      <FigureStrip
        lead={{ label: "Files in chats", value: broken ? "Need a look" : health.bucketExists === "ok" ? "All fine" : "Not checked", sub: `checked ${stayMoment(health.checkedAt)}` }}
        rest={[
          { label: "Wait for a check", value: String(health.pendingMetadata), sub: "checked by themselves" },
          { label: "Did not pass", value: String(health.failedMetadata), sub: health.failedMetadata ? "hidden from guests" : "nothing is hidden", tone: health.failedMetadata ? "danger" : undefined },
          { label: "Not finished", value: String(health.pendingAttachments), sub: "uploads on their way" },
        ]}
      />
      {failed.length > 0 && (
        <WorkCard title="Did not pass" count={failed.length} note="The guest does not see these files. Open the request and ask to send them again">
          <ul className="money-lines">
            {failed.map((f) => (
              <li key={f.id}>
                <div>
                  <b>{f.fileName}</b>
                  <small>{[f.metadataError, stayMoment(f.createdAt)].filter(Boolean).join(", ")}</small>
                </div>
                <Link className="btn btn-ghost btn-sm" href={`/dashboard/guest-ai/handoffs/${f.handoffId}`}>
                  Open the request
                </Link>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
      <WorkCard title="How it works now" aside={canRun && <span className="chat-press"><ValidateBucketButton /></span>}>
        <ul className="money-lines">
          {checks.map(([name, note, s]) => (
            <li key={name}>
              <div>
                <b>{name}</b>
                <small>{note}</small>
              </div>
              <StateDot tone={s === "ok" ? "ok" : s === "failed" ? "danger" : s === "warning" ? "warn" : "quiet"}>
                {s === "ok" ? "Works" : s === "failed" ? "Does not work" : s === "warning" ? "Look at it" : "Not checked"}
              </StateDot>
            </li>
          ))}
        </ul>
        {health.notes.length > 0 && (
          <details className="chat-tech">
            <summary>For the person who looks after the system</summary>
            <ul>
              {health.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
        )}
        <div className="chat-press">
          <p className="case-none">Files are checked and unfinished uploads are removed every day. You can do it now.</p>
          {canRun && (
            <>
              <StripPendingButton />
              <CleanupStaleButton />
            </>
          )}
        </div>
      </WorkCard>
    </div>
  );
}
