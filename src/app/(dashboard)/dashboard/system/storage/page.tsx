import { FigureStrip, StateDot, WorkCard } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { SystemHead } from "@/components/system/system-head";
import { folder } from "@/components/system/words";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getStorageBucketHealth } from "@/features/system/storage-health";
import { listBuckets } from "@/features/system/storage-overview";

export const metadata = { title: "Files" };
export const dynamic = "force-dynamic";

export default async function StorageOverviewPage() {
  const { allowed } = await requireCabinetAccess("system");
  if (!allowed) return <CabinetGate cabinet="System" />;
  const health = await getStorageBucketHealth();
  const live = new Map(health.ok ? health.buckets.map((b) => [b.name, b]) : []);
  const state = (name: string) => {
    if (!health.ok) return { label: "Not checked", tone: "quiet" as const, rank: 1 };
    const b = live.get(name);
    if (!b?.exists) return { label: "Missing", tone: "danger" as const, rank: 0 };
    return b.privacyMatches === false ? { label: b.isPublic ? "Open to everyone" : "Closed, should be open", tone: "danger" as const, rank: 0 } : { label: "In order", tone: "ok" as const, rank: 1 };
  };
  const buckets = listBuckets()
    .map((b) => ({ ...b, state: state(b.name) }))
    .sort((a, b) => a.state.rank - b.state.rank);
  const good = buckets.filter((b) => b.state.tone === "ok").length;

  return (
    <div className="work">
      <SystemHead on="/dashboard/system/storage" title="Folders for files" lead="Photos and documents lie in separate folders. Private ones open only through a short-lived link." />
      <FigureStrip
        lead={{ label: "In order", value: health.ok ? `${good} of ${buckets.length}` : "Not checked", share: health.ok ? good / buckets.length : undefined, sub: health.ok ? "checked just now" : "the storage did not answer" }}
        rest={[
          { label: "Missing", value: health.ok ? health.missing.length : "?", tone: health.ok && health.missing.length ? "danger" : undefined },
          { label: "Wrong access", value: health.ok ? health.misconfigured.length : "?", tone: health.ok && health.misconfigured.length ? "danger" : undefined },
          { label: "Private", value: buckets.filter((b) => b.privacy === "private").length, sub: `of ${buckets.length}` },
        ]}
      />
      {!health.ok && (
        <p className="case-none text-danger" role="alert">
          {health.error}
        </p>
      )}
      <WorkCard title="Folders" count={buckets.length}>
        <ul className="stays runs">
          {buckets.map((b) => {
            const [name, text] = folder(b.name, b.usedBy);
            return (
              <li key={b.name}>
                <div className="who">
                  <b>{name}</b>
                  <small>{text}</small>
                </div>
                <div className="said">
                  {b.privacy === "private" ? "Private" : "Open to everyone, only pictures for the site"}
                  <small>{[b.maxSizeMb !== null && `up to ${b.maxSizeMb} MB a file`, b.hasMetadataStrip && "the place of the photo is removed", b.hasCleanupCron && "old files are deleted by themselves"].filter(Boolean).join(", ")}</small>
                </div>
                <StateDot tone={b.state.tone}>{b.state.label}</StateDot>
                <span className="at">{b.name}</span>
              </li>
            );
          })}
        </ul>
      </WorkCard>
    </div>
  );
}
