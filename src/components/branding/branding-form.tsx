"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/admin/form-shell";
import {
  removeBrandingLogoAction,
  saveBrandingAction,
  uploadBrandingLogoAction,
} from "@/features/branding/branding-actions";
import {
  accentCssVars,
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
    <div className="brand-cols">
      <form
        className="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={!canEdit} className="contents">
          <Field label="Company name" hint="Guests, owners, buyers and investors see it instead of Arconique." error={errors.displayName}>
            <input type="text" value={v.displayName} maxLength={60} onChange={(e) => set("displayName", e.target.value)} placeholder="Your company" />
          </Field>
          <div className="brand-logo">
            <span className="shot">
              {initial.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
                <img src={initial.logoUrl} alt="Your logo" />
              ) : (
                "No logo yet"
              )}
            </span>
            <div>
              <b>Logo</b>
              <small>PNG, JPEG or WebP up to 2 MB. In PDF statements a WebP logo is replaced by the company name.</small>
              {canEdit && (
                <span>
                  <label className="btn btn-secondary">
                    {initial.logoUrl ? "Change logo" : "Upload logo"}
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload} disabled={busy} className="sr-only" />
                  </label>
                  {initial.logoUrl && (
                    <Button type="button" variant="ghost" onClick={removeLogo} disabled={busy}>
                      Remove
                    </Button>
                  )}
                </span>
              )}
            </div>
          </div>
          <Field
            label="Colour of buttons and links"
            error={errors.accentHex}
            hint={accent?.adjusted ? `White text is hard to read on this colour, so it will be saved a little darker: ${accent.hex}.` : accent ? "White text is easy to read on it." : "Leave empty to keep ours."}
          >
            <span className="brand-colour">
              <input type="color" aria-label="Pick a colour" value={typed ?? "#0e3b2e"} onChange={(e) => set("accentHex", e.target.value)} />
              <input type="text" aria-label="Colour code" value={v.accentHex} maxLength={7} onChange={(e) => set("accentHex", e.target.value)} placeholder="#0e3b2e" />
            </span>
          </Field>
          <div className="sheet-row">
            <Field label="Email for questions" error={errors.supportEmail}>
              <input type="text" value={v.supportEmail} onChange={(e) => set("supportEmail", e.target.value)} placeholder="help@company.com" />
            </Field>
            <Field label="Phone for questions" error={errors.supportPhone}>
              <input type="text" value={v.supportPhone} onChange={(e) => set("supportPhone", e.target.value)} placeholder="+62" />
            </Field>
          </div>
          <Field label="Legal name" hint="At the bottom of emails, PDF statements and cabinets. For example: PT Paradise Villas." error={errors.legalName}>
            <input type="text" value={v.legalName} maxLength={120} onChange={(e) => set("legalName", e.target.value)} />
          </Field>
          <label className="sheet-switch">
            <input type="checkbox" checked={v.showPoweredBy} onChange={(e) => set("showPoweredBy", e.target.checked)} />
            <span>
              <b>Keep the line &ldquo;Powered by Arconique&rdquo;</b>
              <small>A small line at the very bottom.</small>
            </span>
          </label>
        </fieldset>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "sheet-note" : "sheet-problem"}>
            {msg.text}
          </p>
        )}
        {canEdit ? (
          <div className="sheet-foot">
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save branding"}
            </Button>
          </div>
        ) : (
          <p className="sheet-note">Only an administrator or a director can change this.</p>
        )}
      </form>

      <aside className="brand-look" aria-label="How it looks" style={vars}>
        <small>How it looks</small>
        <div>
          <header>
            {initial.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- org-supplied public asset URL
              <img src={initial.logoUrl} alt="" />
            )}
            <b>{preview.displayName}</b>
          </header>
          <p>Your villa is ready. Check-in is from 15:00.</p>
          <span className="go">Open my stay</span>
          <span className="link">Ask a question</span>
          <footer>
            {footerLines(preview).map((l) => (
              <span key={l}>{l}</span>
            ))}
          </footer>
        </div>
        <p>Used in the cabinets of guests, owners, buyers and investors, in emails and PDF statements. Your own working system keeps its look.</p>
      </aside>
    </div>
  );
}
