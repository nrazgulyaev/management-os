/**
 * Form entries as an object with blank inputs left out, for create actions: an
 * untouched optional field posts "", which `.optional()` does not accept and
 * `z.coerce.number()` reads as 0.
 */
export function filledFields(formData: FormData): Record<string, FormDataEntryValue> {
  return Object.fromEntries([...formData.entries()].filter(([, v]) => v !== ""));
}
