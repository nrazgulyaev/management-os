"use client";

import { LedgerAddButton, type PlaceOption } from "./ledger-form";
import { baliDate } from "@/lib/stay-dates";

export function TaxAddButton({ villas, projects }: { villas: PlaceOption[]; projects: PlaceOption[] }) {
  return <LedgerAddButton ledger="tax" today={baliDate()} villas={villas} projects={projects} />;
}
