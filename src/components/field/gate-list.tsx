import { fieldWords, type FieldLang } from "@/features/field/i18n";
import { listArrivals, listDepartures } from "@/features/front-office/services";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import { requireOrgId } from "@/features/auth/require-org";

const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);
/** A guest without a name is shown by e-mail elsewhere; the gate does not need it. */
const nameOf = (display: string, lang: FieldLang) => (display.includes("@") ? fieldWords(lang).guest : display);

/** For the guard: who comes in and who leaves today. Names, villas and times only. */
export async function GateList({ lang }: { lang: FieldLang }) {
  const t = fieldWords(lang);
  const now = new Date();
  const [arrivals, departures, plan] = await Promise.all([
    listArrivals(now, { includeCheckedIn: true }),
    listDepartures(now, { desk: true }),
    requireOrgId().then((org) => loadCleaningPlan(org)).catch(() => null),
  ]);
  const villa = (id: string) => plan?.villas.find((v) => v.villaId === id);
  const coming = arrivals.map((a) => {
    const here = a.bookingStatus === "checked_in";
    const at = villa(a.villaId)?.arriving?.at;
    return { id: a.bookingId, code: a.villaCode, name: nameOf(a.guestDisplay, lang), people: a.guestsCount, done: here, state: here ? t.guestHere : null, time: at && hhmm(at) };
  });
  const leaving = departures.map((d) => {
    const left = d.bookingStatus === "checked_out";
    const at = d.expectedCheckoutAt ? new Date(d.expectedCheckoutAt) : villa(d.villaId)?.leaving?.at;
    return { id: d.bookingId, code: d.villaCode, name: nameOf(d.guestDisplay, lang), people: 0, done: left, state: left ? t.guestLeft : null, time: at && hhmm(at) };
  });
  return (
    <>
      {[
        { title: t.comingToday, none: t.nobodyComes, rows: coming },
        { title: t.leavingToday, none: t.nobodyLeaves, rows: leaving },
      ].map(({ title, none, rows }) => (
        <section key={title} className="fl-gate">
          <h2>
            {title} <span>{rows.length}</span>
          </h2>
          {rows.length === 0 && <p>{none}</p>}
          <ul>
            {[...rows]
              .sort((a, b) => Number(a.done) - Number(b.done) || (a.time ?? "").localeCompare(b.time ?? ""))
              .map((r) => (
                <li key={r.id} data-done={r.done ? "" : undefined}>
                  <b>{r.code ?? "–"}</b>
                  <span>
                    {r.name}
                    {r.people > 0 && <small>{`${r.people} ${t.people}`}</small>}
                  </span>
                  <em>{r.state ?? r.time}</em>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}
