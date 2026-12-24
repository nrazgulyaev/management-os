import { CircleAlert, CircleCheck, CircleDashed, Eye, OctagonX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { VillaChannelRow, VillaSendState } from "@/features/channels/delivery-queries";

export function VillaStateBadge({ state, companyStopped }: { state: VillaSendState; companyStopped: boolean }) {
  const [tone, Icon, text] =
    state === "stopped" || (companyStopped && state !== "not_prepared")
      ? (["danger", OctagonX, "Stopped"] as const)
      : state === "live"
        ? (["success", CircleCheck, "Live"] as const)
        : state === "observing"
          ? (["info", Eye, "Observation: nothing is sent"] as const)
          : (["neutral", CircleDashed, "Not set up"] as const);
  return (
    <Badge tone={tone}>
      <Icon aria-hidden className="w-3.5 h-3.5" />
      {text}
    </Badge>
  );
}

export function ChannelStateBadge({ channel }: { channel: VillaChannelRow }) {
  const [tone, Icon, text] =
    channel.state === "error"
      ? (["danger", CircleAlert, "Disconnected"] as const)
      : channel.pricesStopped
        ? (["danger", OctagonX, "Prices stopped"] as const)
        : channel.state === "live"
          ? (["success", CircleCheck, "Live"] as const)
          : channel.state === "ready"
            ? (["info", Eye, "Ready, not switched on"] as const)
            : (["warning", CircleDashed, "No listing chosen"] as const);
  return (
    <Badge tone={tone}>
      <Icon aria-hidden className="w-3.5 h-3.5" />
      {text}
    </Badge>
  );
}
