"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Camera, ArrowLeft, CheckCircle2 } from "lucide-react";
import {
  queueOfflinePhoto,
  requestBackgroundSync,
  drainPendingPhotos,
} from "@/lib/development/client/offline-queue";
import { PhotoSyncStatus } from "@/components/field/photo-sync-status";
import { errorText } from "@/lib/errors/user-error-pure";

export interface QuickPhotoProject { id: string; name: string }
export interface QuickPhotoUnit { id: string; projectId: string; name: string }
export interface QuickPhotoReport { id: string; projectId: string; label: string }

const LAST_PROJECT_KEY = "arconique:quick-photo:project";

/**
 * Quick-photo capture. A photo always has a destination: the chosen open site
 * report (?reportId=...), or the project photo inbox (project + optional unit
 * and location) where staff file it onto a report or punch item later.
 * Works offline: the photo is queued in IndexedDB and uploaded through the
 * signed-URL pipeline (idempotent on its client id) when the connection returns.
 */
export function QuickPhotoClient({
  projects, units, report, viewerId,
}: { projects: QuickPhotoProject[]; units: QuickPhotoUnit[]; report: QuickPhotoReport | null; viewerId?: string }) {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [projectId, setProjectId] = useState(report?.projectId ?? projects[0]?.id ?? "");
  const [villaId, setVillaId] = useState("");
  const [status, setStatus] = useState<"idle" | "queued" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (report) return;
    const last = typeof window !== "undefined" ? window.localStorage.getItem(LAST_PROJECT_KEY) : null;
    if (last && projects.some((p) => p.id === last)) setProjectId(last);
  }, [projects, report]);

  const projectUnits = units.filter((u) => u.projectId === projectId);

  async function handleSubmit() {
    if (!photoUrl) return;
    if (!report && !projectId) { setError("Choose a project first"); setStatus("error"); return; }
    try {
      const blob = await fetch(photoUrl).then((r) => r.blob());
      await queueOfflinePhoto({
        blob,
        metadata: report
          ? { owner: viewerId, siteReportId: report.id, description, takenAt: new Date().toISOString() }
          : { owner: viewerId, projectId, villaId: villaId || undefined, location: location.trim() || undefined, description, takenAt: new Date().toISOString() },
      });
      if (!report) window.localStorage.setItem(LAST_PROJECT_KEY, projectId);
      await requestBackgroundSync();
      void drainPendingPhotos();
      setStatus("queued");
    } catch (e) {
      setError(errorText(e, "Unknown error"));
      setStatus("error");
    }
  }

  function reset() {
    setPhotoUrl(null); setDescription(""); setLocation(""); setStatus("idle"); setError(null);
  }

  return (
    <div className="min-h-screen bg-canvas px-4 py-6 max-w-md mx-auto">
      <div className="flex items-center gap-3 rounded-[14px] bg-accent px-4 py-3 text-white mb-5">
        <Link href="/development-os/cabinets/site-supervisor" className="inline-flex items-center gap-1 text-[13px] text-white/75 hover:text-white">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
          Back
        </Link>
        <span className="ml-auto mono text-[10.5px] tracking-[0.14em] text-amber">Quick photo</span>
      </div>

      <h1 className="display text-[26px] font-medium mb-1">Capture site photo</h1>
      <p className="text-[13px] text-ink-3 mb-4">
        {report ? <>Goes to site report <strong>{report.label}</strong>.</> : <>Goes to the project photo inbox, where it can be filed onto a site report or punch item.</>}{" "}
        Works offline; it uploads when the connection returns.
      </p>

      <div className="mb-4"><PhotoSyncStatus drive /></div>

      {!report && projects.length === 0 && (
        <p className="text-[13px] text-danger mb-4">No projects yet. Create a project before capturing photos.</p>
      )}

      {!report && projects.length > 0 && (
        <div className="space-y-2 mb-4">
          <select className="select w-full" value={projectId} onChange={(e) => { setProjectId(e.target.value); setVillaId(""); }} aria-label="Project">
            {projects.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
          <select className="select w-full" value={villaId} onChange={(e) => setVillaId(e.target.value)} aria-label="Unit">
            <option value="">No specific unit</option>
            {projectUnits.map((u) => (<option key={u.id} value={u.id}>{u.name}</option>))}
          </select>
          <input className="input w-full" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location on site (optional), e.g. pool deck" maxLength={200} />
        </div>
      )}

      {!photoUrl && (
        <label className="flex min-h-[220px] flex-col items-center justify-center cursor-pointer rounded-[14px] border-2 border-dashed border-line-2 bg-bg-2 hover:border-amber">
          <Camera className="w-10 h-10 text-amber mb-2.5" strokeWidth={1.5} />
          <span className="text-[13px] font-medium text-ink">Tap to take photo</span>
          <span className="mono mt-1 text-[10px] tracking-[0.12em] text-ink-4 uppercase">camera · environment</span>
          <input
            type="file" accept="image/*" capture="environment" className="sr-only"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) { setPhotoUrl(URL.createObjectURL(f)); setStatus("idle"); setError(null); } }}
          />
        </label>
      )}

      {photoUrl && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- blob: URL preview */}
          <img src={photoUrl} alt="captured" className="w-full rounded-[14px] border border-line-2 mb-4" />
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Caption (optional)…" rows={3} maxLength={500} className="textarea mb-4" />
          <button type="button" onClick={handleSubmit} disabled={status === "queued" || (!report && !projectId)} className="btn btn-amber w-full min-h-[48px]">
            {status === "queued" ? "Queued" : "Submit photo"}
          </button>
          {status === "queued" && (
            <>
              <p className="text-[13px] text-success mt-3 inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                Saved on this device. The status bar above shows when it has uploaded.
              </p>
              <button type="button" onClick={reset} className="btn btn-secondary w-full min-h-[44px] mt-3">Take another</button>
            </>
          )}
          {error && <p className="text-[13px] text-danger mt-3" role="alert">{error}</p>}
        </>
      )}
      {!report && (
        <p className="text-[12px] text-ink-3 mt-6">
          <Link href="/development-os/site-reports/photo-inbox" className="underline">Open the photo inbox</Link>
        </p>
      )}
    </div>
  );
}
