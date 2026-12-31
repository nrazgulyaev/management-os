"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Problem, Row } from "@/components/finance/finance-form";
import { AcFields, emptyAc } from "@/components/villas/villa-facts";
import { createComplexAction } from "@/features/villas/complex-actions";

const newType = () => ({ name: "", bedrooms: "2", count: "1", area: "", nightlyRateUsd: "", ac: emptyAc() });
type TypeRow = ReturnType<typeof newType>;

export function NewComplexForm() {
  const [state, action, pending] = useActionState(createComplexAction, null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [types, setTypes] = useState<TypeRow[]>(() => [newType()]);
  const put = (i: number, part: Partial<TypeRow>) => setTypes((all) => all.map((t, n) => (n === i ? { ...t, ...part } : t)));
  const total = types.reduce((n, t) => n + (Number(t.count) || 0), 0);
  const payload = JSON.stringify({
    name,
    location,
    types: types.map((t) => ({ ...t, bedrooms: Number(t.bedrooms) || 0, count: Number(t.count) || 0, nightlyRateUsd: t.nightlyRateUsd === "" ? undefined : Number(t.nightlyRateUsd) })),
  });

  return (
    <form action={action} className="complex-form">
      <input type="hidden" name="payload" value={payload} />
      <section className="work-card">
        <div className="fin-form">
          <Row label="Complex name">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Eternal Villas" required />
          </Row>
          <Row label="Location">
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Ubud, Bali" required />
          </Row>
        </div>
      </section>
      {types.map((t, i) => (
        <section key={i} className="work-card">
          <div className="head">
            <h2>{t.name || (i === 0 ? "First villa type" : "Next villa type")}</h2>
            {types.length > 1 && (
              <div className="aside">
                <button type="button" className="btn btn-ghost" onClick={() => setTypes((all) => all.filter((_, n) => n !== i))}>
                  Remove
                </button>
              </div>
            )}
          </div>
          <div className="fin-form villa-type">
            <Row label="Type name">
              <input value={t.name} onChange={(e) => put(i, { name: e.target.value })} placeholder="Garden villa, 2 bedrooms" required />
            </Row>
            <Row label="How many villas">
              <input type="number" min={1} max={100} value={t.count} onChange={(e) => put(i, { count: e.target.value })} required />
            </Row>
            <Row label="Bedrooms">
              <input type="number" min={0} max={50} value={t.bedrooms} onChange={(e) => put(i, { bedrooms: e.target.value })} />
            </Row>
            <Row label="Area of one villa, m²">
              <input inputMode="decimal" value={t.area} maxLength={9} onChange={(e) => put(i, { area: e.target.value })} />
            </Row>
            <Row label="Starting price a night, $ (optional)">
              <input type="number" min={0} value={t.nightlyRateUsd} onChange={(e) => put(i, { nightlyRateUsd: e.target.value })} />
            </Row>
            <AcFields value={t.ac} onChange={(ac) => put(i, { ac })} label="Air conditioners in one villa" />
          </div>
        </section>
      ))}
      <Problem>{state && !state.ok ? state.error : null}</Problem>
      <div className="complex-end">
        <button type="button" className="btn btn-secondary" onClick={() => setTypes((all) => [...all, newType()])}>
          Add another villa type
        </button>
        <span />
        <Link href="/dashboard/projects" className="btn btn-ghost">
          Cancel
        </Link>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Creating…" : `Create complex with ${total} ${total === 1 ? "villa" : "villas"}`}
        </button>
      </div>
    </form>
  );
}
