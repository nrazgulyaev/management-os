"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarHeart, MessageCircle, Phone, UserCheck } from "lucide-react";
import { PreApproveGuestModal } from "@/components/owner-portal/preapprove-guest-modal";
import { ScheduleCallModal } from "@/components/owner-portal/schedule-call-modal";
import {
  preApproveGuestAction,
  scheduleQReviewCallAction,
} from "@/features/owner-portal/engagement-actions";
import type { OwnerVillaOption } from "@/features/owner-portal/engagement-types";

/**
 * OWNER-ENGAGEMENT (#168 follow-up) — owner home quick-actions.
 *
 * Replaces the two deep-link cards ("Pre-approve a guest" → generic
 * inbox; "Schedule a review call" → settings) with REAL flows:
 *   - Pre-approve a guest → PreApproveGuestModal → owner_guest_preapprovals
 *   - Schedule a review call → ScheduleCallModal → q_review thread + chips
 *
 * The two link cards (personal stay / message) keep their hrefs. Same
 * glass tiles as the manager's quick actions.
 */

export function OwnerQuickActions({ villas }: { villas: OwnerVillaOption[] }) {
  const router = useRouter();
  const [guestOpen, setGuestOpen] = React.useState(false);
  const [callOpen, setCallOpen] = React.useState(false);

  async function submitPreApprove(values: {
    villaId: string;
    guestName: string;
    guestRelationship: string;
    partySize: number;
    arriveOn: string;
    departOn: string;
    notes: string;
  }) {
    const fd = new FormData();
    fd.set("villaId", values.villaId);
    fd.set("guestName", values.guestName);
    fd.set("guestRelationship", values.guestRelationship);
    fd.set("partySize", String(values.partySize));
    fd.set("arriveOn", values.arriveOn);
    fd.set("departOn", values.departOn);
    fd.set("notes", values.notes);
    const res = await preApproveGuestAction(null, fd);
    if (res.ok) router.refresh();
    return res;
  }

  async function submitCall(topic: string) {
    const fd = new FormData();
    fd.set("topic", topic);
    const res = await scheduleQReviewCallAction(null, fd);
    if (res.ok && res.threadId) router.push(`/owner/inbox?thread=${res.threadId}`);
    return res;
  }

  return (
    <>
      <div className="act-grid four">
        <Link href="/owner/stays/new">
          <CalendarHeart width={21} height={21} strokeWidth={1.6} aria-hidden />
          <span>Book your own stay<small>Pick dates, the manager confirms</small></span>
        </Link>
        <button type="button" onClick={() => setGuestOpen(true)}>
          <UserCheck width={21} height={21} strokeWidth={1.6} aria-hidden />
          <span>Pre-approve a guest<small>Friends without a booking</small></span>
        </button>
        <Link href="/owner/inbox">
          <MessageCircle width={21} height={21} strokeWidth={1.6} aria-hidden />
          <span>Message your manager<small>The team that runs your villa</small></span>
        </Link>
        <button type="button" onClick={() => setCallOpen(true)}>
          <Phone width={21} height={21} strokeWidth={1.6} aria-hidden />
          <span>Schedule a review call<small>15 minutes with the director</small></span>
        </button>
      </div>

      <PreApproveGuestModal
        open={guestOpen}
        onOpenChange={setGuestOpen}
        villas={villas}
        onSubmit={submitPreApprove}
      />
      <ScheduleCallModal open={callOpen} onOpenChange={setCallOpen} onSubmit={submitCall} />
    </>
  );
}
