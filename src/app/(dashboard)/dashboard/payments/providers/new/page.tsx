import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { ConnectPaymentForm } from "@/components/payments/connect-payment-form";
import { requireOrgId } from "@/features/auth/require-org";

export const metadata = { title: "Connect a payment account" };
export const dynamic = "force-dynamic";

export default async function NewPaymentConnectionPage() {
  const organizationId = await requireOrgId();
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payments", label: "Payments" }} title="Connect an account" lead="Xendit and Stripe take real money today. Wise and PayPal can be saved, but they do not take money yet." />
      <WorkCard title="The account">
        <ConnectPaymentForm organizationId={organizationId} />
      </WorkCard>
    </div>
  );
}
