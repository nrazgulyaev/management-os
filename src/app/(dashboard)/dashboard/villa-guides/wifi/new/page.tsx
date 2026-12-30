import { redirect } from "next/navigation";

/** Old links to a separate page land on the list with the form open. */
export default function NewWifiPage() {
  redirect("/dashboard/villa-guides/wifi?add=1");
}
