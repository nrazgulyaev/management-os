"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ActButton, FormButton, Problem, Row } from "@/components/finance/finance-form";
import { VillaTicks } from "@/components/owners/onboard-modal";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { confirmOnPaperAction, deleteDraftAction, endAgreementAction, saveAgreementAction, sendAgreementAction, takeBackAgreementAction } from "@/features/owner-agreements/actions";
import { NO_LIMIT, isUnlimited } from "@/features/owner-stays/policy";
import { inviteOwnerToPortalAction, ownerInviteLinkAction } from "@/features/team/actions";

const FILE_TYPES = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

export interface DraftValues {
  startsOn: string;
  endsOn: string;
  noticeDays: string;
  fee: string;
  freeNights: string;
  included: string;
  special: string;
  villaIds: string[];
}

export function AgreementButton({ id, owner, homes, initial, fileName, label, className }: { id?: string; owner: { id: string; name: string }; homes: { id: string; code: string; name: string | null }[]; initial: DraftValues; fileName?: string | null; label: string; className?: string }) {
  const router = useRouter();
  return (
    <FormButton
      label={label}
      className={className}
      size="lg"
      title={id ? "Edit the draft" : `Agreement with ${owner.name}`}
      description="Add the contract your lawyer prepared and its main terms. The owner sees both and confirms them together."
      submit={id ? "Save" : "Save draft"}
      initial={{ ...initial, file: null as File | null }}
      save={async (v) => {
        const form = new FormData();
        form.set("id", id ?? "");
        form.set("ownerId", owner.id);
        const { villaIds, file, ...rest } = v;
        for (const [k, x] of Object.entries(rest)) form.set(k, x);
        for (const x of villaIds) form.append("villaIds", x);
        if (file) form.set("file", file);
        const res = await saveAgreementAction(form);
        if (res.ok && !id) router.push(`/dashboard/owners/agreements/${res.id}`);
        return res;
      }}
    >
      {(v, set) => (
        <>
          <VillaTicks label="Villas in this agreement" villas={homes.map((h) => ({ id: h.id, label: h.name ? `${h.code}, ${h.name}` : h.code }))} value={v.villaIds} onChange={(villaIds) => set({ villaIds })} empty="This owner has no villa yet." />
          <Row label="Starts on">
            <input type="date" value={v.startsOn} required onChange={(e) => set({ startsOn: e.target.value })} />
          </Row>
          <Row label="Ends on" hint="Leave empty if it runs until one side ends it.">
            <input type="date" value={v.endsOn} min={v.startsOn} onChange={(e) => set({ endsOn: e.target.value })} />
          </Row>
          <Row label="Our fee, % of net income" hint="Used in the owner's statements once the agreement is confirmed.">
            <input value={v.fee} inputMode="decimal" required onChange={(e) => set({ fee: e.target.value })} />
          </Row>
          <Row label="Notice to end it, days">
            <input value={v.noticeDays} inputMode="numeric" onChange={(e) => set({ noticeDays: e.target.value })} />
          </Row>
          <Row label="Free nights a year for the owner, per villa" hint="Leave empty if this is not agreed; the stay policy then applies.">
            <input value={isUnlimited(Number(v.freeNights)) ? "No limit" : v.freeNights} disabled={isUnlimited(Number(v.freeNights))} inputMode="numeric" onChange={(e) => set({ freeNights: e.target.value })} />
          </Row>
          <label className="fin-tick">
            <input type="checkbox" checked={isUnlimited(Number(v.freeNights))} onChange={(e) => set({ freeNights: e.target.checked ? String(NO_LIMIT) : "" })} />
            No limit of nights, the owner pays only the service charge
          </label>
          <Row label="The contract" hint={fileName ? `Now: ${fileName}. Choose a file only to replace it.` : "PDF, JPG or PNG, up to 4 MB."}>
            <input type="file" accept={FILE_TYPES} onChange={(e) => set({ file: e.target.files?.[0] ?? null })} />
          </Row>
          <Row label="What the service charge includes" wide>
            <textarea value={v.included} maxLength={6000} onChange={(e) => set({ included: e.target.value })} />
          </Row>
          <Row label="Special terms" wide>
            <textarea value={v.special} maxLength={6000} onChange={(e) => set({ special: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export const SendButton = ({ id, blocked }: { id: string; blocked: boolean }) =>
  blocked ? null : <ActButton label="Send to the owner" busyLabel="Sending…" className="btn btn-primary" act={() => sendAgreementAction(id)} />;

export const TakeBackButton = ({ id }: { id: string }) => <ActButton label="Take back to change" busyLabel="Taking back…" className="btn btn-ghost" act={() => takeBackAgreementAction(id)} />;

export function DeleteDraftButton({ id }: { id: string }) {
  const router = useRouter();
  return (
    <ActButton
      label="Delete draft"
      busyLabel="Deleting…"
      className="btn btn-ghost"
      sure="Delete this draft and its file?"
      act={async () => {
        const res = await deleteDraftAction(id);
        if (res.ok) router.push("/dashboard/owners/agreements");
        return res;
      }}
    />
  );
}

export function PaperButton({ id, ownerName, today, className = "btn btn-ghost" }: { id: string; ownerName: string; today: string; className?: string }) {
  return (
    <FormButton
      label="Signed on paper"
      className={className}
      title="Signed on paper"
      description="For an owner who signed by hand. The scan replaces the file in this agreement, and the agreement is confirmed from now on."
      submit="Confirm the agreement"
      initial={{ name: ownerName, signedOn: today, file: null as File | null }}
      save={(v) => {
        const form = new FormData();
        form.set("id", id);
        form.set("name", v.name);
        form.set("signedOn", v.signedOn);
        if (v.file) form.set("file", v.file);
        return confirmOnPaperAction(form);
      }}
    >
      {(v, set) => (
        <>
          <Row label="Who signed">
            <input value={v.name} maxLength={160} required onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="Date of signing">
            <input type="date" value={v.signedOn} max={today} required onChange={(e) => set({ signedOn: e.target.value })} />
          </Row>
          <Row label="Scan of the signed agreement" wide hint="PDF, JPG or PNG, up to 4 MB.">
            <input type="file" accept={FILE_TYPES} required onChange={(e) => set({ file: e.target.files?.[0] ?? null })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function EndAgreementButton({ id, today }: { id: string; today: string }) {
  return (
    <FormButton label="End the agreement" className="btn btn-ghost" title="End the agreement" description="The record stays. Bookings and statements already made are not changed." submit="End it" initial={{ lastDay: today, reason: "" }} save={(v) => endAgreementAction({ id, ...v })}>
      {(v, set) => (
        <>
          <Row label="Last day">
            <input type="date" value={v.lastDay} required onChange={(e) => set({ lastDay: e.target.value })} />
          </Row>
          <Row label="Why" wide>
            <textarea value={v.reason} maxLength={1000} required onChange={(e) => set({ reason: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

/** Opens the owner's cabinet: makes a personal link, or shows the one that is still open. */
export function CabinetAccessButton({ owner, invited, className = "btn btn-ghost" }: { owner: { id: string; name: string; email: string | null }; invited: boolean; className?: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [link, setLink] = React.useState<{ url: string; mailed: boolean } | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const make = () =>
    start(async () => {
      setError(null);
      const res = await (invited ? ownerInviteLinkAction(owner.id) : inviteOwnerToPortalAction({ ownerId: owner.id })).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error);
      setLink({ url: res.acceptUrl, mailed: "emailDelivered" in res && res.emailDelivered === true });
    });
  const close = () => {
    setOpen(false);
    if (link) router.refresh();
  };
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setLink(null);
          setCopied(false);
          setError(null);
          setOpen(true);
        }}
      >
        {invited ? "Show the invitation link" : "Give access"}
      </button>
      <Modal open={open} onOpenChange={(o) => (o ? setOpen(true) : close())} size="sm">
        <ModalHeader title={`Cabinet for ${owner.name}`} onClose={close} />
        <ModalBody>
          {!owner.email ? (
            <p className="case-text">Add an email to this owner first. They sign in with it.</p>
          ) : link ? (
            <>
              <p className="case-text">
                {link.mailed ? `The invitation is on its way to ${owner.email}. You can also send the link yourself:` : "No email was sent. Send this personal link to the owner yourself, for example in WhatsApp:"}
              </p>
              <input className="link-out" readOnly value={link.url} aria-label="Personal link" onFocus={(e) => e.target.select()} />
            </>
          ) : (
            <p className="case-text">
              {invited ? "The invitation is still open." : `A personal link for ${owner.email}. If email is set up here, the invitation is also emailed to the owner right away.`} With the link the owner sets a password and sees only their own villas.
            </p>
          )}
          <Problem>{error}</Problem>
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-ghost" onClick={close}>
            Close
          </button>
          {owner.email &&
            (link ? (
              <button type="button" className="btn btn-primary" onClick={() => navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => setError("Select the link and copy it by hand."))}>
                {copied ? "Copied" : "Copy the link"}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={make}>
                {busy ? "One moment…" : invited ? "Show the link" : "Make the link"}
              </button>
            ))}
        </ModalFooter>
      </Modal>
    </>
  );
}
