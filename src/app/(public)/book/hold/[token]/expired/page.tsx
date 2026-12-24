import Link from "next/link";
import { Heading, HoldShell } from "@/components/booking-site/hold-shell";
import { holdPage } from "@/features/booking-site/hold-page";

export const metadata = { title: "Hold expired", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function HoldExpiredPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const ctx = await holdPage(token, (await searchParams).lang);
  const { t } = ctx;
  return (
    <HoldShell ctx={ctx} token={token} path="/expired">
      <div className="flex flex-col gap-5">
        <Heading eyebrow={t.ended.expiredBadge} title={t.ended.expiredTitle} body={t.ended.expiredBody} />
        <p className="text-sm text-ink-secondary">
          {ctx.contactEmail ? (
            <>
              {t.ended.contact}{" "}
              <a href={`mailto:${ctx.contactEmail}`} className="break-all underline">
                {ctx.contactEmail}
              </a>
            </>
          ) : (
            t.ended.host
          )}
        </p>
        {ctx.siteHref && (
          <Link href={ctx.siteHref} className="btn btn-accent btn-lg justify-center">
            {t.ended.search}
          </Link>
        )}
      </div>
    </HoldShell>
  );
}
