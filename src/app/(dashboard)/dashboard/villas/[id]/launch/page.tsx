import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { villaLaunchReadiness, type LaunchStep } from "@/features/villas/launch-readiness";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Before the first sale" };
export const dynamic = "force-dynamic";

function Steps({ steps }: { steps: LaunchStep[] }) {
  return (
    <ul className="stays launch">
      {steps.map((s) => (
        <li key={s.key}>
          <div className="who">
            <b>{s.title}</b>
          </div>
          <div className="said">{s.detail}</div>
          <StateDot tone={s.done ? "ok" : s.mandatory ? "danger" : "warn"}>{s.done ? "Done" : s.mandatory ? "Needed for sale" : "Better to have"}</StateDot>
          <div className="acts">
            {s.links.map((l, i) => (
              <Link key={l.href + l.label} href={l.href} className={!s.done && i === 0 ? "btn btn-sm btn-primary" : "btn btn-sm btn-ghost"}>
                {l.label}
              </Link>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function VillaLaunchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const data = await safeQuery("villa.launch", villaLaunchReadiness(organizationId, id), undefined);
  if (data === null) notFound();
  if (!data) {
    return (
      <div className="work">
        <WorkHead crumb={{ href: `/dashboard/villas/${id}`, label: "Villa" }} title="Before the first sale" />
        <p role="alert" className="case-none">
          The list did not load. Reload the page.
        </p>
      </div>
    );
  }
  const left = data.steps.filter((s) => !s.done).sort((a, b) => Number(b.mandatory) - Number(a.mandatory));
  const done = data.steps.filter((s) => s.done);
  const blocking = left.filter((s) => s.mandatory).length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: `/dashboard/villas/${id}`, label: data.villaName }} title="Before the first sale" lead="What this villa needs before guests can book it on the platforms." />
      <FigureStrip
        lead={{ label: "Ready", value: `${data.percent}%`, share: data.percent / 100, sub: blocking === 0 ? "Sales can be switched on" : "Sales cannot be switched on yet" }}
        rest={[
          { label: "Needed for sale", value: blocking, sub: blocking ? "steps are left" : "nothing is left", tone: blocking ? "danger" : "ok" },
          { label: "Better to have", value: left.length - blocking, sub: "steps are left" },
          { label: "Done", value: `${done.length} of ${data.steps.length}` },
        ]}
      />
      {left.length > 0 && (
        <WorkCard title="Left to do" count={left.length}>
          <Steps steps={left} />
        </WorkCard>
      )}
      {done.length > 0 && (
        <WorkCard title="Done" count={done.length}>
          <Steps steps={done} />
        </WorkCard>
      )}
      <WorkLinks
        label="Next to it"
        links={[
          { href: `/dashboard/villas/${id}/listing`, label: "Text for the platforms" },
          { href: `/dashboard/villas/${id}/availability`, label: "Days and prices" },
        ]}
      />
    </div>
  );
}
