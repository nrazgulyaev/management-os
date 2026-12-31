import "server-only";

import { safeQuery } from "@/lib/development/safe-query";
import { canManageEntity, getCurrentUserContext } from "@/features/auth/permissions";
import { listBookingChannels } from "@/features/channels/services";
import { getConnectOptions, getDeliveryStatus } from "@/features/channels/delivery-queries";
import { listVillas } from "@/features/villas/services";
import type { DirectWizard, WizardChannel, WizardVilla } from "./_connect-wizard";

/** What the channel screens share. `status` is null when it could not be read. */
export async function loadChannelScreen() {
  const [status, options, channels, villas, canWrite, ctx] = await Promise.all([
    safeQuery("channels.status", getDeliveryStatus(), null, 8000),
    safeQuery("channels.options", getConnectOptions(), { connected: false, platforms: [] }),
    safeQuery("channels.list", listBookingChannels(), []),
    safeQuery("channels.villas", listVillas(), []),
    canManageEntity("channel"),
    getCurrentUserContext(),
  ]);
  const wizardVillas: WizardVilla[] = [
    ...(status?.villas ?? []).flatMap((v) => (v.typeVillaIds ? [{ id: v.villaId, unitCode: v.name, projectName: v.project, projectId: "", size: v.typeVillaIds.length }] : [])),
    ...villas
      .filter((v) => v.status !== "archived")
      .map((v) => ({ id: v.id, unitCode: v.unitCode, projectName: v.projectName, projectId: v.projectId })),
  ];
  const wizardChannels: WizardChannel[] = channels
    .filter((c) => c.status !== "archived")
    .map((c) => ({ id: c.id, key: c.key, name: c.name, type: c.type, connectedCount: 0 }));
  const direct: DirectWizard = {
    ...options,
    live: status?.villas.flatMap((v) => v.channels.filter((c) => c.state === "live").map((c) => `${v.villaId}:${c.channel}`)) ?? [],
    isAdmin: ctx.roles.some((r) => r === "super_admin" || r === "director"),
  };
  return { status, channels, canWrite, wizardVillas, wizardChannels, direct };
}
