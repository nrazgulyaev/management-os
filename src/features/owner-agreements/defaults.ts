import type { DraftValues } from "@/components/owners/agreement-forms";
import type { AgreementRow } from "./queries";

/** What a new draft starts from. Everything can be changed before sending. */
export function newDraft(today: string, villaIds: string[]): DraftValues {
  const [y, m] = today.split("-").map(Number);
  return {
    startsOn: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    endsOn: "", noticeDays: "", fee: "20", freeNights: "", special: "", villaIds,
    included: "Salaries of the people who work in the complex: security, cleaners, gardener and pool care, concierge.\nTwo full cleanings a week with a change of linen.\nElectricity and water of the common areas and of the office.\nRepairs, materials and supplies of the common areas.\nThe charge is paid every month, also while the owner lives in the villa. The villa's own electricity and water are added by its meters.",
  };
}

export const draftOf = (a: AgreementRow, villaIds: string[]): DraftValues => ({
  startsOn: a.startsOn, endsOn: a.endsOn ?? "", noticeDays: a.noticeDays?.toString() ?? "", fee: String(Math.round(Number(a.feePct) * 10000) / 100), freeNights: a.freeNights?.toString() ?? "",
  included: a.included ?? "", special: a.special ?? "", villaIds,
});
