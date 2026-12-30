import Link from "next/link";
import type { CatalogServiceRow } from "@/features/guest-services/services";
import { kindSaid, menuPrice } from "@/features/guest-services/service-words";

/** The services as a printed menu: groups, a name and a few words, the price on the right. */
export function ServiceMenu({ services, action }: { services: CatalogServiceRow[]; action?: (s: CatalogServiceRow) => React.ReactNode }) {
  const groups = new Map<string, CatalogServiceRow[]>();
  for (const s of services) groups.set(s.categoryName ?? "Other", [...(groups.get(s.categoryName ?? "Other") ?? []), s]);
  return (
    <div className="svc-menu">
      {[...groups].map(([name, rows]) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul>
            {rows.map((s) => {
              const price = menuPrice(s);
              const cost = s.internalCostMinor;
              const ours = cost !== null && s.basePriceMinor > 0n ? Math.round((Number(s.basePriceMinor - cost) / Number(s.basePriceMinor)) * 100) : null;
              return (
                <li key={s.id} data-off={s.status !== "active" || undefined}>
                  <div className="what">
                    <Link href={`/dashboard/guest-services/catalog/${s.id}`}>{s.name}</Link>
                    <small>
                      {[
                        s.shortDescription ?? kindSaid(s.serviceType),
                        s.optionCount > 0 && `${s.optionCount} ${s.optionCount === 1 ? "choice" : "choices"}`,
                        s.villaCode ? `only ${s.villaCode}` : s.projectName && `only ${s.projectName}`,
                        !s.guestVisible && "hidden from guests",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <div className="cost">
                    <b>{price.sum}</b>
                    <small>{[price.unit, ours !== null && `${ours}% ours`].filter(Boolean).join(", ")}</small>
                  </div>
                  {action && <div className="do">{action(s)}</div>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
