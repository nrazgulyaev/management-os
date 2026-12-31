import { requireOrgId } from "@/features/auth/require-org";
import { loadTeamWeek } from "@/features/operations/team-week";
import { hours } from "@/features/operations/team-week-pure";
import { workMinutes } from "@/features/operations/workday-pure";
import { stayDay } from "@/lib/stay-dates";
import { MoveCleaningButton } from "@/components/operations/cleaning/buttons";
import { ArrangeButton } from "./arrange-button";

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

/** The coming seven days of everybody, how full they are, and what does not fit. */
export async function TeamWeek() {
  const { dates, people, warnings, board } = await loadTeamWeek(await requireOrgId());
  const day = board.team ? workMinutes(board.team.norms) : 0;
  if (people.length === 0 || day === 0) return <p className="tw-none">Add a cleaner or a gardener to the team, and their week appears here.</p>;
  return (
    <>
      {warnings.length > 0 ? (
        <ul className="tw-warn">
          {warnings.map((w) => (
            <li key={w.key} data-urgent={w.urgent || undefined}>
              <div>
                <h3>{w.title}</h3>
                {w.lines.map((l) => (
                  <p key={l}>{l}</p>
                ))}
              </div>
              {w.fix?.kind === "arrange" && <ArrangeButton visits={w.fix.visits} />}
              {w.fix?.kind === "move" && (
                <div className="acts">
                  {w.fix.tasks.slice(0, 4).map((t) => (
                    <MoveCleaningButton key={t.id} taskId={t.id} label={`Move ${t.villa} to a free day`} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="tw-none">Everything planned for these days fits.</p>
      )}
      <div className="tw-scroll">
        <table className="tw">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Person</span>
              </th>
              {dates.map((d) => (
                <th key={d} scope="col">
                  {weekday(d)}
                  <b>{stayDay(d)}</b>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={`${p.role}-${p.id}`}>
                <th scope="row">
                  <b>{p.name}</b>
                  <small>{p.role === "cleaner" ? "Cleaning" : "Pools and gardens"}</small>
                </th>
                {p.days.map((d) => {
                  const all = d.planned + d.suggested;
                  const share = (n: number) => `${Math.min(100, Math.round((n / day) * 100))}%`;
                  return (
                    <td key={d.date}>
                      <div className="cell" data-off={(d.off && d.visits === 0) || undefined} data-over={d.over || undefined}>
                        <i className="maybe" style={{ height: share(all) }} aria-hidden />
                        <i style={{ height: share(d.planned) }} aria-hidden />
                        {d.off && d.visits === 0 ? (
                          <span>Day off</span>
                        ) : d.visits === 0 ? (
                          <span>Free</span>
                        ) : (
                          <>
                            <b>{d.visits}</b>
                            <span>{hours(all)}</span>
                          </>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tw-key">
        The large figure is the number of villas and visits. A full cell is {hours(day)} of work, the ways between villas included. The lighter part is suggested and not given out yet.
      </p>
    </>
  );
}
