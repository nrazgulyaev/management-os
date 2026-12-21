"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/admin/form-shell";
import {
  removeBrandingLogoAction,
  saveBrandingAction,
  uploadBrandingLogoAction,
} from "@/features/branding/branding-actions";
import {
  accentCssVars,
  contrastRatio,
  ensureAccessibleAccent,
  footerLines,
  normalizeHex,
  brandFromRow,
  type BrandRow,
} from "@/lib/branding/branding-pure";

/**
 * White-label settings form (shared by Mgmt + Dev OS). Saves via server actions
 * that take the org from the session; `canEdit` only controls the UI — the
 * actions re-check `branding.manage` on the server.
 */
export function BrandingForm({ initial, canEdit }: { initial: BrandRow; canEdit: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({
    displayName: initial.displayName ?? "",
    accentHex: initial.accentHex ?? "",
    supportEmail: initial.supportEmail ?? "",
    supportPhone: initial.supportPhone ?? "",
    legalName: initial.legalName ?? "",
    showPoweredBy: initial.showPoweredBy,
  });
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const set = (k: keyof typeof v, val: string | boolean) => setV((p) => ({ ...p, [k]: val }));

  const accent = ensureAccessibleAccent(v.accentHex);
  const typed = normalizeHex(v.accentHex);
  const preview = brandFromRow({
    ...initial,
    displayName: v.displayName,
    accentHex: v.accentHex,
    supportEmail: v.supportEmail,
    supportPhone: v.supportPhone,
    legalName: v.legalName,
    showPoweredBy: v.showPoweredBy,
  });
  const vars = accentCssVars(v.accentHex) as React.CSSProperties;

  async function save() {
    setBusy(true);
    setErrors({});
    const r = await saveBrandingAction(v);
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: r.message ?? "Saved." });
      router.refresh();
    } else {
      setErrors(r.fieldErrors ?? {});
      setMsg({ ok: false, text: r.error });
    }
  }
  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    const fd = new FormData();
    fd.set("logo", f);
    const r = await uploadBrandingLogoAction(fd);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.message ?? "Logo uploaded." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
    e.target.value = "";
  }
  async function removeLogo() {
    setBusy(true);
    const r = await removeBrandingLogoAction();
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.message ?? "Logo removed." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6">
      <div className="flex flex-col gap-4">
        <Field label="Display name" hint="Shown to investors, buyers, owners and guests instead of Arconique.">
          <input className={inputCls} value={v.displayName} disabled={!canEdit} maxLength={60}
            onChange={(e) => set("displayName", e.target.value)} placeholder="Your company" />
          {errors.displayName && <p className="text-xs text-danger mt-1">{errors.displayName}</p>}
        </Field>
        <Field label="Accent colour" hint="Hex like #0e3b2e. Colours too light for readable text are darkened automatically (WCAG AA).">
          <div className="flex items-center gap-3">
            <input type="color" aria-label="Pick accent colour" disabled={!canEdit}
              value={typed ?? "#0e3b2e"} onChange={(e) => set("accentHex", e.target.value)}
              className="h-9 w-12 rounded border border-line-soft bg-transparent" />
            <input className={inputCls} value={v.accentHex} disabled={!canEdit} maxLength={7}
              onChange={(e) => set("accentHex", e.target.value)} placeholder="#0e3b2e" />
          </div>
          {errors.accentHex && <p className="text-xs text-danger mt-1">{errors.accentHex}</p>}
          {accent && (
            <p className="text-xs text-ink-3 mt-1">
              {accent.adjusted
                ? `Too light for white text; will be saved as ${accent.hex} (contrast ${accent.ratio.toFixed(1)}:1).`
                : `Contrast with white ${contrastRatio(accent.hex, "#ffffff").toFixed(1)}:1 — passes WCAG AA.`}
            </p>
          )}
        </Field>
        <Field label="Logo" hint="PNG, JPEG or WebP, up to 2 MB. PDFs embed PNG/JPEG logos only; a WebP logo shows as the display name in PDFs.">
          <div className="flex items-center gap-3">
            {initial.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
              <img src={initial.logoUrl} alt="Current logo" className="h-10 w-auto max-w-[160px] object-contain border border-line-soft rounded p-1" />
            ) : (
              <span className="text-xs text-ink-3">No logo uploaded.</span>
            )}
            {canEdit && (
              <>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} disabled={busy} className="text-xs" />
                {initial.logoUrl && (
                  <Button type="button" variant="secondary" size="sm" onClick={removeLogo} disabled={busy}>
                    Remove
                  </Button>
                )}
              </>
            )}
          </div>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Support email">
            <input className={inputCls} value={v.supportEmail} disabled={!canEdit} onChange={(e) => set("supportEmail", e.target.value)} placeholder="support@company.com" />
            {errors.supportEmail && <p className="text-xs text-danger mt-1">{errors.supportEmail}</p>}
          </Field>
          <Field label="Support phone">
            <input className={inputCls} value={v.supportPhone} disabled={!canEdit} onChange={(e) => set("supportPhone", e.target.value)} placeholder="+62 ..." />
            {errors.supportPhone && <p className="text-xs text-danger mt-1">{errors.supportPhone}</p>}
          </Field>
        </div>
        <Field label="Footer legal name" hint="e.g. PT Paradise Villas. Shown in emails, PDFs and portal footers.">
          <input className={inputCls} value={v.legalName} disabled={!canEdit} maxLength={120} onChange={(e) => set("legalName", e.target.value)} />
          {errors.legalName && <p className="text-xs text-danger mt-1">{errors.legalName}</p>}
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.showPoweredBy} disabled={!canEdit} onChange={(e) => set("showPoweredBy", e.target.checked)} />
          Show “Powered by Arconique” in footers
        </label>
        {msg && (
          <p role="status" className={`text-sm ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.text}</p>
        )}
        {canEdit ? (
          <div><Button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save branding"}</Button></div>
        ) : (
          <p className="text-xs text-ink-3">Only company admins and directors can change branding.</p>
        )}
      </div>

      <div>
        <div className="label mb-2">Preview (external surfaces)</div>
        <div className="rounded-lg border border-line-soft p-4 bg-canvas" style={vars}>
          <div className="flex items-center gap-2 mb-3">
            {initial.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
              <img src={initial.logoUrl} alt="" className="h-7 w-auto max-w-[110px] object-contain" />
            )}
            <span className="font-medium text-ink">{preview.displayName}</span>
          </div>
          <button type="button" tabIndex={-1} className="rounded px-3 py-1.5 text-sm" style={{ background: "var(--accent, #0e3b2e)", color: "var(--accent-contrast, #fff)" }}>
            Primary action
          </button>
          <div className="mt-3 text-sm" style={{ color: "var(--accent, #0e3b2e)" }}>Link text</div>
          <div className="mt-4 pt-3 border-t border-line-soft text-[11px] text-ink-3">
            {footerLines(preview).map((l) => (<div key={l}>{l}</div>))}
          </div>
        </div>
        <p className="text-xs text-ink-3 mt-2">
          Applies to investor, buyer and owner portals, the guest stay app, outgoing emails and PDF statements.
          Management OS and Development OS themselves are not rebranded.
        </p>
      </div>
    </div>
  );
}
