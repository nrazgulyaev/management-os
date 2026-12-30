"use client";

import * as React from "react";

/** React 19 empties a form after its action answers, even when the answer is
 *  "fix this field". Put inside a form, this keeps what the person typed. */
export function KeepTyped() {
  const here = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const form = here.current?.closest("form");
    const keep = (e: Event) => e.target === form && e.preventDefault();
    form?.addEventListener("reset", keep);
    return () => form?.removeEventListener("reset", keep);
  }, []);
  return <span ref={here} hidden aria-hidden />;
}
