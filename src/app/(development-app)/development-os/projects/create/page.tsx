import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { NewProjectClient } from "./_new-project-client";

export const metadata: Metadata = {
  title: "New project · Development OS",
};
export const dynamic = "force-dynamic";

/**
 * Create-project surface for the "New project +" buttons. It lives at
 * `/create` because `/new` is a retired route that redirects to the list.
 */
export default function NewProjectPage() {
  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/projects">Projects</Link> /{" "}
            <span>New</span>
          </div>
          <h1>New project</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Creates the project with its development details and a first
            land-sourcing phase. Budget, team and schedule are set up on the
            project page afterwards.
          </p>
        </div>
        <div className="actions">
          <Button asChild variant="secondary">
            <Link href="/development-os/projects">
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
              Projects
            </Link>
          </Button>
        </div>
      </div>

      <div>
        <div className="label mb-2.5">Form</div>
        <Card padding="default">
          <NewProjectClient />
        </Card>
      </div>
    </DevelopmentShell>
  );
}
