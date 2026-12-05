/**
 * Read a jsonb value that should be an array. Accepts the array itself or a
 * double-encoded JSON string holding one (PROD-9); anything else → [].
 */
export function asJsonArray<T>(value: unknown): T[] {
  let v = value;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? (v as T[]) : [];
}
