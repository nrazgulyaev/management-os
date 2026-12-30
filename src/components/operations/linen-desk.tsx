"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus } from "lucide-react";
import { fieldWords, type FieldLang } from "@/features/field/i18n";
import { addDirtyLinenAction, linenBackAction, sendLinenAction, type LinenResult } from "@/features/operations/linen-actions";
import { LINEN_KINDS, linenMissing, linenTotal, linenWord, linenWords, type LinenCount, type LinenKind } from "@/features/operations/linen-pure";

export interface LoadView {
  id: string;
  laundry: string | null;
  since: string;
  by: string | null;
  late: boolean;
  items: LinenCount;
}

/** Dirty linen, what is at the laundry, and what came back. The same on the phone and in the office. */
export function LinenDesk({ lang, dirty, away, laundry, canSend, children }: { lang: FieldLang; dirty: LinenCount; away: LoadView[]; laundry: string | null; canSend: boolean; children?: React.ReactNode }) {
  const t = fieldWords(lang);
  const [adding, setAdding] = React.useState<LinenCount>({});
  const [name, setName] = React.useState(laundry ?? "");
  const [counting, setCounting] = React.useState<string | null>(null);
  const { busy, failed, run } = useRun(t.failed);
  const total = linenTotal(dirty);

  return (
    <div className="linen">
      <section className="pile">
        <header>
          <h2>{t.dirtyLinen}</h2>
          <b>
            {total}
            <small>{t.dirtyNow}</small>
          </b>
        </header>
        <Counter lang={lang} value={adding} onChange={setAdding} floor={(k) => -(dirty[k] ?? 0)} now={dirty} />
        {LINEN_KINDS.some((k) => adding[k]) ? (
          <button type="button" className="fl-big" disabled={busy} onClick={() => run(() => addDirtyLinenAction(adding), () => setAdding({}))}>
            {t.addIt}
          </button>
        ) : total === 0 ? (
          <p className="none">{t.noDirty}</p>
        ) : (
          canSend && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => sendLinenAction({ laundry: name }));
              }}
            >
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t.laundryName} aria-label={t.laundryName} />
              <button type="submit" className="fl-big" disabled={busy}>
                {t.sendLaundry}
              </button>
            </form>
          )
        )}
      </section>
      {failed && (
        <p className="fl-error" role="alert">
          {failed}
        </p>
      )}
      {away.map((l) => (
        <section key={l.id} className="load" data-late={l.late ? "" : undefined}>
          <header>
            <div>
              <h2>{l.laundry || t.atLaundry}</h2>
              <p>{[`${t.since} ${l.since}`, l.by].filter(Boolean).join(", ")}</p>
            </div>
            <b>{linenTotal(l.items)}</b>
          </header>
          {counting === l.id ? (
            <CameBack lang={lang} sent={l.items} busy={busy} onSave={(back) => run(() => linenBackAction({ loadId: l.id, back }), () => setCounting(null))} />
          ) : (
            <>
              <p className="what">{linenWords(l.items, lang)}</p>
              {canSend && (
                <button type="button" className="fl-second" onClick={() => setCounting(l.id)}>
                  {t.cameBack}
                </button>
              )}
            </>
          )}
        </section>
      ))}
      {children}
    </div>
  );
}

function CameBack({ lang, sent, busy, onSave }: { lang: FieldLang; sent: LinenCount; busy: boolean; onSave: (back: LinenCount) => void }) {
  const t = fieldWords(lang);
  // Everything came back until somebody says otherwise.
  const [back, setBack] = React.useState<LinenCount>(sent);
  const missing = linenMissing(sent, back);
  return (
    <>
      <p className="what">{t.countBack}</p>
      <Counter lang={lang} value={back} onChange={setBack} floor={() => 0} kinds={LINEN_KINDS.filter((k) => sent[k])} />
      <p className="sum" data-bad={linenTotal(missing) > 0 ? "" : undefined}>
        {linenTotal(missing) > 0 ? `${t.missing}: ${linenWords(missing, lang)}` : t.allBack}
      </p>
      <button type="button" className="fl-big" disabled={busy} onClick={() => onSave(back)}>
        {t.save}
      </button>
    </>
  );
}

function Counter({ lang, value, onChange, floor, now, kinds = LINEN_KINDS }: { lang: FieldLang; value: LinenCount; onChange: (v: LinenCount) => void; floor: (k: LinenKind) => number; now?: LinenCount; kinds?: LinenKind[] }) {
  const t = fieldWords(lang);
  return (
    <ul>
      {kinds.map((k) => {
        const n = value[k] ?? 0;
        const set = (to: number) => onChange({ ...value, [k]: Math.min(500, Math.max(floor(k), to)) });
        return (
          <li key={k}>
            <span>
              {linenWord(k, lang)}
              {now?.[k] ? <small>{now[k]}</small> : null}
            </span>
            <button type="button" aria-label={`${t.less}: ${linenWord(k, lang)}`} disabled={n <= floor(k)} onClick={() => set(n - 1)}>
              <Minus aria-hidden />
            </button>
            <output data-on={n !== 0 ? "" : undefined}>{now && n > 0 ? `+${n}` : n}</output>
            <button type="button" aria-label={`${t.more}: ${linenWord(k, lang)}`} onClick={() => set(n + 1)}>
              <Plus aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function useRun(message: string) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  async function run(fn: () => Promise<LinenResult>, after?: () => void) {
    setBusy(true);
    setFailed(null);
    const ok = await fn().then((r) => r.ok, () => false);
    setBusy(false);
    if (!ok) return setFailed(message);
    after?.();
    router.refresh();
  }
  return { busy, failed, run };
}
