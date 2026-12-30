"use client";

import * as React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { popHost } from "@/components/ui/pop-host";
import { EXPLAINERS } from "@/features/owner-statements/explainers";

/**
 * Phase 2.3 owner-02 — WhyDrawer.
 *
 * Side drawer that surfaces category explainer text. Built on
 * Radix Dialog with right-side positioning. Keeps the underlying
 * statement detail readable so the owner can cross-reference.
 */

export interface WhyDrawerProps {
  /** Active category key (set by WhyLink). Null = closed. */
  categoryKey: string | null;
  onOpenChange: (open: boolean) => void;
}

export function WhyDrawer({ categoryKey, onOpenChange }: WhyDrawerProps) {
  const open = categoryKey !== null;
  const explainer = categoryKey ? EXPLAINERS[categoryKey] : null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={popHost()}>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="side-sheet why-drawer">
          <div className="modal-head">
            <div className="body">
              <Dialog.Title asChild>
                <h3>{explainer?.title ?? "Explainer"}</h3>
              </Dialog.Title>
            </div>
            <button type="button" className="close" onClick={() => onOpenChange(false)} aria-label="Close">
              <X aria-hidden />
            </button>
          </div>
          <div className="modal-body">
            <Dialog.Description asChild>
              <p className="why-drawer-lede">{explainer?.lede ?? "Pick a line to learn more about it."}</p>
            </Dialog.Description>
            {explainer?.body && (
              <div className="why-drawer-body">
                {explainer.body.split(/\n\n+/).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
            )}
            {explainer?.example && (
              <div className="why-drawer-example">
                <b>Example</b>
                {explainer.example}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
