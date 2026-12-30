import { LAUNDRY_DAYS, type LinenLoad } from "@/features/operations/linen";
import type { LoadView } from "./linen-desk";

export const loadView = (l: LinenLoad, lang: "id" | "en", now = new Date()): LoadView => ({
  id: l.id,
  laundry: l.laundry,
  since: l.sentAt ? new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "long", timeZone: "Asia/Makassar" }).format(l.sentAt) : "",
  by: l.sentBy,
  late: l.sentAt !== null && now.getTime() - l.sentAt.getTime() > LAUNDRY_DAYS * 86_400_000,
  items: l.items,
});
