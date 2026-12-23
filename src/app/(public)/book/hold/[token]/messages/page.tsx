import { notFound } from "next/navigation";
import Link from "next/link";
import { Card, Heading, HoldShell } from "@/components/booking-site/hold-shell";
import { holdPage } from "@/features/booking-site/hold-page";
import { formatMoment } from "@/features/booking-site/pure";
import { GuestMessageComposer } from "@/components/direct-booking/guest-message-composer";
import {
  resolveGuestChainByToken,
  rebuildGuestStatusSnapshotForHold,
  getGuestStatusSnapshotByHoldToken,
} from "@/features/direct-booking/guest-status-services";
import { listGuestMessagesByHoldToken, markGuestThreadReadForToken } from "@/features/direct-booking/guest-messages";
import { type PublicGuestStage, isTerminalStage } from "@/features/direct-booking/guest-status-pure";

export const metadata = { title: "Messages", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function GuestMessagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { token } = await params;
  const chain = await resolveGuestChainByToken(token);
  if (!chain) notFound();
  try {
    await rebuildGuestStatusSnapshotForHold(chain.hold.id, token);
  } catch (err) {
    console.error("[guest-messages] rebuild failed", err);
  }
  const [snapshot, messages, ctx] = await Promise.all([
    getGuestStatusSnapshotByHoldToken(token),
    listGuestMessagesByHoldToken(token),
    holdPage(token, (await searchParams).lang),
  ]);
  if (!snapshot) notFound();
  // Mark guest as read on view.
  try {
    await markGuestThreadReadForToken(token);
  } catch (err) {
    console.error("[guest-messages] mark read failed", err);
  }
  const stage = snapshot.publicStage as PublicGuestStage;
  const disabled = isTerminalStage(stage) || stage === "failed";
  const { t, lang } = ctx;
  return (
    <HoldShell ctx={ctx} token={token} path="/messages">
      <div className="flex flex-col gap-5">
        <Link href={`/book/hold/${token}/status?lang=${lang}`} className="text-sm text-ink-tertiary hover:text-ink">
          ← {t.messages.back}
        </Link>
        <Heading title={t.messages.title} body={t.messages.body} />
        <Card title={t.messages.conversation}>
          {messages.length === 0 ? (
            <p className="text-sm text-ink-tertiary">{t.messages.none}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line-soft">
              {messages.map((m) => (
                <li key={m.id} className="flex flex-col gap-1 py-2">
                  <span className="text-xs text-ink-tertiary">
                    {m.authorType === "staff" ? t.messages.staff : m.authorType === "system" ? t.messages.system : t.messages.you} · {formatMoment(m.createdAt, lang)}
                  </span>
                  <p className="whitespace-pre-line break-words text-sm">{m.bodyRedacted}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t.messages.reply}>
          <GuestMessageComposer token={token} lang={lang} disabled={disabled} disabledReason={disabled ? t.messages.closed : null} />
        </Card>
      </div>
    </HoldShell>
  );
}
