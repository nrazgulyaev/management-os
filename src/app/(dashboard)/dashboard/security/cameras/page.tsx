import { StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { CameraButton, RemoveCameraButton } from "@/components/security/camera-buttons";
import { CAMERA_STATE, makerName } from "@/components/security/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listProjects } from "@/features/projects/services";
import { listSecurityCameraDevices, type SecurityCameraDeviceRow } from "@/features/security/services";
import { listVillas } from "@/features/villas/services";
import { SecurityHead } from "../_parts";

export const metadata = { title: "Cameras" };
export const dynamic = "force-dynamic";

export default async function CamerasPage() {
  const { allowed } = await requireCabinetAccess("security");
  if (!allowed) return <CabinetGate cabinet="Security" />;
  const [cameras, villas, projects, me] = await Promise.all([listSecurityCameraDevices(), listVillas(), listProjects(), getCurrentUserContext()]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.id)).catch((): Record<string, string> => ({}));
  const byId = new Map(villas.map((v) => [v.id, v]));
  const canManage = hasPermission(me, "security.manage");
  const places = {
    villas: villas.map((v) => ({ id: v.id, label: v.name ? `${v.unitCode}, ${v.name}` : `${v.unitCode}, ${v.projectName}` })),
    complexes: projects.map((p) => ({ id: p.id, label: p.name })),
  };
  const add = canManage && <CameraButton {...places} />;
  const on = cameras.filter((c) => c.status !== "archived");
  const groups = [
    { title: "No picture", rows: on.filter((c) => c.status !== "active") },
    { title: "Common areas", rows: on.filter((c) => c.status === "active" && !c.villaId) },
    { title: "Villas", rows: on.filter((c) => c.status === "active" && c.villaId) },
    { title: "Removed", rows: cameras.filter((c) => c.status === "archived") },
  ];
  const row = (c: SecurityCameraDeviceRow) => {
    const state = CAMERA_STATE[c.status] ?? { label: c.status, tone: "quiet" as const };
    const villa = c.villaId ? byId.get(c.villaId) : undefined;
    return (
      <li key={c.id} data-past={c.status === "archived" || undefined}>
        <VillaThumb url={c.villaId ? photos[c.villaId] : undefined} code={c.villaCode ?? "All"} />
        <div className="who">
          <b>{c.name}</b>
          <small>{villa?.name || c.villaCode || c.projectName || "The place is not said"}</small>
        </div>
        <p className="said">
          Looks at: {c.locationLabel}
          {(c.notes || c.provider) && <small>{[makerName(c.provider), c.notes].filter(Boolean).join(". ")}</small>}
        </p>
        <StateDot tone={state.tone}>{state.label}</StateDot>
        <div className="acts">
          {c.externalAppUrl && c.status !== "archived" && (
            <a href={c.externalAppUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
              Watch
            </a>
          )}
          {canManage && <CameraButton {...places} camera={c} />}
          {canManage && c.status !== "archived" && <RemoveCameraButton id={c.id} name={c.name} />}
        </div>
      </li>
    );
  };

  return (
    <div className="work">
      <SecurityHead on="/cameras" title="Cameras" lead="Where each camera hangs and where to watch it. The video opens in the camera's own app." actions={cameras.length > 0 && add} />
      {cameras.length === 0 ? (
        <WorkEmpty photo="project-aerial" title="No cameras on the list" actions={add}>
          Add the cameras of the gates, the parking and the paths, so that a guard finds the right one in a second.
        </WorkEmpty>
      ) : (
        groups.map(
          (g) =>
            g.rows.length > 0 && (
              <WorkCard key={g.title} title={g.title} count={g.rows.length}>
                <ul className="stays alarms cams">{g.rows.map(row)}</ul>
              </WorkCard>
            ),
        )
      )}
    </div>
  );
}
