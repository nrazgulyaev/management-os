"use client";

import { askConfirm } from "@/components/ui/ask";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  archiveComplianceItemAction,
  createComplianceItemAction,
  markRenewedAction,
  markRenewingAction,
  updateComplianceItemAction,
  type ComplianceItemInput,
} from "@/features/compliance/actions";
import { CATEGORIES, CATEGORY_LABEL, type ComplianceCategory, type RadarEntry } from "@/lib/compliance/compliance-pure";
import { formatDate } from "@/lib/utils";

type Options = { villas: { id: string; label: string }[]; staff: { id: string; label: string }[]; users: { id: string; label: string }[] };
type R = { ok: boolean; error?: string };

const SOURCE_LABEL: Record<RadarEntry["source"], string> = {
  register: "Register", document: "Document", permit: "Permit record", lease: "Project lease", ownership: "Owner share", staff: "Staff record",
};

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: () => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.();
      router.refresh();
    });
  };
  return { pending, error, run };
}

export type FormState = {
  category: ComplianceCategory; title: string; referenceNumber: string; issuer: string; issuedOn: string; expiresOn: string;
  renewalLeadDays: string; villaId: string; staffId: string; responsibleUserId: string; documentUrl: string; notes: string;
};
const EMPTY: FormState = {
  category: "permit", title: "", referenceNumber: "", issuer: "", issuedOn: "", expiresOn: "", renewalLeadDays: "60",
  villaId: "", staffId: "", responsibleUserId: "", documentUrl: "", notes: "",
};

function ItemForm({ initial, options, onSubmit, pending, error, submitLabel }: {
  initial: FormState; options: Options; onSubmit: (v: ComplianceItemInput) => void; pending: boolean; error: string | null; submitLabel: string;
}) {
  const [f, setF] = useState<FormState>(initial);
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));
  return (
    <form
      className="grid grid-cols-1 md:grid-cols-3 gap-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...f, renewalLeadDays: Number(f.renewalLeadDays) || 60 });
      }}
    >
      <Field label="Title" required><input className={inputCls} value={f.title} onChange={set("title")} placeholder="e.g. Pondok wisata licence" /></Field>
      <Field label="Category">
        <select className={selectCls} value={f.category} onChange={set("category")}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
      </Field>
      <Field label="Villa" hint="Leave empty for company-wide">
        <select className={selectCls} value={f.villaId} onChange={set("villaId")}>
          <option value="">Company-wide</option>
          {options.villas.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </Field>
      <Field label="Reference number"><input className={inputCls} value={f.referenceNumber} onChange={set("referenceNumber")} /></Field>
      <Field label="Issuer"><input className={inputCls} value={f.issuer} onChange={set("issuer")} /></Field>
      <Field label="Staff member" hint="For visas, KITAS and staff contracts">
        <select className={selectCls} value={f.staffId} onChange={set("staffId")}>
          <option value="">None</option>
          {options.staff.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </Field>
      <Field label="Issued"><input type="date" className={inputCls} value={f.issuedOn} onChange={set("issuedOn")} /></Field>
      <Field label="Expires"><input type="date" className={inputCls} value={f.expiresOn} onChange={set("expiresOn")} /></Field>
      <Field label="Remind from (days before)"><input type="number" min={1} max={730} className={inputCls} value={f.renewalLeadDays} onChange={set("renewalLeadDays")} /></Field>
      <Field label="Responsible" hint="Gets the alerts. Empty = directors and operations managers.">
        <select className={selectCls} value={f.responsibleUserId} onChange={set("responsibleUserId")}>
          <option value="">Not assigned</option>
          {options.users.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </Field>
      <Field label="Document link"><input className={inputCls} value={f.documentUrl} onChange={set("documentUrl")} placeholder="https://" /></Field>
      <div className="md:col-span-3"><Field label="Notes"><textarea className={textareaCls} rows={2} value={f.notes} onChange={set("notes")} /></Field></div>
      {error && <p className="md:col-span-3 text-[12px] text-danger">{error}</p>}
      <div className="md:col-span-3"><Button type="submit" disabled={pending}>{pending ? "Saving…" : submitLabel}</Button></div>
    </form>
  );
}

export function NewItemButton({ options }: { options: Options }) {
  const [open, setOpen] = useState(false);
  const { pending, error, run } = useRun();
  return (
    <div className="flex flex-col items-end gap-3">
      <Button type="button" onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Add item"}</Button>
      {open && (
        <div className="card w-[min(900px,92vw)] text-left">
          <ItemForm initial={EMPTY} options={options} pending={pending} error={error} submitLabel="Add to register"
            onSubmit={(v) => run(() => createComplianceItemAction(v), () => setOpen(false))} />
        </div>
      )}
    </div>
  );
}

export function ComplianceRow({ entry: e, options }: { entry: RadarEntry; options: Options }) {
  const [mode, setMode] = useState<"none" | "renew" | "edit">("none");
  const [newExpiry, setNewExpiry] = useState("");
  const [newRef, setNewRef] = useState("");
  const { pending, error, run } = useRun();
  const id = e.registerId;
  const dayText = e.days === null ? "" : e.days < 0 ? `${-e.days}d overdue` : e.days === 0 ? "today" : `in ${e.days}d`;
  const initial: FormState = {
    ...EMPTY, category: e.category, title: e.title, referenceNumber: e.reference ?? "", expiresOn: e.expiry ?? "",
    villaId: e.villaId ?? "", issuer: e.extra?.issuer ?? "", issuedOn: e.extra?.issuedOn ?? "", staffId: e.extra?.staffId ?? "",
    documentUrl: e.extra?.documentUrl ?? "", notes: e.extra?.notes ?? "", responsibleUserId: e.responsibleUserId ?? "", renewalLeadDays: String(e.leadDays),
  };
  return (
    <>
      <tr>
        <td>
          <div className="row-title">{e.href ? <Link href={e.href} className="underline">{e.title}</Link> : e.title}</div>
          <div className="text-[11px] text-ink-3">{SOURCE_LABEL[e.source]}{e.extra?.staffName ? ` · ${e.extra.staffName}` : ""}{e.reference ? ` · ${e.reference}` : ""}</div>
        </td>
        <td>{e.villaName ?? "Company-wide"}</td>
        <td>{CATEGORY_LABEL[e.category]}</td>
        <td>{e.expiry ? <>{formatDate(e.expiry, "short")} <span className="text-ink-3 text-[11px]">{dayText}</span></> : "Not set"}</td>
        <td>{e.status === "renewing" ? <HandoffBadge tone="info">Renewing</HandoffBadge> : <HandoffBadge tone="soft">Active</HandoffBadge>}</td>
        <td className="text-right">
          {id ? (
            <div className="flex gap-2 justify-end flex-wrap">
              {e.status !== "renewing" && (
                <button className="text-[12px] underline" disabled={pending} onClick={() => run(() => markRenewingAction(id))}>Mark renewing</button>
              )}
              <button className="text-[12px] underline" onClick={() => setMode(mode === "renew" ? "none" : "renew")}>Renewed</button>
              <button className="text-[12px] underline" onClick={() => setMode(mode === "edit" ? "none" : "edit")}>Edit</button>
              <button className="text-[12px] underline text-ink-3" disabled={pending} onClick={async () => { if ((await askConfirm("Archive this item? It leaves the radar.", "Archive"))) run(() => archiveComplianceItemAction(id)); }}>Archive</button>
            </div>
          ) : (
            <span className="text-[11px] text-ink-3">Edit at source</span>
          )}
          {error && <div className="text-[11px] text-danger">{error}</div>}
        </td>
      </tr>
      {id && mode === "renew" && (
        <tr><td colSpan={6}>
          <form className="flex flex-wrap items-end gap-3 p-3" onSubmit={(ev) => { ev.preventDefault(); run(() => markRenewedAction(id, newExpiry, newRef), () => setMode("none")); }}>
            <Field label="New expiry" required><input type="date" className={inputCls} value={newExpiry} onChange={(x) => setNewExpiry(x.target.value)} required /></Field>
            <Field label="New reference (optional)"><input className={inputCls} value={newRef} onChange={(x) => setNewRef(x.target.value)} /></Field>
            <Button type="submit" disabled={pending}>Save renewal</Button>
          </form>
        </td></tr>
      )}
      {id && mode === "edit" && (
        <tr><td colSpan={6}>
          <ItemForm initial={initial} options={options} pending={pending} error={error} submitLabel="Save changes"
            onSubmit={(v) => run(() => updateComplianceItemAction(id, v), () => setMode("none"))} />
        </td></tr>
      )}
    </>
  );
}
