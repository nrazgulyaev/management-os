import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { UtilityAccountAddButton } from "@/components/utilities/account-add-button";
import { AccountRows } from "@/components/utilities/account-rows";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listProjects } from "@/features/projects/services";
import { loadUtilities } from "@/features/utilities/overview";
import { listUtilityAccounts } from "@/features/utilities/services";
import { KIND_KEYS, kindName } from "@/features/utilities/words";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Utility accounts" };
export const dynamic = "force-dynamic";

export default async function AccountsPage() {
  const [{ accounts, photos, names }, all, villas, projects, me] = await Promise.all([loadUtilities(1), listUtilityAccounts(), listVillas(), listProjects(), getCurrentUserContext()]);
  const closed = all.filter((a) => a.status !== "active");
  const add = hasPermission(me, "utilities.write") && (
    <UtilityAccountAddButton
      villas={villas.map((v) => ({ id: v.id, label: v.name && v.name !== v.unitCode ? `${v.name}, ${v.unitCode}` : v.unitCode }))}
      projects={projects.map((p) => ({ id: p.id, label: p.name }))}
    />
  );
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/utilities", label: "Utilities" }} title="Accounts" lead="One account is one contract with one company: electricity of a villa, internet of the complex." actions={add} />
      {all.length === 0 && (
        <WorkEmpty photo="villa-courtyard" title="No accounts yet" actions={add}>
          Add the electricity, water and internet of each villa.
        </WorkEmpty>
      )}
      {KIND_KEYS.map((kind) => {
        const list = accounts.filter((a) => a.utilityType === kind).sort((x, y) => Number(!x.villaId) - Number(!y.villaId) || x.place.localeCompare(y.place));
        return (
          list.length > 0 && (
            <WorkCard key={kind} id={kind} title={kindName(kind)} count={list.length}>
              <AccountRows accounts={list} photos={photos} />
            </WorkCard>
          )
        );
      })}
      {closed.length > 0 && (
        <WorkCard title="Closed" count={closed.length}>
          <ul className="money-lines">
            {closed.map((a) => (
              <li key={a.id} data-muted>
                <div>
                  <b>
                    <Link href={`/dashboard/utilities/accounts/${a.id}`}>{`${kindName(a.utilityType)}, ${(a.villaId && names.get(a.villaId)) || a.projectName || "whole company"}`}</Link>
                  </b>
                  <small>{[a.providerName, a.accountNumber].filter(Boolean).join(", ")}</small>
                </div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
