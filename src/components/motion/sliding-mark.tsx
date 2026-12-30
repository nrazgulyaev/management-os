"use client";

import * as React from "react";

/**
 * The highlight of the open tab, which slides to the next one instead of
 * jumping. Put it first in the container of the tabs; the open tab has the
 * class `on`. Until it is measured (and without JavaScript) the tab keeps its
 * own background. Styles: `.sliding-mark` in styles/soft-motion.css.
 */
export function SlidingMark({ at }: { at: string | null | undefined }) {
  const ref = React.useRef<HTMLSpanElement>(null);

  React.useLayoutEffect(() => {
    const mark = ref.current;
    const box = mark?.parentElement;
    if (!mark || !box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>(":scope > .on");
      if (!on || !on.offsetWidth) {
        delete box.dataset.mark;
        return;
      }
      mark.style.width = `${on.offsetWidth}px`;
      mark.style.height = `${on.offsetHeight}px`;
      mark.style.translate = `${on.offsetLeft}px ${on.offsetTop}px`;
      if (box.dataset.mark) return;
      // first time: appear in place, slide only from the next change on
      mark.style.transition = "none";
      box.dataset.mark = "on";
      void mark.offsetWidth;
      mark.style.transition = "";
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(box);
    for (const tab of box.children) if (tab !== mark) watch.observe(tab);
    return () => watch.disconnect();
  }, [at]);

  return <span ref={ref} className="sliding-mark" aria-hidden="true" />;
}
