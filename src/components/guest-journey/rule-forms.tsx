"use client";

import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import {
  archiveGuestJourneyRuleAction,
  createGuestJourneyRuleAction,
  dismissGuestJourneySuggestionAdminAction,
  pauseGuestJourneyRuleAction,
  resumeGuestJourneyRuleAction,
  runDueJourneyRulesAction,
  runReviewRequestsAction,
  updateGuestJourneyRuleAction,
} from "@/features/guest-journey/actions";
import type { ActionResult } from "@/features/projects/actions";
import { ANCHORS, HOW, OFFERS, WEIGHT, splitOffset, stageOf, whenSaid } from "./words";

async function send(act: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>, values: Record<string, string> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

export interface OfferRule {
  id: string;
  name: string;
  description: string | null;
  journeyStage: string;
  triggerAnchor: string;
  offsetMinutes: number;
  channel: string;
  suggestionType: string | null;
  priority: string;
  templateKey: string | null;
  appliesToChannel: string | null;
}

const MINUTES = { minutes: 1, hours: 60, days: 1440 };
const DATED = new Set(["check_in", "check_out"]);

export function OfferRuleButton({ rule, villas = [], channels, className }: { rule?: OfferRule; villas?: { id: string; label: string }[]; channels: { key: string; name: string }[]; className?: string }) {
  const at = splitOffset(rule?.offsetMinutes ?? -1440);
  return (
    <FormButton
      label={rule ? "Change" : "Add an offer"}
      className={className}
      title={rule ? rule.name : "Add an offer"}
      description="The guest sees it on the stay page at the right moment. Nothing is ordered or charged by itself."
      submit="Save"
      size="lg"
      initial={{
        name: rule?.name ?? "",
        description: rule?.description ?? "",
        suggestionType: rule ? (rule.suggestionType ?? "") : "airport_transfer",
        n: String(at.n),
        unit: at.unit as keyof typeof MINUTES,
        side: at.side,
        triggerAnchor: rule?.triggerAnchor ?? "check_in",
        channel: rule && !rule.templateKey ? "none" : rule ? (rule.channel === "email" ? "email" : "in_app") : "none",
        priority: rule?.priority ?? "normal",
        appliesToChannel: rule?.appliesToChannel ?? "",
        villaId: "",
      }}
      save={({ n, unit, side, villaId, ...v }) => {
        const minutes = Math.round(Number(n || 0) * MINUTES[unit]) * (side === "before" && DATED.has(v.triggerAnchor) ? -1 : 1);
        const same = rule && rule.triggerAnchor === v.triggerAnchor && rule.offsetMinutes === minutes;
        const all = {
          ...v,
          offsetMinutes: String(minutes),
          journeyStage: same ? rule.journeyStage : stageOf(v.triggerAnchor, minutes),
          templateKey: v.channel === "none" ? "" : (rule?.templateKey ?? "guest_journey_suggestion"),
        };
        return rule ? send(updateGuestJourneyRuleAction, { ...all, id: rule.id }) : send(createGuestJourneyRuleAction, { ...all, villaId, ruleKey: `offer_${crypto.randomUUID()}` });
      }}
    >
      {(v, set) => (
        <>
          <Row label="Name for the team">
            <input required minLength={2} maxLength={120} className={inputCls} placeholder="Airport pickup, a day before" value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="What we offer">
            <select className={selectCls} value={v.suggestionType} onChange={(e) => set({ suggestionType: e.target.value })}>
              {rule && !rule.suggestionType && <option value="">Nothing on the page</option>}
              {Object.entries(OFFERS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="When" wide hint={`${whenSaid(v.triggerAnchor, Math.round(Number(v.n || 0) * MINUTES[v.unit]) * (v.side === "before" && DATED.has(v.triggerAnchor) ? -1 : 1))}. We count from 14:00 on arrival and 11:00 on leaving.`}>
            <span className="offer-when">
              <input type="number" min={0} max={90000} required aria-label="How long" className={inputCls} value={v.n} onChange={(e) => set({ n: e.target.value })} />
              <select aria-label="Minutes, hours or days" className={selectCls} value={v.unit} onChange={(e) => set({ unit: e.target.value as keyof typeof MINUTES })}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
              <select aria-label="Before or after" className={selectCls} value={DATED.has(v.triggerAnchor) ? v.side : "after"} onChange={(e) => set({ side: e.target.value as "before" | "after" })}>
                {DATED.has(v.triggerAnchor) && <option value="before">before</option>}
                <option value="after">after</option>
              </select>
              <select aria-label="What we count from" className={selectCls} value={v.triggerAnchor} onChange={(e) => set({ triggerAnchor: e.target.value })}>
                {Object.entries(ANCHORS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </span>
          </Row>
          <Row label="How the guest learns of it">
            <select className={selectCls} value={v.channel} onChange={(e) => set({ channel: e.target.value })}>
              {Object.entries(HOW).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="If there are several offers">
            <select className={selectCls} value={v.priority} onChange={(e) => set({ priority: e.target.value })}>
              {Object.entries(WEIGHT).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="For guests from" wide={Boolean(rule)}>
            <select className={selectCls} value={v.appliesToChannel} onChange={(e) => set({ appliesToChannel: e.target.value })}>
              <option value="">Anywhere</option>
              {v.appliesToChannel && !channels.some((c) => c.key === v.appliesToChannel) && <option value={v.appliesToChannel}>{v.appliesToChannel}</option>}
              {channels.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </Row>
          {!rule && (
            <Row label="Villa">
              <select className={selectCls} value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
                <option value="">All villas</option>
                {villas.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </Row>
          )}
          <Row label="Note for the team" wide>
            <textarea rows={2} maxLength={1000} className={textareaCls} value={v.description} onChange={(e) => set({ description: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export const PauseRuleButton = ({ id }: { id: string }) => (
  <ActButton label="Pause" className="btn btn-ghost" sure="Guests stop getting this offer until you start it again." act={() => send(pauseGuestJourneyRuleAction, { id })} />
);
export const ResumeRuleButton = ({ id }: { id: string }) => <ActButton label="Start again" busyLabel="Starting…" className="btn btn-primary" act={() => send(resumeGuestJourneyRuleAction, { id })} />;
export const RemoveRuleButton = ({ id }: { id: string }) => (
  <ActButton label="Remove" busyLabel="Removing…" className="btn btn-ghost" sure="Remove this offer for good? What guests already see stays." act={() => send(archiveGuestJourneyRuleAction, { id })} />
);
export const HideOfferButton = ({ id }: { id: string }) => <ActButton label="Hide from guest" busyLabel="Hiding…" act={() => send(dismissGuestJourneySuggestionAdminAction, { id })} />;
export const RunNowButton = () => <ActButton label="Check the time now" busyLabel="Checking…" className="btn" act={() => send(runDueJourneyRulesAction)} />;
export const AskReviewsButton = () => <ActButton label="Ask everyone who left" busyLabel="Asking…" className="btn btn-primary" sure="Ask for a review from guests who left in the last 14 days and were not asked yet?" act={() => send(runReviewRequestsAction)} />;
