import type { DraftValues } from "@/components/owners/agreement-forms";
import type { AgreementRow } from "./queries";

/** What a new draft starts from. Everything can be changed before sending. */
export function newDraft(today: string, villaIds: string[]): DraftValues {
  const [y, m] = today.split("-").map(Number);
  return {
    startsOn: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    endsOn: "", noticeDays: "", fee: "20", freeNights: "", special: "", villaIds,
    included: "Two full cleanings a week with a change of linen.\nCare of the garden, the pool and the common areas.\nSecurity and concierge.\nElectricity, water, materials and repairs of the common areas.",
  };
}

export const draftOf = (a: AgreementRow, villaIds: string[]): DraftValues => ({
  startsOn: a.startsOn, endsOn: a.endsOn ?? "", noticeDays: a.noticeDays?.toString() ?? "", fee: String(Math.round(Number(a.feePct) * 10000) / 100), freeNights: a.freeNights?.toString() ?? "",
  included: a.included ?? "", special: a.special ?? "", villaIds,
});
