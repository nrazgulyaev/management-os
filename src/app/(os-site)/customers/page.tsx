import { redirect } from "next/navigation";
import { OS_ROUTES } from "@/components/os-site/site-nav";

/**
 * Closed until there are real customer stories to show. It used to hold sample
 * portfolios with modelled figures. Old links land on the home page.
 */
export default function CustomersPage() {
  redirect(OS_ROUTES.home);
}
