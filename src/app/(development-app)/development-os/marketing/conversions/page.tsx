import { permanentRedirect } from "next/navigation";

/**
 * Folded into Attribution (conversions by type + recent touchpoints now live
 * there). Kept as a redirect so old links keep working.
 */
export const dynamic = "force-dynamic";

export default function LegacyConversionsPage() {
  permanentRedirect("/development-os/marketing/attribution");
}
