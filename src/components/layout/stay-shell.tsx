import * as React from "react";
import { getStayTokenBranding } from "@/lib/branding/branding-queries";
import { StayShellFrame } from "./stay-shell-frame";

/**
 * StayShell — server wrapper around <StayShellFrame>. White-label: resolves the
 * org that issued this stay token (token → guest_stay_tokens.organization_id).
 * Client components must import StayShellFrame instead (this file is
 * server-only through branding-queries).
 */
export async function StayShell(props: {
  children: React.ReactNode;
  villaName?: string;
  dates?: string;
  basePath: string;
}) {
  const brand = await getStayTokenBranding(props.basePath.split("/")[2] ?? "");
  return <StayShellFrame {...props} brand={brand} />;
}
