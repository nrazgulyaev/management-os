"use client";

import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { Choice, FormButton, Row } from "@/components/finance/finance-form";
import { createManualGuestReviewAction } from "@/features/owner-intelligence/actions";

const SOURCES = { manual: "Told us in person", direct: "Direct booking", airbnb: "Airbnb", booking_com: "Booking.com", google: "Google", internal_survey: "Our own survey" };
const MOODS = { positive: "Happy", neutral: "Neutral", mixed: "Mixed", negative: "Unhappy" };
const EMPTY = { villaId: "", source: "manual", rating: "", reviewerDisplayName: "", reviewerCountry: "", reviewDate: "", sentiment: "" as keyof typeof MOODS | "", text: "", status: "published" as "published" | "draft", ownerVisible: true, publicVisible: false };

export function AddReviewButton({ villas }: { villas: { id: string; label: string }[] }) {
  return (
    <FormButton
      label="Add a review"
      title="Add a guest review"
      description="For what a guest wrote on Google, in a message or told you. Reviews from connected platforms come by themselves."
      submit="Add the review"
      size="lg"
      initial={{ ...EMPTY, villaId: villas.length === 1 ? villas[0]!.id : "" }}
      save={async (v) => {
        const fd = new FormData();
        for (const [k, value] of Object.entries(v)) fd.set(k, String(value));
        const res = await createManualGuestReviewAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? "That did not work. Try again." };
      }}
    >
      {(v, set) => (
        <>
          <Row label="Villa">
            <select required className={selectCls} value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
              <option value="" disabled>
                Choose a villa
              </option>
              {villas.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Where the guest said it">
            <select className={selectCls} value={v.source} onChange={(e) => set({ source: e.target.value })}>
              {Object.entries(SOURCES).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="What the guest said" wide>
            <textarea rows={4} maxLength={4000} className={textareaCls} value={v.text} onChange={(e) => set({ text: e.target.value })} />
          </Row>
          <Row label="Rating out of 5" hint="Leave empty if there is none">
            <input type="number" min={0} max={5} step={0.1} className={inputCls} value={v.rating} onChange={(e) => set({ rating: e.target.value })} />
          </Row>
          <Row label="Date">
            <input type="date" className={inputCls} value={v.reviewDate} onChange={(e) => set({ reviewDate: e.target.value })} />
          </Row>
          <Row label="Guest's name">
            <input maxLength={80} className={inputCls} value={v.reviewerDisplayName} onChange={(e) => set({ reviewerDisplayName: e.target.value })} />
          </Row>
          <Row label="Country">
            <input maxLength={40} className={inputCls} value={v.reviewerCountry} onChange={(e) => set({ reviewerCountry: e.target.value })} />
          </Row>
          <Choice label="How the guest sounds" name="mood" value={v.sentiment} options={MOODS} onChange={(sentiment) => set({ sentiment })} />
          <Choice label="Save it as" name="status" value={v.status} options={{ published: "Finished review", draft: "Draft" }} onChange={(status) => set({ status })} />
          <div>
            <label className="fin-tick">
              <input type="checkbox" checked={v.ownerVisible} onChange={(e) => set({ ownerVisible: e.target.checked })} />
              The villa&rsquo;s owner sees it
            </label>
            <label className="fin-tick">
              <input type="checkbox" checked={v.publicVisible} onChange={(e) => set({ publicVisible: e.target.checked })} />
              May be shown to future guests
            </label>
          </div>
        </>
      )}
    </FormButton>
  );
}
