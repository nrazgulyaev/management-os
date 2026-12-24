import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import {
  RebuildAllTransparencyButton,
  RebuildOwnerTransparencyForm,
} from "@/components/finance/transparency-buttons";

export const metadata = { title: "Statement transparency · rebuild" };
export const dynamic = "force-dynamic";

export default function ManualRebuildPage() {
  return (
    <div className="flex flex-col gap-10">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/finance">Finance</Link> /{" "}
            <Link href="/dashboard/finance/transparency">Transparency</Link> /{" "}
            <span>Rebuild</span>
          </div>
          <h1>Manual rebuild</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Update the explanations for one owner or for all recent statements. This also happens every day at 13:00 Bali time.
          </p>
        </div>
      </div>
      <div>
        <h2 className="section-title">All statements</h2>
        <Card padding="default">
          <p className="text-[13px] text-ink-3 mb-3">
            Covers statements of the last 120 days.
          </p>
          <RebuildAllTransparencyButton />
        </Card>
      </div>
      <div>
        <h2 className="section-title">Per owner</h2>
        <Card padding="default">
          <RebuildOwnerTransparencyForm />
        </Card>
      </div>
      <div>
        <h2 className="section-title">Per statement</h2>
        <Card padding="default">
          <p className="text-[13px] text-ink-3 mb-3">
            Use the Rebuild button on the statement detail page or in the
            statements table to target a single statement.
          </p>
          <p className="text-xs text-ink-tertiary">
            Only the explanations are rebuilt. The accounting stays as it is.
          </p>
        </Card>
      </div>
    </div>
  );
}
