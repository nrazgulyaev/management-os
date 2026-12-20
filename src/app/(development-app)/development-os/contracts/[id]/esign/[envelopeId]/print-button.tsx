"use client";

export function PrintButton() {
  return (
    <button type="button" className="btn btn-sm border border-line-soft text-ink print:hidden" onClick={() => window.print()}>
      Print
    </button>
  );
}
