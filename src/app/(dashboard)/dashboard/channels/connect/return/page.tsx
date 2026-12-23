import type { Metadata } from "next";
import Link from "next/link";
import { getConnectOptions } from "@/features/channels/delivery-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { FinishSignIn } from "./_finish-sign-in";

export const metadata: Metadata = { title: "Platform sign-in" };
export const dynamic = "force-dynamic";

/** Where Airbnb sends the person back: ?success=&channel_id=&token= */
export default async function SignInReturnPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const state = one("token");
  const channelId = one("channel_id");
  const ok = one("success") !== "false" && !!state && !!channelId;
  const options = await safeQuery("channels.options", getConnectOptions(), { connected: false, platforms: [] });
  const airbnb = options.platforms.find((p) => p.channel === "airbnb")?.name ?? "Airbnb";

  return (
    <div className="ch-screen max-w-[640px]">
      <div className="page-header mb-0">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/channels">Channels</Link> / <span>Sign-in</span>
          </div>
          <h1>{ok ? "Choose the listing" : "Sign-in was not finished"}</h1>
        </div>
      </div>
      {ok ? (
        <FinishSignIn state={state} channelId={channelId} channelName={airbnb} />
      ) : (
        <div className="card card-pad">
          <p className="text-[14px] text-ink-2 mb-3">
            {airbnb} did not connect. You may have pressed cancel, or signed in with an account that may not manage the listing. Nothing was
            changed. Start again and sign in with the account that holds the listing.
          </p>
          <Link href="/dashboard/channels" className="btn btn-accent">Back to Channels</Link>
        </div>
      )}
    </div>
  );
}
