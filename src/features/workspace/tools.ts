import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgWorkTools } from "@/lib/db/schema/live-calendar";

/** New screens a company switches on when it is ready. Off = the previous screen. */
export interface WorkTools {
  liveCalendar: boolean;
  managerDesk: boolean;
}

export async function getWorkTools(organizationId: string): Promise<WorkTools> {
  const [row] =
    (await getDb()
      ?.select({ liveCalendar: orgWorkTools.liveCalendar, managerDesk: orgWorkTools.managerDesk })
      .from(orgWorkTools)
      .where(eq(orgWorkTools.organizationId, organizationId))
      .limit(1)) ?? [];
  return row ?? { liveCalendar: false, managerDesk: false };
}
