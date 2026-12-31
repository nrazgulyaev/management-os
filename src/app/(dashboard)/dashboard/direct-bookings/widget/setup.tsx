"use client";

import * as React from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { widgetCode, type SiteLang, type WidgetOptions } from "@/features/booking-site/pure";

declare global {
  interface Window {
    ArconiqueBooking?: { scan(): void; mount(host: HTMLElement): void };
  }
}

const SCRIPT = "/book/widget.js";

/** The real widget, the same file guests get, working for the manager even while the site is off. */
function Look({ slug, options }: { slug: string; options: WidgetOptions }) {
  const box = React.useRef<HTMLDivElement>(null);
  const { view, villaId, lang, color } = options;
  React.useEffect(() => {
    const host = document.createElement("div");
    Object.assign(host.dataset, { arconiqueBooking: slug, preview: "", view, ...(villaId ? { villa: villaId } : {}), ...(lang ? { lang } : {}), ...(color ? { color } : {}) });
    box.current?.replaceChildren(host);
    if (window.ArconiqueBooking) window.ArconiqueBooking.scan();
    else if (!document.querySelector(`script[src="${SCRIPT}"]`)) document.head.append(Object.assign(document.createElement("script"), { src: SCRIPT, async: true }));
  }, [slug, view, villaId, lang, color]);
  return <div ref={box} className="widget-look" />;
}

export function WidgetSetup({ slug, origin, color, villas }: { slug: string; origin: string; color: string; villas: { id: string; name: string }[] }) {
  const [options, set] = React.useState<WidgetOptions>({ view: "bar", villaId: null, lang: null, color: null });
  const [said, setSaid] = React.useState<string | null>(null);
  const change = (o: Partial<WidgetOptions>) => {
    set((was) => ({ ...was, ...o }));
    setSaid(null);
  };
  const code = widgetCode(origin, slug, options);
  const copy = () =>
    (navigator.clipboard?.writeText(code) ?? Promise.reject()).then(
      () => setSaid("Copied."),
      () => setSaid("Select the code and copy it by hand."),
    );
  return (
    <main className="case-stack">
      <WorkCard title="How it looks">
        <Look slug={slug} options={options} />
      </WorkCard>
      <WorkCard title="Options">
        <div className="sheet-form site-form">
          <div className="two">
            <label>
              <span className="text-label">Shape</span>
              <select value={options.view} onChange={(e) => change({ view: e.target.value as WidgetOptions["view"] })}>
                <option value="bar">Dates and guests in a line</option>
                <option value="button">One button</option>
              </select>
            </label>
            <label>
              <span className="text-label">Villas</span>
              <select value={options.villaId ?? ""} onChange={(e) => change({ villaId: e.target.value || null })}>
                <option value="">All villas on the site</option>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <small>One villa suits that villa&apos;s own page.</small>
            </label>
            <label>
              <span className="text-label">Language</span>
              <select value={options.lang ?? ""} onChange={(e) => change({ lang: (e.target.value || null) as SiteLang | null })}>
                <option value="">Same as the page</option>
                <option value="en">English</option>
                <option value="ru">Russian</option>
                <option value="id">Indonesian</option>
              </select>
            </label>
            <label>
              <span className="text-label">Button colour</span>
              <span className="widget-color">
                <input type="color" value={options.color ?? color} onChange={(e) => change({ color: e.target.value })} />
                {options.color && (
                  <button type="button" className="btn btn-ghost" onClick={() => change({ color: null })}>
                    Use our colour
                  </button>
                )}
              </span>
            </label>
          </div>
        </div>
      </WorkCard>
      <WorkCard title="Code for your website">
        <ol className="widget-steps">
          <li>Copy the code.</li>
          <li>In your website editor add a block called HTML, Custom code or Embed where the widget should stand.</li>
          <li>Paste the code, publish the page and try your dates.</li>
        </ol>
        <pre className="widget-code" style={{ marginTop: 18 }}>
          {code}
        </pre>
        <div className="set-go">
          <button type="button" className="btn btn-primary" onClick={copy}>
            Copy the code
          </button>
          {said && (
            <span role="status" className="said">
              {said}
            </span>
          )}
        </div>
      </WorkCard>
    </main>
  );
}
