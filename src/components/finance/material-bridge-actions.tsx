"use client";

import { ActButton } from "@/components/finance/finance-form";
import { bridgeMaterialUsageForTaskAction, bridgeOneMaterialUsageAction, bridgePendingMaterialUsageAction } from "@/features/finance/material-usage-bridge-actions";

const FAILED = "That did not work. Try again.";
const one = (key: string, id: string) => {
  const form = new FormData();
  form.set(key, id);
  return form;
};

/** Adds everything that waits to the costs now instead of at the next automatic run. */
export function AddWaitingSupplies() {
  return (
    <ActButton
      label="Add them now"
      busyLabel="Adding…"
      className="btn btn-primary"
      act={async () => {
        const res = await bridgePendingMaterialUsageAction();
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function BridgeForTaskButton({ taskId }: { taskId: string }) {
  return (
    <ActButton
      label="Add to costs"
      busyLabel="Adding…"
      className="btn btn-secondary btn-sm"
      act={async () => {
        const res = await bridgeMaterialUsageForTaskAction(null, one("taskId", taskId));
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? FAILED };
      }}
    />
  );
}

export function TrySupplyAgain({ usageId }: { usageId: string }) {
  return (
    <ActButton
      label="Try again"
      busyLabel="Trying…"
      act={async () => {
        const res = await bridgeOneMaterialUsageAction(null, one("usageId", usageId));
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? FAILED };
      }}
    />
  );
}
