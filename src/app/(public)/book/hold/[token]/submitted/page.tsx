import { redirect } from "next/navigation";
import Link from "next/link";
import { Card, Heading, HoldShell } from "@/components/booking-site/hold-shell";
import { ShareButton } from "@/components/booking-site/share-button";
import { holdPage } from "@/features/booking-site/hold-page";
import { getStayPayment } from "@/features/direct-booking/stay-payments";

export const metadata = { title: "Request received", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function HoldSubmittedPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const ctx = await holdPage(token, (await searchParams).lang);
  const state = (await getStayPayment(token))?.state;
  // A company that takes payment online goes straight to it.
  if (state && state !== "by_manager" && state !== "details_needed") redirect(`/book/hold/${token}/payment?lang=${ctx.lang}`);
  const { t, lang } = ctx;
  return (
    <HoldShell ctx={ctx} token={token} path="/submitted">
      <div className="flex flex-col gap-5">
        <Heading eyebrow={t.submitted.badge} title={t.submitted.title} body={t.submitted.body} />
        <Card title={t.submitted.next}>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-ink-secondary">
            {t.submitted.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </Card>
        {ctx.hold && (
          <>
            <p className="text-sm text-ink-secondary">{t.pay.keepLink}</p>
            <ShareButton path={`/book/hold/${token}/status?lang=${lang}`} title={ctx.name} label={t.pay.saveLink} lang={lang} />
            <Link href={`/book/hold/${token}/status?lang=${lang}`} className="btn btn-accent btn-lg justify-center">
              {t.pay.status}
            </Link>
          </>
        )}
      </div>
    </HoldShell>
  );
}
