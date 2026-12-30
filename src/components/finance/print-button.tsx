"use client";

export function PrintButton() {
  return (
    <button type="button" className="btn btn-secondary sc-print" onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}
