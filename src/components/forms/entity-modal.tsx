"use client";

import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Stage 6.P0 — generic modal shell using the HTML5 <dialog> element.
 *
 * Design:
 * - Native <dialog>.showModal() gives free focus-trap, Escape-to-close,
 *   and a focus-restoration story that's better than any handrolled
 *   overlay. No external dep (no Radix / Headless UI).
 * - "use client" because we need useRef + useEffect to drive the
 *   imperative dialog API.
 * - The look comes from styles/components/modal.css, shared with every other
 *   pop-up window: centred on a computer, a sheet from the bottom on a phone.
 *
 * Pattern (call site):
 *
 *   const [open, setOpen] = useState(false);
 *   <Button onClick={() => setOpen(true)}>Edit</Button>
 *   <EntityModal open={open} onClose={() => setOpen(false)} title="Edit project">
 *     <ProjectForm mode="edit" defaults={p} />
 *   </EntityModal>
 *
 * The form's <SubmitButton> + redirect/revalidate flow handles the
 * post-submit close automatically (server action redirects → router
 * pulls fresh data → client unmounts the modal naturally).
 */
export function EntityModal({
  open,
  onClose,
  title,
  description,
  children,
  size = "md",
  hideHeader = false,
  tools,
  question = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  hideHeader?: boolean;
  /** Round buttons beside Close, class "tool". */
  tools?: React.ReactNode;
  /** A yes-or-no question: two equal buttons, no Close cross. */
  question?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Contents are drawn on first open and then kept, so a list with a form in
  // every row does not send hundreds of hidden forms to the browser.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);

  // Drive showModal() / close() from the `open` prop.
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  // The native <dialog> "close" event fires for Escape AND for explicit
  // .close() calls. Bridge it to onClose so React state stays in sync.
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    const handler = () => onClose();
    dlg.addEventListener("close", handler);
    return () => dlg.removeEventListener("close", handler);
  }, [onClose]);

  // Backdrop click closes (native <dialog> doesn't do this for free).
  function onBackdropClick(e: React.MouseEvent<HTMLDialogElement>) {
    if (e.target === ref.current) onClose();
  }

  return (
    <dialog
      ref={ref}
      onClick={onBackdropClick}
      className={cn("p-0 rounded-3xl bg-canvas modal", size, question && "confirm")}
      aria-labelledby={title && !hideHeader ? titleId : undefined}
      data-testid="entity-modal"
    >
      {!hideHeader && (title || description) && (
        <header className="modal-head">
          <div className="body">
            {title && <h2 id={titleId}>{title}</h2>}
            {description && <p className="sub">{description}</p>}
          </div>
          <div className="tools" hidden={question}>
            {tools}
            <button type="button" onClick={onClose} className="close min-h-[44px] min-w-[44px]" aria-label="Close">
              <X strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </header>
      )}
      <div className="modal-body flow">{opened ? children : null}</div>
    </dialog>
  );
}
