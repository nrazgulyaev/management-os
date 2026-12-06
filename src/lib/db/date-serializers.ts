/** Not "server-only": pure, imported by tests. */
/**
 * drizzle's postgres-js driver installs pass-through serializers for the
 * date/time OIDs (it converts Dates itself in the query builder). postgres-js
 * infers OID 1184 for a JS `Date` passed as a raw `sql\`${date}\`` param, so
 * the Date reached the wire encoder untouched and every such raw query threw
 * `The "string" argument must be of type string … Received an instance of
 * Date` — e.g. the notification-delivery claim (`scheduled_for <= ${now}`),
 * which failed on its first scheduled run (PLAT-1 follow-up). Serialize Dates
 * to ISO strings; strings from the query builder pass through unchanged.
 */
export function allowDateParamsInRawSql(client: {
  options: { serializers: Record<string, (v: unknown) => unknown> };
}): void {
  const toWire = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
  for (const oid of ["1184", "1082", "1083", "1114", "1182", "1185", "1115", "1231"]) {
    client.options.serializers[oid] = toWire;
  }
}
