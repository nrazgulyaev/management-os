/**
 * Stage 10.D.1 — ConfirmDialog primitive.
 *
 * The audit found 40+ pages with destructive actions (Delete / Archive
 * / Revoke / Disable) that lacked a confirmation step. This is the
 * shared confirm-on-destructive primitive every consumer should use.
 *
 * Three convenience variants:
 *   - <ConfirmDialog>          — generic
 *   - <DeleteConfirmDialog>    — danger-toned, focuses Cancel by default
 *   - <ArchiveConfirmDialog>   — neutral; archive is recoverable
 *   - <RevokeConfirmDialog>    — destructive (api keys, sessions, invites)
 *
 * Built on Radix Dialog (already a dep). The async `onConfirm` callback
 * supports server-action awaits — the dialog stays mounted with a
 * loading state until the promise resolves; if the action throws, the
 * error is surfaced inline so consumers don't need their own toast.
 *
 * Reference patterns: research-summary.md theme 4 (transition guards).
 * Used by: 10.E CRUD rollout (40+ delete affordances), 10.F modal-add
 * cancellation, settings revoke flows.
 */
"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { popHost } from "@/components/ui/pop-host";

export type ConfirmTone = "destructive" | "warning" | "neutral";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  /** Async-friendly. When the promise resolves, the dialog auto-closes. */
  onConfirm: () => void | Promise<void>;
  /** Optional helper rendered above the actions (e.g. "this cannot be undone"). */
  warning?: React.ReactNode;
  /** Force the user to type a confirm phrase (e.g. the entity name). */
  typeToConfirm?: string;
  className?: string;
}

const TONE_BUTTON: Record<ConfirmTone, string> = {
  destructive: "btn-danger",
  warning: "btn-primary",
  neutral: "btn-primary",
};

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "neutral",
  onConfirm,
  warning,
  typeToConfirm,
  className,
}: ConfirmDialogProps) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) {
      setBusy(false);
      setErr(null);
      setTyped("");
    }
  }, [open]);

  const typedOk = !typeToConfirm || typed === typeToConfirm;

  async function handleConfirm() {
    if (busy || !typedOk) return;
    setErr(null);
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={popHost()}>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelRef.current?.focus();
          }}
          className={cn("modal sm confirm text-ink", className)}
        >
          <div className="modal-head">
            <div className="body">
              <Dialog.Title asChild>
                <h3>{title}</h3>
              </Dialog.Title>
              {description && (
                <Dialog.Description asChild>
                  <div className="sub">{description}</div>
                </Dialog.Description>
              )}
            </div>
          </div>
          {(warning || typeToConfirm || err) && (
            <div className="modal-body">
              {warning && <div className="pop-warn">{warning}</div>}
              {typeToConfirm && (
                <label className="field">
                  <span className="field-label">
                    Type <b>{typeToConfirm}</b> to confirm
                  </span>
                  <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
                </label>
              )}
              {err && (
                <div role="alert" className="pop-problem">
                  {err}
                </div>
              )}
            </div>
          )}
          <div className="modal-foot">
            <button ref={cancelRef} type="button" onClick={() => onOpenChange(false)} disabled={busy} className="btn btn-secondary">
              {cancelLabel}
            </button>
            <button type="button" onClick={handleConfirm} disabled={busy || !typedOk} className={cn("btn", TONE_BUTTON[tone])} data-tone={tone}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
              {confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Convenience — destructive delete with sensible defaults.
 * Pass `entityName` for a stock confirmation phrase, or override copy.
 */
export function DeleteConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  entityName,
  title,
  description,
  confirmLabel = "Delete",
  typeToConfirm,
  warning = "This cannot be undone.",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  entityName?: string;
  title?: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  typeToConfirm?: string;
  warning?: React.ReactNode;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      tone="destructive"
      title={title ?? (entityName ? `Delete ${entityName}?` : "Delete this item?")}
      description={
        description ??
        (entityName
          ? `${entityName} will be permanently removed and cannot be recovered.`
          : undefined)
      }
      confirmLabel={confirmLabel}
      typeToConfirm={typeToConfirm}
      warning={warning}
    />
  );
}

/** Archive is reversible — neutral tone, gentler copy. */
export function ArchiveConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  entityName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  entityName?: string;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      tone="neutral"
      title={entityName ? `Archive ${entityName}?` : "Archive this item?"}
      description="It will move to the archive and stop appearing in active lists. You can restore it later."
      confirmLabel="Archive"
    />
  );
}

/**
 * Revoke is destructive: API keys, invites, sessions are non-recoverable
 * once revoked. Defaults to a destructive tone + a hard-to-miss warning.
 */
export function RevokeConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  entityName,
  description,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  entityName?: string;
  description?: React.ReactNode;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      tone="destructive"
      title={entityName ? `Revoke ${entityName}?` : "Revoke access?"}
      description={
        description ??
        "Once revoked, this credential stops working immediately. Active sessions are signed out."
      }
      confirmLabel="Revoke"
      warning="This cannot be undone. Issue a new credential if access is needed again."
    />
  );
}
