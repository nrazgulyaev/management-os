import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { urlOnPlatform, requestHost } from "@/lib/platform-hosts";

export const dynamic = "force-dynamic";

/** Moved to the Subscription console: it edits the branding of any customer. */
export default async function BrandingMovedPage() {
  redirect(urlOnPlatform("platform", "/platform/branding", requestHost(await headers())));
}
