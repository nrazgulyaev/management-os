/** Times on these screens are Bali time. */
export const baliTime = (iso: string | null): string =>
  iso
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Makassar", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
    : "never";

export const shortDay = (isoDate: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${isoDate}T00:00:00Z`));

export const SETTINGS_HREF = "/dashboard/settings/integrations#channel-connection";
