/** The code of a service, its choice or a group, made from the name. People never see it. */
export function keyOf(name: string, max = 60): string {
  const key = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, max)
    .replace(/^-|-$/g, "");
  if (key.length >= 2) return key;
  // A name without Latin letters still needs a steady code of its own.
  const sum = [...name.trim()].reduce((n, ch) => (n * 31 + (ch.codePointAt(0) ?? 0)) >>> 0, 7);
  return `s-${sum.toString(36)}`;
}
