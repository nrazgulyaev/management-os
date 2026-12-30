"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls } from "@/components/admin/form-shell";
import { ActButton } from "@/components/direct-booking/act-button";
import { MoneyInput } from "@/components/finance/money-input";
import { EntityModal } from "@/components/forms/entity-modal";
import { addOrderNoteAction, bridgeOrderAction, transitionOrderAction } from "@/features/guest-services/actions";
import { nextAllowedStatuses, type OrderStatus } from "@/features/guest-services/status";

export interface TeamMember {
  id: string;
  name: string;
}

interface OrderNow {
  id: string;
  status: OrderStatus;
  currency: string;
  pricingModel: string;
  guestPriceMinor: bigint;
  internalCostMinor: bigint | null;
  assignedTo: string | null;
}

/** Steps that open a window: the price and the person are checked once more. */
const WINDOWS: Partial<Record<OrderStatus, { button: string; title: string; text: string }>> = {
  confirmed: { button: "Confirm", title: "Confirm the order", text: "Check the price and choose who does it. The guest sees the order as confirmed." },
  scheduled: { button: "It is planned", title: "The order is planned", text: "The day and the person are agreed." },
  fulfilled: { button: "It is done", title: "The order is done", text: "The price goes into the income of the villa. Check it now." },
};

export function OrderTransitionForm({ order, team }: { order: OrderNow; team: TeamMember[] }) {
  const [step, setStep] = React.useState<OrderStatus | null>(null);
  const allowed = nextAllowedStatuses(order.status);
  if (allowed.length === 0) return null;
  const steps = allowed.filter((s) => WINDOWS[s] && !(s === "scheduled" && allowed.includes("confirmed")));
  return (
    <>
      <div className="acts">
      {steps.map((s, i) => (
        <button key={s} type="button" className={`btn ${i === steps.length - 1 && steps.length > 1 ? "btn-secondary" : "btn-accent"}`} onClick={() => setStep(s)}>
          {WINDOWS[s]?.button}
        </button>
      ))}
      {allowed.includes("reviewing") && <ActButton action={transitionOrderAction} values={{ id: order.id, to: "reviewing" }} label="Check first" />}
      {allowed.includes("rejected") && (
        <ActButton
          action={transitionOrderAction}
          values={{ id: order.id, to: "rejected" }}
          label="Decline"
          ask={{ text: "Decline this order?", name: "message", label: "Why, for the history", min: 0, danger: true }}
        />
      )}
      {allowed.includes("cancelled") && (
        <ActButton
          action={transitionOrderAction}
          values={{ id: order.id, to: "cancelled" }}
          label="Cancel"
          ask={{ text: "Cancel this order?", name: "message", label: "Why, for the history", min: 0, danger: true }}
        />
      )}
      </div>
      {/* Outside the row: buttons in it are drawn without a fill. */}
      {step && <StepWindow key={step} order={order} team={team} to={step} onClose={() => setStep(null)} />}
    </>
  );
}

function StepWindow({ order, team, to, onClose }: { order: OrderNow; team: TeamMember[]; to: OrderStatus; onClose: () => void }) {
  const router = useRouter();
  const [state, dispatch, pending] = React.useActionState(transitionOrderAction, null);
  const words = WINDOWS[to];
  const unpriced = order.guestPriceMinor === 0n && order.pricingModel !== "free";

  React.useEffect(() => {
    if (!state?.ok) return;
    onClose();
    router.refresh();
  }, [state, onClose, router]);

  return (
    <EntityModal open onClose={onClose} title={words?.title} description={words?.text} size="md">
      <form action={dispatch} className="pop-form">
        <input type="hidden" name="id" value={order.id} />
        <input type="hidden" name="to" value={to} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
          <MoneyInput
            label="The guest pays"
            name="guestPriceMinorOverride"
            currency={order.currency}
            defaultValue={unpriced ? null : order.guestPriceMinor}
            required={unpriced && order.pricingModel === "quote_required"}
            hint={unpriced ? "No price yet" : undefined}
          />
          <MoneyInput label="It costs us" name="internalCostMinorOverride" currency={order.currency} defaultValue={order.internalCostMinor} hint="Guests never see it" />
        </div>
        <Field label="Who does it">
          <select name="assignedTo" defaultValue={order.assignedTo ?? ""} className={selectCls}>
            <option value="">Nobody yet</option>
            {team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note for the history">
          <input name="message" maxLength={2000} className={inputCls} placeholder="Driver Wayan, white Avanza" />
        </Field>
        {state && !state.ok && (
          <div className="pop-problem" role="alert">
            {state.error}
          </div>
        )}
        <div className="pop-foot">
          <button type="button" onClick={onClose} disabled={pending} className="btn btn-secondary">
            Back
          </button>
          <button type="submit" disabled={pending} className="btn btn-primary">
            {pending ? "Saving…" : words?.button}
          </button>
        </div>
      </form>
    </EntityModal>
  );
}

export function AddOrderNoteForm({ orderId }: { orderId: string }) {
  const [state, dispatch, pending] = React.useActionState(addOrderNoteAction, null);
  return (
    <form action={dispatch} className="say-form">
      <input type="hidden" name="id" value={orderId} />
      <textarea name="message" rows={2} required maxLength={2000} aria-label="A note for the team" placeholder="A note for the team. The guest does not see it." />
      <div className="go">
        {state && !state.ok && (
          <p className="said" data-bad role="alert">
            {state.error}
          </p>
        )}
        <button type="submit" className="btn btn-secondary" disabled={pending}>
          {pending ? "Saving…" : "Save the note"}
        </button>
      </div>
    </form>
  );
}

export function BridgeOrderForm({ orderId }: { orderId: string }) {
  return <ActButton action={bridgeOrderAction} values={{ id: orderId }} label="Add to income" />;
}
