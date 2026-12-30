"use client";

import * as React from "react";
import { DetailTabs, type DetailTabDef } from "@/components/dashboard/detail/detail-tabs";

export interface OwnerDetailTabsProps {
  tabs: DetailTabDef[];
  panels: Record<string, React.ReactNode>;
  initialId?: string;
}

export function OwnerDetailTabs({ tabs, panels, initialId }: OwnerDetailTabsProps) {
  const fallback = tabs[0]?.id ?? "overview";
  const [active, setActive] = React.useState(initialId ?? fallback);
  return (
    <main>
      <DetailTabs tabs={tabs} active={active} onChange={setActive} />
      {panels[active] ?? panels[fallback]}
    </main>
  );
}
