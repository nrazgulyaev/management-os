import Link from "next/link";
import { Wifi } from "lucide-react";
import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { RemoveButton, RestoreWifiButton, WifiButton } from "@/components/villa-guides/guide-forms";
import { listWifiAdmin } from "@/features/villa-guides/services";
import { GuideHead, HOME, loadGuidePlaces } from "../_parts";

export const metadata = { title: "Wi-Fi for guests" };
export const dynamic = "force-dynamic";

export default async function GuideWifiPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const [{ add }, { places, canWrite }, all] = await Promise.all([searchParams, loadGuidePlaces(), listWifiAdmin()]);
  const rows = all.filter((r) => r.status === "active");
  const removed = all.filter((r) => r.status !== "active");
  const open = all.filter((r) => r.hasLegacyPlaintext).length;
  const labelOf = (r: (typeof all)[number]) => places.villas.find((v) => v.id === r.villaId)?.label ?? places.complexes.find((p) => p.id === r.projectId)?.label ?? "No villa";
  return (
    <div className="work">
      <GuideHead on="/wifi" title="Wi-Fi for guests" lead="Guests see the network at once and the password after they confirm who they are. We never show a saved password here." actions={canWrite && <WifiButton places={places} startOpen={add === "1"} />} />
      {open > 0 && (
        <div className="guide-alert" role="status">
          <p>
            <b>{open === 1 ? "One password is" : `${open} passwords are`} stored as plain text.</b> Encrypt {open === 1 ? "it" : "them"}, it takes a second and nothing changes for guests.
          </p>
          <Link href={`${HOME}/security/wifi-migration`} className="btn btn-primary">
            Encrypt passwords
          </Link>
        </div>
      )}
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="No networks yet">
          Add the network of each villa. It is the first thing guests ask for.
        </WorkEmpty>
      ) : (
        <WorkCard title="Networks" count={rows.length}>
          <ul className="stays nets">
            {rows.map((r) => (
              <li key={r.id}>
                <i className="face" aria-hidden>
                  <Wifi />
                </i>
                <div className="who">
                  <b>{r.networkName}</b>
                  {r.instructionsMd && <small>{r.instructionsMd}</small>}
                </div>
                <span className="for">
                  {labelOf(r)}
                  <small>{r.villaId ? "Only this villa" : "Every villa of the complex"}</small>
                </span>
                {r.hasCiphertext ? <StateDot tone="ok">Password is encrypted</StateDot> : r.hasLegacyPlaintext ? <StateDot tone="danger">Password is not encrypted</StateDot> : <StateDot tone="warn">No password saved</StateDot>}
                {canWrite && (
                  <span className="acts">
                    <WifiButton places={places} wifi={{ id: r.id, networkName: r.networkName, instructionsMd: r.instructionsMd, hasPassword: r.hasCiphertext || r.hasLegacyPlaintext }} />
                    <RemoveButton kind="wifi" id={r.id} name={r.networkName} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
      {removed.length > 0 && (
        <WorkCard title="Removed" count={removed.length} note="Guests do not see these">
          <ul className="money-lines">
            {removed.map((r) => (
              <li key={r.id}>
                <div>
                  <b>{r.networkName}</b>
                  <small>{labelOf(r)}</small>
                </div>
                {canWrite && <RestoreWifiButton id={r.id} />}
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
