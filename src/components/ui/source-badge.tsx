import { Badge } from "@/components/ui/badge";

/** Real data needs no label; only demo data is worth pointing out. */
export function SourceBadge({ source }: { source: "db" | "mock" }) {
  return source === "db" ? null : <Badge tone="gold">Demo data</Badge>;
}
