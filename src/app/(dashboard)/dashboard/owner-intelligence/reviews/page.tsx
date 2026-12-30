import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { ReviewsBoard, type ReviewFilters } from "@/components/owner-intelligence/reviews-board";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { requireCabinetAccess } from "@/features/keystone/access";
import { getWorkTools } from "@/features/workspace/tools";

export const metadata = { title: "Guest reviews" };
export const dynamic = "force-dynamic";

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<ReviewFilters> }) {
  const { allowed } = await requireCabinetAccess("owners");
  if (!allowed) return <CabinetGate cabinet="Owner insights" />;
  const organizationId = await requireOrgId();
  const [filters, tools, ctx] = await Promise.all([searchParams, getWorkTools(organizationId), getCurrentUserContext()]);
  return <ReviewsBoard organizationId={organizationId} ctx={ctx} filters={filters} answers={tools.guestInbox} />;
}
