import { VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { GroupButton, MemberButton, RemoveGroupButton, RemoveMemberButton, type Level } from "@/components/owner-stays/stay-forms";
import { listEquivalenceGroups, listEquivalenceMembers } from "@/features/owner-stays/services";
import { StaysHead, loadVillas } from "../_parts";

export const metadata = { title: "Similar villas" };
export const dynamic = "force-dynamic";

export default async function SimilarVillasPage() {
  const [all, { photos, nameOf, complexes, places, canMove }] = await Promise.all([listEquivalenceGroups(), loadVillas()]);
  const groups = await Promise.all(
    all.filter((g) => g.status === "active").map(async (g) => ({ ...g, members: (await listEquivalenceMembers(g.id)).filter((m) => m.status === "active") })),
  );
  const single = groups.some((g) => g.members.length === 1);

  return (
    <div className="work">
      <StaysHead
        on="/equivalence-groups"
        title="Similar villas"
        lead="When an owner wants the nights of a guest, we offer the guest a villa from the same group, as good or better."
        actions={canMove && <GroupButton complexes={complexes} />}
      />
      {groups.length === 0 ? (
        <WorkEmpty photo="project-aerial" title="No groups yet">
          Put villas that can replace each other into one group. For example, all two-bedroom villas with a pool.
        </WorkEmpty>
      ) : (
        groups.map((g) => {
          const ranks = [...new Set(g.members.map((m) => m.qualityRank))].sort((a, b) => a - b);
          const levels: Level[] = ranks.map((rank) => ({ rank, names: g.members.filter((m) => m.qualityRank === rank).map((m) => nameOf(m.villaId, m.villaCode)) }));
          const others = places.filter((p) => !g.members.some((m) => m.villaId === p.id));
          return (
            <WorkCard
              key={g.id}
              title={g.name}
              count={g.members.length}
              note={g.description ?? g.projectName ?? undefined}
              aside={
                canMove && (
                  <span className="acts">
                    {others.length > 0 && <MemberButton groupId={g.id} villas={others} levels={levels} />}
                    <GroupButton complexes={complexes} group={g} />
                    <RemoveGroupButton id={g.id} name={g.name} />
                  </span>
                )
              }
            >
              {g.members.length === 0 ? (
                <p className="case-none">Add at least two villas, so that there is somewhere to move a guest.</p>
              ) : (
                <ol className="levels">
                  {ranks.map((rank, i) => (
                    <li key={rank}>
                      <h3>{ranks.length === 1 ? "All of one level" : i === 0 ? "The best" : i === ranks.length - 1 ? "Simpler" : "In between"}</h3>
                      <ul className="stays swaps">
                        {g.members
                          .filter((m) => m.qualityRank === rank)
                          .map((m) => {
                            const name = nameOf(m.villaId, m.villaCode);
                            return (
                              <li key={m.id}>
                                <VillaThumb url={photos[m.villaId]} code={m.villaCode} />
                                <div className="who">
                                  <b>{name}</b>
                                  <small>{m.notes ?? m.villaCode}</small>
                                </div>
                                {canMove && (
                                  <span className="acts">
                                    {g.members.length > 1 && <MemberButton groupId={g.id} villas={[]} levels={levels} member={{ villaId: m.villaId, name, rank, notes: m.notes }} />}
                                    <RemoveMemberButton id={m.id} name={name} />
                                  </span>
                                )}
                              </li>
                            );
                          })}
                      </ul>
                    </li>
                  ))}
                </ol>
              )}
            </WorkCard>
          );
        })
      )}
      {single && <p className="case-none">A group with one villa does nothing: there is nowhere to move a guest.</p>}
    </div>
  );
}
