import { StateDot } from "@/components/dashboard/work-page";
import { SubmitButton } from "@/components/admin/submit-button";
import { reactivateOwnerAccessGrantAction, revokeOwnerAccessGrantAction } from "@/features/access-grants/actions";
import type { OwnerAccessGrantRow } from "@/features/access-grants/services";
import { showDate } from "@/lib/display";

export const GRANT_WORDS: Record<OwnerAccessGrantRow["grantType"], string> = {
  owner_portal: "Everything in the cabinet",
  investor_readonly: "Looks only, as an investor",
  finance_approver: "Looks and approves money",
};

/** Logins that open an owner's cabinet: seen from the owner's side or from the login's side. */
export function AccessList({ grants, by }: { grants: OwnerAccessGrantRow[]; by: "owner" | "login" }) {
  return (
    <ul className="stays access">
      {[...grants]
        .sort((a, b) => Number(b.status === "active") - Number(a.status === "active"))
        .map((g) => {
          const open = g.status === "active";
          return (
            <li key={g.id} data-past={open ? undefined : true}>
              <div className="who">
                <b>{by === "owner" ? g.appUserName : g.ownerName}</b>
                <small>{by === "owner" ? g.appUserEmail : GRANT_WORDS[g.grantType]}</small>
              </div>
              <div className="when">
                <b>{by === "owner" ? GRANT_WORDS[g.grantType] : `Since ${showDate(g.grantedAt)}`}</b>
                <small>
                  {[by === "owner" ? `since ${showDate(g.grantedAt)}` : "", g.grantedByName ? `opened by ${g.grantedByName}` : "", g.notes ?? ""].filter(Boolean).join(", ")}
                </small>
              </div>
              <StateDot tone={open ? "ok" : "quiet"}>{open ? "Open" : `Closed${g.revokedAt ? ` ${showDate(g.revokedAt)}` : ""}`}</StateDot>
              <form
                className="quiet-acts"
                action={async (formData: FormData) => {
                  "use server";
                  formData.set("id", g.id);
                  await (open ? revokeOwnerAccessGrantAction : reactivateOwnerAccessGrantAction)(null, formData);
                }}
              >
                <SubmitButton variant="ghost">{open ? "Close access" : "Open again"}</SubmitButton>
              </form>
            </li>
          );
        })}
    </ul>
  );
}
