import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgWorkTools } from "@/lib/db/schema/live-calendar";

/** New screens a company switches on when it is ready. Off = the previous screen. */
export interface WorkTools {
  liveCalendar: boolean;
  managerDesk: boolean;
  /** Platform messages, drafts, automatic answers and reviews. */
  guestInbox: boolean;
  automations: boolean;
  ownerWeekly: boolean;
  /** Guests pay for direct bookings by a link; the paid booking confirms itself. */
  onlinePayments: boolean;
  bookingSite: boolean;
  payoutMatching: boolean;
  /** Local tax and guest registration. Stays off until a lawyer answered. */
  stayTax: boolean;
}

export const NO_TOOLS: WorkTools = { liveCalendar: false, managerDesk: false, guestInbox: false, automations: false, ownerWeekly: false, onlinePayments: false, bookingSite: false, payoutMatching: false, stayTax: false };

export async function getWorkTools(organizationId: string): Promise<WorkTools> {
  const [row] =
    (await getDb()
      ?.select({ liveCalendar: orgWorkTools.liveCalendar, managerDesk: orgWorkTools.managerDesk, guestInbox: orgWorkTools.guestInbox, automations: orgWorkTools.automations, ownerWeekly: orgWorkTools.ownerWeekly, onlinePayments: orgWorkTools.onlinePayments, bookingSite: orgWorkTools.bookingSite, payoutMatching: orgWorkTools.payoutMatching, stayTax: orgWorkTools.stayTax })
      .from(orgWorkTools)
      .where(eq(orgWorkTools.organizationId, organizationId))
      .limit(1)) ?? [];
  return row ?? NO_TOOLS;
}
