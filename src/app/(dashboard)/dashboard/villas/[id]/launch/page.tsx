import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { Card, SectionHeading } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireOrgId } from "@/features/auth/require-org";
import { villaLaunchReadiness } from "@/features/villas/launch-readiness";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Villa launch checklist" };
export const dynamic = "force-dynamic";

export default async function VillaLaunchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const data = await safeQuery("villa.launch", villaLaunchReadiness(organizationId, id), undefined);
  if (data === null) notFound();
  if (!data) {
    return (
      <Card padding="default">
        <p role="alert" className="m-0 text-sm text-ink">
          We could not load the checklist. Reload the page to try again.
        </p>
      </Card>
    );
  }
  const blocking = data.steps.filter((s) => s.mandatory && !s.done).length;

  return (
    <div className="max-w-[860px]">
      <SectionHeading
        eyebrow={`Villas · ${data.villaName} · launch`}
        title="Launch checklist"
        subtitle="What this villa needs before it is sold on the platforms. Each step opens the screen where you fill it in."
        actions={
          <Button asChild variant="secondary" className="h-11">
            <Link href={`/dashboard/villas/${id}`}>Back to villa</Link>
          </Button>
        }
      />
      <Card padding="default" className="mb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="display text-[30px] text-ink tabular-nums">{data.percent}% ready</span>
          <span className="text-sm text-ink-secondary">
            {blocking === 0
              ? "All required steps are done."
              : `${blocking} required ${blocking === 1 ? "step is" : "steps are"} missing, so sales cannot be switched on.`}
          </span>
        </div>
        <svg className="mt-3 block h-2 w-full overflow-hidden rounded-full" role="img" aria-label={`${data.percent}% ready`}>
          <rect width="100%" height="100%" className="fill-muted" />
          <rect width={`${data.percent}%`} height="100%" className="fill-accent" />
        </svg>
      </Card>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {data.steps.map((s) => (
          <li key={s.key}>
            <Card padding="default">
              <div className="flex items-start gap-3">
                {s.done ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
                ) : (
                  <CircleAlert className={`mt-0.5 h-5 w-5 shrink-0 ${s.mandatory ? "text-danger" : "text-warning"}`} aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="m-0 text-[15px] font-medium text-ink">{s.title}</h2>
                    <Badge tone={s.done ? "success" : s.mandatory ? "danger" : "warning"}>{s.done ? "Done" : "Missing"}</Badge>
                    <Badge tone="outline">{s.mandatory ? "Required" : "Recommended"}</Badge>
                  </div>
                  <p className="mb-0 mt-1 text-sm text-ink-secondary [overflow-wrap:anywhere]">{s.detail}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {s.links.map((l) => (
                      <Button key={l.href + l.label} asChild variant="secondary" className="h-auto min-h-11 max-w-full whitespace-normal py-2 text-left">
                        <Link href={l.href}>{l.label}</Link>
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ol>
    </div>
  );
}
