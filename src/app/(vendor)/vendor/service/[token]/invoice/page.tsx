import Link from "next/link";
import { notFound } from "next/navigation";
import { VendorInvoiceForm } from "@/components/vendor/invoice-form";
import { getFulfilmentByVendorToken } from "@/features/service-fulfilment/services";

export const metadata = { title: "Send a bill" };
export const dynamic = "force-dynamic";

export default async function VendorInvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await getFulfilmentByVendorToken(token);
  if (!ctx) notFound();
  return (
    <main className="svc-job">
      <header>
        <p>
          <Link href={`/vendor/service/${token}`}>Back to the job</Link>
        </p>
        <h1>Send us the bill</h1>
      </header>
      <VendorInvoiceForm token={token} currency={ctx.fulfilment.currency} />
      <footer>Job {ctx.fulfilment.fulfilmentCode}</footer>
    </main>
  );
}
