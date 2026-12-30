/** Where a plan's price works. */
export function planScope(p: { villaCode: string | null; projectName: string | null }): string {
  if (p.villaCode) return `Villa ${p.villaCode}`;
  return p.projectName ? `All villas of ${p.projectName}` : "Villas outside any project";
}
