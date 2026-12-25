"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, FileText, Upload } from "lucide-react";
import { shrinkPhoto } from "@/lib/identity-docs/shrink-photo";
import {
  countryOptions,
  isRealIsoDate,
  validateIdentityFile,
  validateIdentityMeta,
  IDENTITY_UPLOAD_ACCEPT,
  type IdentityDocType,
} from "@/lib/identity-docs/rules";

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export interface PassportMeta {
  docType: string;
  country: string | null;
  expiryDate: string | null;
}
interface FileInfo {
  mimeType: string;
  sizeBytes: number;
  meta: PassportMeta;
}
export interface PassportUpload {
  request: (a: FileInfo) => Promise<Res<{ signedUrl: string; path: string }>>;
  complete: (a: FileInfo & { path: string; fileName: string }) => Promise<Res>;
}

const TYPES: { value: IdentityDocType; label: string }[] = [
  { value: "passport", label: "Passport" },
  { value: "kitas", label: "KITAS" },
  { value: "ktp", label: "KTP" },
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * One guest's passport: the photo first, then three short answers. Used in the
 * guest cabinet and at the desk. The file goes straight to the private bucket.
 */
export function PassportForm({
  slot,
  upload,
  onDone,
  submitLabel,
  country: firstCountry = "",
  children,
}: {
  slot: number;
  /** Null = sample page: nothing is sent. */
  upload: PassportUpload | null;
  onDone: (country: string) => void;
  submitLabel: string;
  /** Families mostly travel on one country's passports. */
  country?: string;
  /** Another way out, next to the main button. */
  children?: React.ReactNode;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [docType, setDocType] = useState<IdentityDocType>("passport");
  const [country, setCountry] = useState(firstCountry);
  const [date, setDate] = useState({ d: "", m: "", y: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = useRef<HTMLDivElement>(null);
  // After mount: names and their order differ between the server and the browser.
  const [countries, setCountries] = useState<ReturnType<typeof countryOptions>>([]);
  const [years, setYears] = useState<number[]>([]);
  useEffect(() => {
    setCountries(countryOptions());
    const now = new Date().getFullYear();
    setYears(Array.from({ length: 21 }, (_, i) => now + i));
  }, []);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    e.target.value = "";
    if (!chosen) return;
    const small = await shrinkPhoto(chosen);
    const bad = validateIdentityFile(small);
    setError(bad);
    if (bad) return;
    setFile(small);
    setPreview(small.type.startsWith("image/") ? URL.createObjectURL(small) : null);
    requestAnimationFrame(() => fields.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    const some = date.d || date.m || date.y;
    const expiryDate = some ? `${date.y}-${date.m}-${date.d}` : null;
    if (expiryDate && !isRealIsoDate(expiryDate)) return setError("Check the expiry date: choose the day, the month and the year.");
    const meta: PassportMeta = { docType, country: docType === "ktp" ? "ID" : country || null, expiryDate };
    const valid = validateIdentityMeta(meta, { subject: "guest", slot });
    if (!valid.ok) return setError(valid.error);
    setError(null);
    setBusy(true);
    try {
      if (upload) {
        const info: FileInfo = { mimeType: file.type, sizeBytes: file.size, meta };
        const req = await upload.request(info);
        if (!req.ok) return setError(req.error);
        const put = await fetch(req.signedUrl, { method: "PUT", headers: { "Content-Type": file.type, "Cache-Control": "max-age=3600" }, body: file });
        if (!put.ok) return setError("The photo did not reach us. Please try again.");
        const done = await upload.complete({ ...info, path: req.path, fileName: file.name });
        if (!done.ok) return setError(done.error);
      }
      onDone(meta.country ?? "");
    } catch {
      setError("The photo did not reach us. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const inputs = (
    <>
      <label className="btn btn-primary camera">
        <Camera size={19} aria-hidden /> {file ? "Take it again" : "Take a photo"}
        <input type="file" accept="image/*" capture="environment" onChange={pick} disabled={busy} />
      </label>
      <label className="btn btn-secondary">
        <Upload size={18} aria-hidden /> {file ? "Choose another file" : "Choose a file"}
        <input type="file" accept={IDENTITY_UPLOAD_ACCEPT} onChange={pick} disabled={busy} />
      </label>
    </>
  );

  return (
    <form className="pass-form" onSubmit={save} data-picked={file ? "" : undefined}>
      <div className="pass-photo">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="The photo you chose" />
        ) : file ? (
          <p className="pdf">
            <FileText size={26} aria-hidden /> {file.name}
          </p>
        ) : (
          <div className="page" aria-hidden>
            <i />
            <span>
              <u />
              <u />
              <u />
            </span>
            <b>{"P<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<"}</b>
          </div>
        )}
        <div className="pick">{inputs}</div>
      </div>

      {file && (
        <div className="pass-fields" ref={fields}>
          <fieldset className="ci-seg">
            <legend>Document</legend>
            <div>
              {TYPES.map((t) => (
                <label key={t.value}>
                  <input type="radio" name={`doc-${slot}`} checked={docType === t.value} onChange={() => setDocType(t.value)} disabled={busy} />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {docType !== "ktp" && (
            <label className="field-row">
              Issued by
              <select value={country} onChange={(e) => setCountry(e.target.value)} disabled={busy}>
                <option value="">Choose the country</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset className="field-row">
            <legend>{docType === "ktp" ? "Valid until (skip if it has no end date)" : "Valid until"}</legend>
            <div className="date">
              <select aria-label="Day" value={date.d} onChange={(e) => setDate({ ...date, d: e.target.value })} disabled={busy}>
                <option value="">Day</option>
                {Array.from({ length: 31 }, (_, i) => (
                  <option key={i} value={String(i + 1).padStart(2, "0")}>
                    {i + 1}
                  </option>
                ))}
              </select>
              <select aria-label="Month" value={date.m} onChange={(e) => setDate({ ...date, m: e.target.value })} disabled={busy}>
                <option value="">Month</option>
                {MONTHS.map((m, i) => (
                  <option key={m} value={String(i + 1).padStart(2, "0")}>
                    {m}
                  </option>
                ))}
              </select>
              <select aria-label="Year" value={date.y} onChange={(e) => setDate({ ...date, y: e.target.value })} disabled={busy}>
                <option value="">Year</option>
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </div>
          </fieldset>
        </div>
      )}
      {error && (
        <p className="ci-error" role="alert">
          {error}
        </p>
      )}
      {(file || children) && (
        <div className="ci-foot">
          {file && (
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Sending…" : submitLabel}
            </button>
          )}
          {children}
        </div>
      )}
    </form>
  );
}
