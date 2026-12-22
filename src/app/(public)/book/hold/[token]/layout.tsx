import { getHoldTokenBranding } from "@/lib/branding/branding-queries";
import { brandedLayoutMetadata } from "@/lib/branding/portal-metadata";

/** Tab titles of a white-labelled org's hold pages carry its own name. */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  return brandedLayoutMetadata(await getHoldTokenBranding((await params).token), {}, "");
}

export default function HoldLayout({ children }: { children: React.ReactNode }) {
  return children;
}
