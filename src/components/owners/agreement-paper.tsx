import type { AgreementTerms } from "@/features/owner-agreements/pure";
import { isUnlimited } from "@/features/owner-stays/policy";
import { acText } from "@/features/villas/ac-pure";
import { showDate } from "@/lib/display";

const line = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(", ");

/** The agreement as both sides read it. The same page for us and for the owner. */
export function AgreementPaper({ terms: t, fileHref }: { terms: AgreementTerms; fileHref: string | null }) {
  const facts = [
    ["Starts", showDate(t.startsOn)],
    ["Ends", t.endsOn ? showDate(t.endsOn) : "Runs until one side ends it"],
    ["Management fee", `${t.feePct}% of net income`],
    ["Notice", t.noticeDays === null ? null : `${t.noticeDays} days`],
    ["Free nights for the owner", t.freeNights === null ? null : isUnlimited(t.freeNights) ? "No limit. The service charge is always paid" : `${t.freeNights} a year in each villa`],
  ].filter(([, v]) => v);
  return (
    <article className="agr-paper">
      <header>
        <h2>Management agreement</h2>
        <span>{t.number}</span>
      </header>
      <div className="agr-sides">
        <section>
          <h3>The manager</h3>
          <b data-none={t.company.legalName ? undefined : ""}>{t.company.legalName ?? "Our company is not filled in yet"}</b>
          <p>{line(t.company.registrationNumber && `NIB ${t.company.registrationNumber}`, t.company.taxId && `NPWP ${t.company.taxId}`)}</p>
          <p>{t.company.address}</p>
          {t.company.signatoryName && <p>Represented by {line(t.company.signatoryName, t.company.signatoryTitle)}</p>}
        </section>
        <section>
          <h3>The owner</h3>
          <b>{t.owner.company ?? t.owner.name}</b>
          {t.owner.company && <p>Represented by {t.owner.name}</p>}
        </section>
      </div>
      <dl>
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <section>
        <h3>{t.villas.length === 1 ? "The villa" : "The villas"}</h3>
        <ul className="agr-villas">
          {t.villas.map((v) => (
            <li key={v.id}>
              <b>{v.name ?? v.code}</b>
              <span>{line(v.name && v.code, v.complex, v.bedrooms > 0 && `${v.bedrooms} ${v.bedrooms === 1 ? "bedroom" : "bedrooms"}`)}</span>
              <span data-none={v.areaSqm ? undefined : ""}>{v.areaSqm ? `${v.areaSqm} m²` : "Area not entered"}</span>
              <span data-none={v.ac.length ? undefined : ""}>{v.ac.length ? `Air conditioners ${acText(v.ac)}` : "Air conditioners not counted"}</span>
            </li>
          ))}
        </ul>
      </section>
      {t.included && (
        <section>
          <h3>What the service charge includes</h3>
          <p className="case-text">{t.included}</p>
        </section>
      )}
      {t.special && (
        <section>
          <h3>Special terms</h3>
          <p className="case-text">{t.special}</p>
        </section>
      )}
      <section className="agr-file">
        <h3>The contract</h3>
        {t.file && fileHref ? (
          <a href={fileHref} target="_blank" rel="noopener noreferrer">
            Open {t.file.name}
          </a>
        ) : (
          <p>No file attached. The terms above are the whole agreement.</p>
        )}
      </section>
    </article>
  );
}
