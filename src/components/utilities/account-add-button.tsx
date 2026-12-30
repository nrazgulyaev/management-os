"use client";

import { ActButton } from "@/components/direct-booking/act-button";
import { ModalFirstAddButton } from "@/components/ui/primitives/modal-first-add-button";
import { setUtilityAccountStatusAction } from "@/features/utilities/actions";
import type { UtilityAccountRow } from "@/features/utilities/services";
import { UtilityAccountForm, type PlaceChoice } from "./account-form";

export function UtilityAccountAddButton(props: { villas: PlaceChoice[]; projects: PlaceChoice[] }) {
  return (
    <ModalFirstAddButton
      label="New account"
      modalTitle="New account"
      formComponent={UtilityAccountForm}
      formProps={props}
      newRouteHref="/dashboard/utilities/accounts/new"
      size="lg"
      testId="utility-account-add-trigger"
    />
  );
}

export function UtilityAccountEditButton({ account }: { account: UtilityAccountRow }) {
  return <ModalFirstAddButton label="Change" modalTitle="Change the account" formComponent={UtilityAccountForm} formProps={{ account }} size="lg" variant="secondary" hideIcon />;
}

export function UtilityAccountStatusButton({ id, closed }: { id: string; closed: boolean }) {
  return closed ? (
    <ActButton action={setUtilityAccountStatusAction} values={{ id, status: "active" }} label="Open it again" />
  ) : (
    <ActButton
      action={setUtilityAccountStatusAction}
      values={{ id, status: "archived" }}
      label="Close"
      look="btn-ghost"
      confirm={{ text: "Close this account? Its readings and bills stay, but nobody will be asked to read or pay it." }}
    />
  );
}
