/** The five stages of a project in Development OS. A plain outline, not a product screen. */
const STAGES = [
  ["Land and permits", "Parcels, permits and drawings"],
  ["Design and budget", "Specifications, quantities and the budget"],
  ["Construction", "Schedule, site reports and quality checks"],
  ["Sales", "From reservation to a signed contract"],
  ["Handover", "The villa moves to its management company"],
] as const;

export function ProjectStages() {
  return (
    <ol className="m-0 p-0 list-none grid grid-cols-1 gap-8 md:grid-cols-5 md:gap-6">
      {STAGES.map(([title, body], i) => (
        <li key={title} className="flex gap-4 md:flex-col md:gap-0">
          <div className="flex items-center gap-3 shrink-0 self-start md:self-stretch md:mb-5">
            <span className="osx-num">{i + 1}</span>
            <span aria-hidden="true" className="hidden md:block h-px flex-1" style={{ background: i < STAGES.length - 1 ? "var(--os-mute)" : "transparent", opacity: 0.5 }} />
          </div>
          <div>
            <h3 className="osx-h3">{title}</h3>
            <p className="osx-body m-0 mt-1.5">{body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
