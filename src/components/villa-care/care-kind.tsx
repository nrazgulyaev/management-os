import { AirVent, Leaf, Waves, type LucideIcon } from "lucide-react";
import type { CareKind } from "@/features/villa-care/care-plan";

const ICONS: Record<CareKind, LucideIcon> = { ac: AirVent, pool: Waves, garden: Leaf };

export function CareIcon({ kind, size = 16 }: { kind: CareKind; size?: number }) {
  const Icon = ICONS[kind];
  return <Icon width={size} height={size} strokeWidth={1.8} aria-hidden />;
}
