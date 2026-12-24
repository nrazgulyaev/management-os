import Link from "next/link";
import { DashboardIcon } from "./icons";

export function SidebarBrand({
  href,
  product,
  workspaceSubtitle,
}: {
  href: string;
  product: string;
  workspaceSubtitle?: string;
}) {
  return (
    <Link href={href} className="sbn-brand">
      <span className="sbn-mark">
        <DashboardIcon name="logo" width={19} height={19} />
      </span>
      <span>
        <span className="sbn-name">Arconique</span>
        <span className="sbn-product">{workspaceSubtitle ?? product}</span>
      </span>
    </Link>
  );
}
