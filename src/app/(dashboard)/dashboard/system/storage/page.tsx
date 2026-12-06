import Link from "next/link";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { listBuckets } from "@/features/system/storage-overview";
import { getStorageBucketHealth } from "@/features/system/storage-health";
import { requireCabinetAccess } from "@/features/keystone/access";
import { CabinetGate } from "@/components/keystone/cabinet-gate";

export const metadata = { title: "Storage health overview" };
export const dynamic = "force-dynamic";

export default async function StorageOverviewPage() {
  const { allowed } = await requireCabinetAccess("system");
  if (!allowed) return <CabinetGate cabinet="System" />;
  const buckets = listBuckets();
  const health = await getStorageBucketHealth();
  const live = new Map(health.ok ? health.buckets.map((b) => [b.name, b]) : []);

  return (
    <div className="flex flex-col gap-10">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">System</Link> /{" "}
            <span>Storage</span>
          </div>
          <h1>Storage health overview</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Every Supabase Storage bucket the app uses ({buckets.length}), its
            expected privacy, and whether it actually exists in Supabase right
            now.
          </p>
        </div>
      </div>

      <div>
        <div className="label mb-2.5">Bucket inventory</div>
        {health.ok ? (
          <p className="text-[13px] mb-2.5 max-w-[680px]">
            {health.missing.length === 0 && health.misconfigured.length === 0 ? (
              <HandoffBadge tone="ok">
                Live check: all {health.buckets.length} buckets exist
              </HandoffBadge>
            ) : (
              <HandoffBadge tone="danger">
                Live check: {health.missing.length} missing ·{" "}
                {health.misconfigured.length} wrong privacy
              </HandoffBadge>
            )}
          </p>
        ) : (
          <p className="text-[13px] mb-2.5 max-w-[680px]">
            <HandoffBadge tone="warn">Live check unavailable</HandoffBadge>{" "}
            <span className="text-ink-3">{health.error}</span>
          </p>
        )}
        <p className="text-[13px] text-ink-3 mb-2.5 max-w-[680px]">
          Cross-reference with docs/STORAGE-BUCKETS-CHECKLIST.md. The static
          check `npm run check:storage` keeps this list in sync with the docs.
        </p>
        <Table>
          <THead>
            <TR>
              <TH>Bucket</TH>
              <TH>In Supabase</TH>
              <TH>Privacy</TH>
              <TH>Used by</TH>
              <TH>Max size</TH>
              <TH>Cleanup</TH>
              <TH>EXIF strip</TH>
              <TH>Health page</TH>
            </TR>
          </THead>
          <TBody>
            {buckets.map((b) => (
              <TR key={b.name}>
                <TD className="font-mono text-xs">{b.name}</TD>
                <TD>
                  {!health.ok ? (
                    <span className="text-xs text-ink-tertiary">—</span>
                  ) : live.get(b.name)?.exists ? (
                    live.get(b.name)?.privacyMatches === false ? (
                      <HandoffBadge tone="danger">wrong privacy</HandoffBadge>
                    ) : (
                      <HandoffBadge tone="ok">exists</HandoffBadge>
                    )
                  ) : (
                    <HandoffBadge tone="danger">missing</HandoffBadge>
                  )}
                </TD>
                <TD>
                  <HandoffBadge tone={b.privacy === "private" ? "ok" : "warn"}>
                    {b.privacy}
                  </HandoffBadge>
                </TD>
                <TD className="text-xs text-ink-secondary">{b.usedBy}</TD>
                <TD className="text-xs tabular-nums">
                  {b.maxSizeMb !== null ? `${b.maxSizeMb} MiB` : "—"}
                </TD>
                <TD>
                  {b.hasCleanupCron ? (
                    <HandoffBadge tone="ok">cron</HandoffBadge>
                  ) : (
                    <HandoffBadge tone="soft">manual</HandoffBadge>
                  )}
                </TD>
                <TD>
                  {b.hasMetadataStrip ? (
                    <HandoffBadge tone="ok">yes</HandoffBadge>
                  ) : (
                    <HandoffBadge tone="warn">no</HandoffBadge>
                  )}
                </TD>
                <TD>
                  {b.name === "guest-request-attachments" ? (
                    <Link
                      className="text-accent text-xs underline"
                      href="/dashboard/guest-ai/storage"
                    >
                      Open
                    </Link>
                  ) : (
                    <span className="text-xs text-ink-tertiary">
                      —
                    </span>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>

      <div>
        <div className="label mb-2.5">Operator runbook</div>
        <p className="text-[13px] text-ink-3 mb-2.5 max-w-[680px]">
          When a bucket is misconfigured, follow these steps.
        </p>
        <ol className="list-decimal pl-5 text-sm text-ink-secondary space-y-2">
          <li>
            Run{" "}
            <code className="font-mono text-xs bg-canvas-elevated px-1.5 py-0.5 rounded">
              npm run check:storage
            </code>{" "}
            to confirm every bucket constant in code is present in the docs.
          </li>
          <li>
            Visit{" "}
            <Link
              className="text-accent underline"
              href="/dashboard/guest-ai/storage"
            >
              /dashboard/guest-ai/storage
            </Link>{" "}
            for live bucket-exists / signed-URL probes for{" "}
            <code className="font-mono text-xs">guest-request-attachments</code>.
          </li>
          <li>
            For <code className="font-mono text-xs">task-attachments</code>,
            verify in Supabase Studio → Storage that the bucket is{" "}
            <strong>private</strong> and that the RLS policies on{" "}
            <code className="font-mono text-xs">storage.objects</code> only
            allow the service role to read/write.
          </li>
          <li>
            See{" "}
            <Link
              className="text-accent underline"
              href="/dashboard/system/deployment"
            >
              /dashboard/system/deployment
            </Link>{" "}
            for the broader env + production-gate readiness signal.
          </li>
        </ol>
      </div>
    </div>
  );
}
