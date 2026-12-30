"use client";

import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import type { ActionResult } from "@/features/projects/actions";
import { archiveSecurityCameraDeviceAction, createSecurityCameraDeviceAction, updateSecurityCameraDeviceAction } from "@/features/security/actions";
import type { SecurityCameraDeviceRow } from "@/features/security/services";
import { CAMERA_MAKERS, CAMERA_STATE } from "./words";

async function send(act: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>, values: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

interface Place {
  id: string;
  label: string;
}

export function CameraButton({ villas, complexes, camera }: { villas: Place[]; complexes: Place[]; camera?: SecurityCameraDeviceRow }) {
  return (
    <FormButton
      label={camera ? "Edit" : "Add a camera"}
      className={camera ? "btn btn-ghost btn-sm" : undefined}
      title={camera ? camera.name : "Add a camera"}
      description="We keep the link to the camera's own app. The video itself never comes here."
      submit="Save"
      size="lg"
      initial={{
        name: camera?.name ?? "",
        locationLabel: camera?.locationLabel ?? "",
        at: camera?.villaId ? `v:${camera.villaId}` : camera?.projectId ? `p:${camera.projectId}` : "",
        provider: camera?.provider ?? "",
        externalAppUrl: camera?.externalAppUrl ?? "",
        status: camera?.status ?? "active",
        notes: camera?.notes ?? "",
      }}
      save={({ at, ...v }) =>
        send(camera ? updateSecurityCameraDeviceAction : createSecurityCameraDeviceAction, {
          ...v,
          projectId: at.startsWith("p:") ? at.slice(2) : "",
          villaId: at.startsWith("v:") ? at.slice(2) : "",
          ...(camera ? { id: camera.id, accessRole: camera.accessRole ?? "" } : {}),
        })
      }
    >
      {(v, set) => (
        <>
          <Row label="Name">
            <input required minLength={2} maxLength={160} className={inputCls} placeholder="Gate camera" value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="What it looks at">
            <input required minLength={2} maxLength={160} className={inputCls} placeholder="Front gate" value={v.locationLabel} onChange={(e) => set({ locationLabel: e.target.value })} />
          </Row>
          <Row label="Where it hangs">
            <select className={selectCls} value={v.at} onChange={(e) => set({ at: e.target.value })}>
              <option value="">Not said</option>
              <optgroup label="Common area of a complex">
                {complexes.map((p) => (
                  <option key={p.id} value={`p:${p.id}`}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Villa">
                {villas.map((x) => (
                  <option key={x.id} value={`v:${x.id}`}>
                    {x.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </Row>
          <Row label="Maker">
            <select className={selectCls} value={v.provider} onChange={(e) => set({ provider: e.target.value })}>
              <option value="">Not said</option>
              {v.provider && !CAMERA_MAKERS[v.provider] && <option value={v.provider}>{v.provider}</option>}
              {Object.entries(CAMERA_MAKERS).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Link to the camera's app" wide={!camera}>
            <input type="url" maxLength={500} className={inputCls} placeholder="https://" value={v.externalAppUrl} onChange={(e) => set({ externalAppUrl: e.target.value })} />
          </Row>
          {camera && (
            <Row label="How it is now">
              <select className={selectCls} value={v.status} onChange={(e) => set({ status: e.target.value })}>
                {Object.entries(CAMERA_STATE).map(([key, s]) => (
                  <option key={key} value={key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Row label="Note for the team" wide>
            <textarea rows={2} maxLength={1000} className={textareaCls} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export const RemoveCameraButton = ({ id, name }: { id: string; name: string }) => (
  <ActButton label="Remove" busyLabel="Removing…" sure={`Remove ${name} from the list? The camera itself keeps working.`} act={() => send(archiveSecurityCameraDeviceAction, { id })} />
);
