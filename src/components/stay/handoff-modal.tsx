"use client";

import { EntityModal } from "@/components/forms/entity-modal";
import { useActionState, useState } from "react";
import {
  submitHandoffAction,
  type HandoffActionState,
} from "@/features/guest-ai-concierge/handoff-actions";

export type HandoffEntryHint =
  | "ask_human"
  | "report_problem"
  | "service_question"
  | "ai_refusal_followup";

export interface HandoffModalProps {
  token: string;
  open: boolean;
  onClose: () => void;
  initialHint: HandoffEntryHint;
  initialMessage?: string;
}

const TYPE_OPTIONS: Array<{ value: HandoffEntryHint; label: string }> = [
  { value: "ask_human", label: "I want a human concierge" },
  { value: "report_problem", label: "Something is broken / wrong" },
  { value: "service_question", label: "Question about a service" },
  { value: "ai_refusal_followup", label: "AI couldn't help" },
];

const PRIORITY_OPTIONS = [
  { value: "low", label: "Whenever's good" },
  { value: "normal", label: "Today" },
  { value: "high", label: "Soon" },
  { value: "urgent", label: "Urgent" },
] as const;

export function HandoffModal({
  token,
  open,
  onClose,
  initialHint,
  initialMessage = "",
}: HandoffModalProps) {
  const [type, setType] = useState<HandoffEntryHint>(initialHint);
  const [priority, setPriority] = useState<
    (typeof PRIORITY_OPTIONS)[number]["value"]
  >("normal");
  const [message, setMessage] = useState(initialMessage);
  const [contact, setContact] = useState("");
  const [state, dispatch] = useActionState(
    submitHandoffAction,
    null as HandoffActionState,
  );
  if (!open) return null;
  if (state?.ok) {
    return (
      <EntityModal
        open
        onClose={onClose}
        title="Sent to our team"
        description={`Reference ${state.requestCode}. Our team will follow up shortly. You can track the status on your stay page.`}
        size="sm"
        question
      >
        <div className="pop-form">
          <div className="pop-foot">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Close
            </button>
            <a href={`/stay/${token}/requests`} className="btn btn-primary">
              View my requests
            </a>
          </div>
        </div>
      </EntityModal>
    );
  }
  return (
    <EntityModal
      open
      onClose={onClose}
      title="Send to our team"
      description="This creates a real request that your concierge can act on. Don't include passwords or codes."
    >
      <form
        action={dispatch}
        className="pop-form"
      >
        <input type="hidden" name="token" value={token} />

        <Field label="Type">
          <select
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as HandoffEntryHint)}
            className="h-11 px-3 rounded-sm border border-line-soft bg-canvas text-sm"
          >
            {TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Priority">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {PRIORITY_OPTIONS.map((p) => (
              <label
                key={p.value}
                className={`text-xs rounded-md border p-2 cursor-pointer text-center ${
                  priority === p.value
                    ? "border-accent bg-canvas"
                    : "border-line-soft"
                }`}
              >
                <input
                  type="radio"
                  name="priority"
                  value={p.value}
                  checked={priority === p.value}
                  onChange={() => setPriority(p.value)}
                  className="sr-only"
                />
                {p.label}
              </label>
            ))}
          </div>
        </Field>

        <Field label="Message">
          <textarea
            name="message"
            rows={4}
            required
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="px-3 py-2 rounded-sm border border-line-soft bg-canvas text-sm resize-none"
            placeholder="Tell us what you need…"
          />
        </Field>

        <Field label="Preferred contact (optional)">
          <input
            type="text"
            name="preferredContact"
            maxLength={200}
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            className="h-11 px-3 rounded-sm border border-line-soft bg-canvas text-sm"
            placeholder="e.g. WhatsApp +62…, in person, anytime"
          />
        </Field>

        {state && !state.ok && (
          <p className="pop-problem">{state.error}</p>
        )}

        <div className="pop-foot">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
          >
            Send to team
          </button>
        </div>
      </form>
    </EntityModal>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="field-label">
        {label}
      </span>
      {children}
    </label>
  );
}
