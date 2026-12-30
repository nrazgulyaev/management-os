/**
 * Which address belongs to which platform.
 *
 * Three separate systems plus one public website. Each has its own address,
 * its own sign-in page and its own session; signing in or out on one never
 * touches another.
 *
 *   management.arconique.com    Management OS: staff, field staff, villa owners, guests
 *   development.arconique.com   Development OS: staff, investors, buyers, vendors
 *   subscription.arconique.com  Subscription console (/platform): Arconique operators
 *   os.arconique.com            Public website: product pages, prices, trial sign-up
 *
 * app.arconique.com is the old shared address. Its pages forward to the right
 * platform (see middleware); its /api and the Claude connector stay in place,
 * because calendar feeds, webhooks and connectors already use that address.
 *
 * The keys below are the `x-product` values. Two are historical: "subscription"
 * is the public website (its styles hang on that name) and "platform" is the
 * Subscription console.
 *
 * Pure: used by the Edge middleware, server code and unit tests.
 */

export const PLATFORM_HOSTS = {
  management: "management.arconique.com",
  development: "development.arconique.com",
  platform: "subscription.arconique.com",
  subscription: "os.arconique.com",
} as const;

export type PlatformKey = keyof typeof PLATFORM_HOSTS;

export const ROOT_DOMAIN = "arconique.com";
export const LEGACY_APP_HOST = "app.arconique.com";

/** First label of the address → platform. */
const LABELS: Record<string, PlatformKey> = {
  management: "management",
  development: "development",
  subscription: "platform",
  os: "subscription",
  // Local development only: platform.localhost.
  platform: "platform",
};

function bareHost(host: string): string {
  return host.trim().toLowerCase().split(":")[0];
}

/**
 * Address the visitor used. After a server action redirects, Next loads the
 * next page from itself, where only the forwarded header still names it.
 */
export function requestHost(headers: { get(name: string): string | null }): string | null {
  return headers.get("x-forwarded-host") ?? headers.get("host");
}

export function platformForHost(host: string | null | undefined): PlatformKey | null {
  if (!host) return null;
  const parts = bareHost(host).split(".");
  if (parts.length < 2) return null;
  return Object.hasOwn(LABELS, parts[0]) ? LABELS[parts[0]] : null;
}

/** A live *.arconique.com address, as opposed to localhost and previews. */
export function isLiveHost(host: string | null | undefined): boolean {
  return Boolean(host) && bareHost(host as string).endsWith(`.${ROOT_DOMAIN}`);
}

/** Production origin of a platform, e.g. https://management.arconique.com */
export function platformOrigin(platform: PlatformKey): string {
  return `https://${PLATFORM_HOSTS[platform]}`;
}

/**
 * Name of the session cookie on this address, or undefined for the Supabase
 * default (localhost and previews, where everything shares one address).
 *
 * The names differ per address on purpose. Browsers still hold the old cookie
 * that was shared by every *.arconique.com address; with the same name it
 * would shadow the new one and people could not sign in.
 */
export function sessionCookieName(host: string | null | undefined): string | undefined {
  if (!host || !isLiveHost(host)) return undefined;
  const label = bareHost(host).split(".")[0].replace(/[^a-z0-9]/g, "");
  return label ? `sb-${label}-auth-token` : undefined;
}

/** Is this one of the cookies (or cookie chunks) that carry `name`? */
export function isSessionCookie(cookie: string, name: string): boolean {
  if (cookie === name) return true;
  return cookie.startsWith(`${name}.`) && /^\d+$/.test(cookie.slice(name.length + 1));
}

/** Name of the old session cookie shared by all addresses, from the Supabase URL. */
export function sharedSessionCookieName(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null;
  try {
    return `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  } catch {
    return null;
  }
}

/**
 * Password-reset links come back through the old shared address, the only one
 * Supabase is known to accept. This short-lived cookie remembers which
 * platform asked, so the link can be passed on to it. It holds nothing else.
 */
export const RECOVERY_PLATFORM_COOKIE = "arc_recovery_platform";

/** Signed-in home of each platform. */
export const PLATFORM_HOME: Record<PlatformKey, string> = {
  management: "/dashboard",
  development: "/development-os",
  platform: "/platform",
  subscription: "/",
};

/**
 * Origin for links in emails and messages, where there is no page to be
 * relative to. Outside production there is one address for everything.
 */
export function linkOrigin(platform: PlatformKey): string {
  if (process.env.VERCEL_ENV === "production") return platformOrigin(platform);
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** `path` on another platform, as seen from `currentHost`: relative where one address serves everything. */
export function urlOnPlatform(
  platform: PlatformKey,
  path: string,
  currentHost: string | null | undefined,
): string {
  return isLiveHost(currentHost) ? `${platformOrigin(platform)}${path}` : path;
}

export function isPlatformKey(value: unknown): value is PlatformKey {
  return typeof value === "string" && Object.hasOwn(PLATFORM_HOSTS, value);
}
