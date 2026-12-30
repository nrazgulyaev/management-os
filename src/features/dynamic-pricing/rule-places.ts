/** Projects and villas a set of price rules can be made for. */
export function rulePlaces(villas: { id: string; unitCode: string; name: string | null; projectId: string; projectName: string; status: string }[]) {
  const live = villas.filter((v) => v.status !== "archived");
  return {
    projects: [...new Map(live.map((v) => [v.projectId, { id: v.projectId, label: v.projectName }])).values()],
    villas: live.map((v) => ({ id: v.id, label: v.name && v.name !== v.unitCode ? `${v.unitCode}, ${v.name}` : v.unitCode })),
  };
}
