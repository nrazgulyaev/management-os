"use client";

import { useState } from "react";
import { ChecklistWindow } from "./checklist-window";

export function ChecklistTemplateAddButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        New checklist
      </button>
      {open && <ChecklistWindow onClose={() => setOpen(false)} />}
    </>
  );
}
