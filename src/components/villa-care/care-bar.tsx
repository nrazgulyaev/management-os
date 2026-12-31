"use client";

import Link from "next/link";
import type { CareBoard, CareVisit } from "@/features/villa-care/board";
import { arrangeCareVisitsAction, planCareVisitsAction } from "@/features/villa-care/actions";
import { CARE, CARE_KINDS } from "@/features/villa-care/care-plan";
import { CareIcon } from "./care-kind";
import { useCareAction } from "./care-popover";

const RULES = "/dashboard/operations/care";

/** Above the calendar: how much care fits around the guests of this period, and one button to plan it. */
export function CareBar({
  setUp,
  visits,
  stuck,
  villaNames,
  canPlan,
  canSetUp,
}: {
  setUp: boolean;
  /** Visits of the period on the screen. */
  visits: CareVisit[];
  stuck: CareBoard["stuck"];
  villaNames: Record<string, string>;
  canPlan: boolean;
  canSetUp: boolean;
}) {
  const { act, busy, error } = useCareAction();
  const free = visits.filter((v) => v.state === "suggested");
  const clashes = visits.filter((v) => v.clash?.why === "guests").length;
  const crowded = visits.filter((v) => v.clash && v.clash.why !== "guests").length;
  const movable = visits.some((v) => v.clash?.to);

  if (!setUp) {
    return canSetUp ? (
      <div className="care-bar">
        <span className="kinds">
          {CARE_KINDS.map((k) => (
            <i key={k}>
              <CareIcon kind={k} />
            </i>
          ))}
        </span>
        <p>The calendar can find days for AC service, pool cleaning and garden care around your guests.</p>
        <Link href={RULES} className="btn btn-primary btn-sm">
          Set up villa care
        </Link>
      </div>
    ) : null;
  }

  if (!canPlan) return null;
  return (
    <div className="care-bar">
      <span className="kinds">
        {CARE_KINDS.filter((k) => free.some((v) => v.kind === k)).map((k) => (
          <i key={k} title={CARE[k].label}>
            <CareIcon kind={k} />
            {free.filter((v) => v.kind === k).length}
          </i>
        ))}
      </span>
      <p>
        {free.length > 0
          ? `${free.length} care ${free.length === 1 ? "visit fits" : "visits fit"} around the guests in this period.`
          : "No care visits left to plan in this period."}
        {clashes > 0 && (
          <strong>
            {" "}
            {clashes} planned {clashes === 1 ? "visit has" : "visits have"} to move: guests are in the way.
          </strong>
        )}
        {crowded > 0 && (
          <strong>
            {" "}
            {crowded} planned {crowded === 1 ? "visit does" : "visits do"} not fit in the working day.
          </strong>
        )}
        {stuck.length > 0 && (
          <strong>
            {" "}
            No free day in the next two months: {stuck.map((s) => `${CARE[s.kind].label}, ${villaNames[s.villaId] ?? "villa"}`).join("; ")}.
          </strong>
        )}
        {error && (
          <strong role="alert"> {error}</strong>
        )}
      </p>
      {canSetUp && (
        <Link href={RULES} className="btn btn-secondary btn-sm">
          Care rules
        </Link>
      )}
      {movable && (
        <button type="button" className={`btn btn-sm ${free.length > 0 ? "btn-secondary" : "btn-primary"}`} disabled={busy} onClick={() => act(() => arrangeCareVisitsAction())}>
          Put in order
        </button>
      )}
      {free.length > 0 && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() => act(() => planCareVisitsAction({ visits: free.map((v) => ({ planId: v.planId!, date: v.date })) }))}
        >
          {busy ? "Planning" : free.length === 1 ? "Plan it" : `Plan all ${free.length}`}
        </button>
      )}
    </div>
  );
}
