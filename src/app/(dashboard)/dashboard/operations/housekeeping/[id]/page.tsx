import { redirect } from "next/navigation";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const dynamic = "force-dynamic";

export default async function HousekeepingTaskAlias({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  redirect(`/dashboard/operations/tasks/${id}`);
}
