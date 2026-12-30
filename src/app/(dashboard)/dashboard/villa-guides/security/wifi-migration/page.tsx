import Link from "next/link";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { ProtectWifiButton } from "@/components/villa-guides/protect-wifi";
import { isStayLinkKmsConfigured } from "@/lib/env";
import { listPendingWifiMigrations, listWifiMigrationEvents, summarizeWifiMigration } from "@/features/villa-guides/wifi-migration-services";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, loadGuidePlaces } from "../../_parts";

export const metadata = { title: "Wi-Fi passwords" };
export const dynamic = "force-dynamic";

export default async function WifiPasswordsPage() {
  const [counts, events, pending, { places }] = await Promise.all([summarizeWifiMigration(), listWifiMigrationEvents(50), listPendingWifiMigrations(), loadGuidePlaces()]);
  const ready = isStayLinkKmsConfigured();
  const total = counts.totalCredentials;
  const safe = total - pending.length;
  const where = (r: { villaId: string | null; projectId: string | null }) => places.villas.find((v) => v.id === r.villaId)?.label ?? places.complexes.find((p) => p.id === r.projectId)?.label ?? "No villa";
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: `${HOME}/wifi`, label: "Wi-Fi for guests" }}
        title="Wi-Fi passwords"
        lead="Passwords added long ago may still be stored as plain text. New ones are always encrypted."
        actions={pending.length > 0 && ready && <ProtectWifiButton />}
      />
      {!ready && (
        <div className="guide-alert" role="status">
          <p>
            <b>The encryption key is not set.</b> Ask your administrator to set it in the settings of the server, then come back here.
          </p>
        </div>
      )}
      <FigureStrip
        lead={{ label: "Encrypted passwords", value: `${safe} of ${total}`, share: total ? safe / total : 1, sub: pending.length === 0 ? "Nothing to do here" : `${pending.length} still to encrypt` }}
        rest={[{ label: "Encrypted in the last 30 days", value: String(counts.migratedLast30Days) }, { label: "Networks without a password", value: String(counts.neverHadPasswordCount) }]}
      />
      {(pending.length > 0 || events.length > 0) && (
        <div className="work-pair" data-single={pending.length === 0 || events.length === 0 || undefined}>
          {pending.length > 0 && (
            <WorkCard title="Still to encrypt" count={pending.length}>
              <ul className="money-lines">
                {pending.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.networkName}</b>
                      <small>{where(r)}</small>
                    </div>
                    <span>{r.hasDisplayPlaintext ? "Plain text" : "Old encryption"}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
          {events.length > 0 && (
            <WorkCard title="What was done" note="The last 50 passwords">
              <ul className="money-lines">
                {events.map((e) => (
                  <li key={e.id}>
                    <div>
                      <b>{where(e)}</b>
                      <small>Encrypted</small>
                    </div>
                    <span>{stayMoment(e.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </div>
      )}
      {pending.length === 0 && (
        <p className="case-none">
          Every password is encrypted. <Link href={`${HOME}/wifi`}>Back to the networks</Link>
        </p>
      )}
    </div>
  );
}
