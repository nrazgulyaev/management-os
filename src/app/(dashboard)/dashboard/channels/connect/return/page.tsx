import type { Metadata } from "next";
import Link from "next/link";
import { WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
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
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/channels", label: "Channels" }} title={ok ? `Connect ${airbnb}` : `${airbnb} is not connected`} lead={ok ? "You are signed in. Now choose which listing is which villa." : undefined} />
      {ok ? (
        <FinishSignIn state={state} channelId={channelId} channelName={airbnb} />
      ) : (
        <WorkEmpty photo="villa-hillside" title="The sign-in was not finished" actions={<Link href="/dashboard/channels" className="btn btn-primary">Start again</Link>}>
          {`Perhaps you pressed cancel, or this account may not manage the listing. Nothing has changed. Sign in with the account that holds the listing.`}
        </WorkEmpty>
      )}
    </div>
  );
}
