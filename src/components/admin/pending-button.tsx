"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";

/**
 * A plain submit button that is disabled while its form's action runs, so a
 * double click cannot send the same form twice. For the design-system
 * `<Button>` use `SubmitButton`.
 */
export function PendingButton({ disabled, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { pending } = useFormStatus();
  return <button {...rest} type="submit" disabled={pending || disabled} aria-busy={pending || undefined} />;
}
