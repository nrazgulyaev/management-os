"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Problem, Row } from "@/components/finance/finance-form";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { issueConciergeVerificationCodeAction, issueGuestStayTokenAction } from "@/features/guest-stays/actions";

/** Shown once: the full link is not kept anywhere, so the window stays until it is closed by hand. */
export function MakeLinkButton({ bookingId, email, phone }: { bookingId: string; email?: string | null; phone?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [link, setLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const close = () => {
    setOpen(false);
    if (link) router.refresh();
  };
  return (
    <>
      <button
        type="button"
        className="btn btn-accent"
        onClick={() => {
          setLink(null);
          setCopied(false);
          setError(null);
          setOpen(true);
        }}
      >
        Make a guest link
      </button>
      <Modal open={open} onOpenChange={(o) => (o ? setOpen(true) : close())} dirty={Boolean(link) && !copied}>
        <ModalHeader title={link ? "The link is ready" : "Make a guest link"} description={link ? "Copy it now. For safety it is shown only once." : "The guest opens the villa guide, the chat and the door code with it."} onClose={close} />
        {link ? (
          <>
            <ModalBody>
              <p className="one-code" data-link>
                {link}
              </p>
            </ModalBody>
            <ModalFooter>
              <button type="button" className="btn btn-ghost" onClick={close}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  navigator.clipboard.writeText(link).then(
                    () => setCopied(true),
                    () => setError("The browser did not let us copy. Select the link and copy it by hand."),
                  )
                }
              >
                {copied ? "Copied" : "Copy the link"}
              </button>
            </ModalFooter>
            <Problem>{error}</Problem>
          </>
        ) : (
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const until = String(fd.get("until") ?? "");
              fd.delete("until");
              if (until) fd.set("expiresAt", `${until}T23:59:59+08:00`);
              fd.set("bookingId", bookingId);
              start(async () => {
                setError(null);
                const res = await issueGuestStayTokenAction(null, fd).catch(() => null);
                if (!res?.ok || !res.token) return setError(res && !res.ok ? res.error : "The link was not made. Try again.");
                setLink(`${window.location.origin}/stay/${res.token}`);
              });
            }}
          >
            <ModalBody>
              <div className="fin-form">
                <Row label="Guest's email" hint="The entry code goes here">
                  <input type="email" name="issuedToEmail" maxLength={200} defaultValue={email ?? ""} />
                </Row>
                <Row label="Guest's phone">
                  <input type="tel" name="issuedToPhone" maxLength={40} defaultValue={phone ?? ""} placeholder="+62…" />
                </Row>
                <Row label="Works until" hint="Empty means a week after check-out">
                  <input type="date" name="until" />
                </Row>
              </div>
              <Problem>{error}</Problem>
            </ModalBody>
            <ModalFooter>
              <button type="button" className="btn btn-ghost" onClick={close}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Making it…" : "Make the link"}
              </button>
            </ModalFooter>
          </form>
        )}
      </Modal>
    </>
  );
}

/** For a guest at the desk who has no email or phone in the system. */
export function EntryCodeButton({ id }: { id: string }) {
  const router = useRouter();
  const [code, setCode] = React.useState<{ code: string; minutes: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const close = () => {
    setCode(null);
    router.refresh();
  };
  return (
    <span className="fin-act">
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          start(async () => {
            setError(null);
            const fd = new FormData();
            fd.set("tokenId", id);
            const res = await issueConciergeVerificationCodeAction(null, fd).catch(() => null);
            if (!res?.ok || !res.code) return setError(res && !res.ok ? res.error : "The code was not made. Try again.");
            setCode({ code: res.code, minutes: res.expiresInMinutes ?? 10 });
          })
        }
      >
        {busy ? "Making it…" : "Give an entry code"}
      </button>
      <Problem>{error}</Problem>
      <Modal open={code !== null} onOpenChange={(o) => !o && close()} size="sm">
        <ModalHeader title="Entry code" description={`Read it to the guest. It works for ${code?.minutes ?? 10} minutes.`} onClose={close} />
        <ModalBody>
          <p className="one-code">{code?.code}</p>
        </ModalBody>
        <ModalFooter>
          <button type="button" className="btn btn-primary" onClick={close}>
            Done
          </button>
        </ModalFooter>
      </Modal>
    </span>
  );
}
