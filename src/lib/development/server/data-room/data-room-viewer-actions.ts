"use server";

import { z } from "zod";
import { readRequestCtx } from "@/lib/esign/request-ctx";
import { requireInvestorSession } from "@/lib/investor-portal/session";
import { acceptNda } from "./data-room-access";
import { userFacing } from "@/lib/errors/user-error-pure";

/**
 * Viewer-side NDA acknowledgement. Investors act as their own portal session
 * (investor id from the session, never the client); prospects present the
 * secret link token, which is hashed before use and never logged.
 */
type Result = { ok: true } | { ok: false; error: string };

export async function acceptNdaAsInvestorAction(roomId: string, typedName: string, consent: boolean): Promise<Result> {
  return userFacing(async () => {
  const s = await requireInvestorSession();
  if (!z.string().uuid().safeParse(roomId).success) return { ok: false, error: "Not found." };
  return acceptNda({ kind: "investor", investorId: s.investorId, roomId }, String(typedName), consent === true, await readRequestCtx());
});
}

export async function acceptNdaByTokenAction(token: string, typedName: string, consent: boolean): Promise<Result> {
  return userFacing(async () => {
  return acceptNda({ kind: "token", token: String(token) }, String(typedName), consent === true, await readRequestCtx());
});
}
