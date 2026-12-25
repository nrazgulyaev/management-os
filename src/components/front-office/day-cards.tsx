import { dayCard } from "@/features/front-office/day-cards";
import type { Desk } from "@/features/front-office/desk";
import type { DeskSectionId } from "@/features/workspace/role-home";

/** Today in figures: the total, then what it is made of. Each card jumps to its list. */
export function DayCards({ desk, ids }: { desk: Desk; ids: DeskSectionId[] }) {
  return (
    <nav className="day-cards" aria-label="Today">
      {ids.map((id) => {
        const c = dayCard(id, desk);
        return (
          <a key={id} href={`#desk-${id}`} className="day-card">
            <span className="k">{c.label}</span>
            <span className="v">{c.failed && c.total === 0 ? "?" : c.total}</span>
            <span className="mix" aria-hidden>
              {c.parts.map((p) => <i key={p.text} data-tone={p.tone} style={{ flex: p.n }} />)}
            </span>
            <span className="parts">
              {c.failed && c.total === 0 ? (
                <span className="part">Could not be loaded</span>
              ) : c.parts.length === 0 ? (
                <span className="part">Nothing today</span>
              ) : (
                c.parts.map((p) => (
                  <span key={p.text} className="part" data-tone={p.tone}>
                    <b>{p.n}</b> {p.text}
                  </span>
                ))
              )}
            </span>
          </a>
        );
      })}
    </nav>
  );
}

export function DayCardsSkeleton({ n }: { n: number }) {
  return (
    <div className="day-cards" aria-hidden>
      {Array.from({ length: n }, (_, i) => <div key={i} className="day-card is-loading" />)}
    </div>
  );
}
