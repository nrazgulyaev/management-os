"use client";

import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { CreateRuleSetForm, type RulePlaces } from "./create-rule-set-form";

export function RuleSetAddButton(places: RulePlaces) {
  return (
    <ModalFirstAddButton
      label="New price rules"
      modalTitle="New price rules"
      modalDescription="Set the base price first. Weekends, busy weeks and last days are added on the next page."
      formComponent={CreateRuleSetForm}
      formProps={places}
      newRouteHref="/dashboard/pricing/rule-sets/new"
      size="md"
      testId="rule-set-add-trigger"
    />
  );
}
