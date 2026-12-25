import { fieldWords, type FieldLang } from "@/features/field/i18n";
import type { VillaPlan } from "@/features/operations/cleaning-plan";

const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);

/** Planned hours of a task: it ends at its due time. */
export function taskHours(task: { dueAt: string | null; estimatedMinutes: number | null }): { start: string; end: string } | null {
  if (!task.dueAt || !task.estimatedMinutes) return null;
  const end = new Date(task.dueAt);
  return { start: hhmm(new Date(end.getTime() - task.estimatedMinutes * 60_000)), end: hhmm(end) };
}

/** Who is in the villa now and who comes next. Times only, no names. */
export function VillaVisit({ villa, lang }: { villa: VillaPlan; lang: FieldLang }) {
  const t = fieldWords(lang);
  const out = villa.leaving && villa.leaving.bookingId ? villa.leaving : null;
  const next = villa.arriving && !villa.arriving.here ? villa.arriving : null;
  const inside = out?.state === "inside" || villa.staying;
  if (!out && !next && !inside) return null;
  return (
    <div className="fl-visit">
      {out && (
        <span data-tone={out.state === "left" ? "ok" : undefined}>
          {out.state === "left" ? t.guestLeft : t.guestLeaves}
          {out.state !== "left" && <b>{hhmm(out.at)}</b>}
        </span>
      )}
      {next && (
        <span data-tone="hot">
          {t.newGuest}
          <b>{hhmm(next.at)}</b>
          {villa.guests > 0 && <small>{`${villa.guests} ${t.people}`}</small>}
        </span>
      )}
      {inside && !out && <p>{t.guestStays}</p>}
    </div>
  );
}
