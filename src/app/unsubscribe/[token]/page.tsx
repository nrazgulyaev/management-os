import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getUnsubscribeInfo } from "@/lib/development/server/sales/nurture-unsubscribe";

/** Public unsubscribe confirmation for lead nurture emails (token-gated). */
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ done?: string }>;
}) {
  const { token } = await params;
  const { done } = await searchParams;
  const info = await getUnsubscribeInfo(token);
  if (!info) notFound();
  const finished = done === "1" || info.optedOut;

  return (
    <main className="min-h-screen bg-canvas flex items-center justify-center px-5 py-16">
      <div className="max-w-md w-full rounded-2xl border border-line-soft bg-surface p-8 flex flex-col gap-4">
        <div className="text-xs uppercase tracking-[0.18em] text-ink-3">{info.company}</div>
        {finished ? (
          <>
            <h1 className="text-2xl font-semibold text-ink">You&apos;re unsubscribed</h1>
            <p className="text-ink-2">
              {info.company} won&apos;t send you any more follow-up messages. If you write to them, they can still reply.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-ink">Stop follow-up messages?</h1>
            <p className="text-ink-2">
              You&apos;ll no longer receive follow-up emails or WhatsApp messages from {info.company}.
            </p>
            <form method="post" action={`/api/nurture/unsubscribe?t=${encodeURIComponent(token)}`}>
              <button type="submit" className="px-5 py-2.5 rounded-full bg-ink text-ink-inverse text-sm">
                Unsubscribe
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
