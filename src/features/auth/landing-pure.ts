import { PLATFORM_HOME, PLATFORM_HOSTS, type PlatformKey } from "@/lib/platform-hosts";

/**
 * Where an account may sign in. Pure part of landing.ts.
 *
 *   Management OS   staff, villa owners
 *   Development OS  staff, investors, buyers
 *   Subscription    Arconique operators
 */
export type AccountKind = "staff" | "owner" | "investor" | "buyer" | "operator";

export interface AccountHome {
  platform: PlatformKey;
  kind: AccountKind;
  /** Company to open, when the account belongs to several. */
  organizationId?: string;
}

const HOME_PATH: Record<Exclude<AccountKind, "staff">, string> = {
  owner: "/owner",
  investor: "/investor-portal",
  buyer: "/buyer-portal/dashboard",
  operator: "/platform",
};

/** Portal pages a client account may be sent back to by `?next=`. */
const PORTAL_PREFIX: Partial<Record<AccountKind, string>> = {
  owner: "/owner",
  investor: "/investor-portal",
  buyer: "/buyer-portal",
};

const PLATFORM_NAME: Record<PlatformKey, string> = {
  management: "Management OS",
  development: "Development OS",
  platform: "Subscription",
  subscription: "the Arconique website",
};

export function homePath(home: AccountHome): string {
  return home.kind === "staff" ? PLATFORM_HOME[home.platform] : HOME_PATH[home.kind];
}

function isUnder(path: string, prefix: string): boolean {
  const bare = path.split(/[?#]/)[0];
  return bare === prefix || bare.startsWith(`${prefix}/`);
}

/** `next` only when this kind of account can open it. */
export function pathAfterSignIn(home: AccountHome, next: string | null): string {
  if (!next) return homePath(home);
  const portal = PORTAL_PREFIX[home.kind];
  if (!portal) return next;
  const allowed = [portal, "/auth", "/setup"].some((p) => isUnder(next, p));
  return allowed ? next : homePath(home);
}

export type LandingDecision =
  | { kind: "here"; home: AccountHome }
  | { kind: "elsewhere"; homes: AccountHome[] }
  | { kind: "unknown" };

/**
 * `homes` in order of preference. On a platform address only homes of that
 * platform count; without one (localhost, previews) the first home wins.
 */
export function decideLanding(
  platform: PlatformKey | null,
  homes: readonly AccountHome[],
): LandingDecision {
  const here = platform ? homes.find((h) => h.platform === platform) : homes[0];
  if (here) return { kind: "here", home: here };
  return homes.length > 0 ? { kind: "elsewhere", homes: [...homes] } : { kind: "unknown" };
}

/** Shown on the sign-in page when the account belongs to another platform. */
export function wrongPlatformMessage(platform: PlatformKey, homes: readonly AccountHome[]): string {
  const others = [...new Set(homes.map((h) => h.platform))].map(
    (p) => `${PLATFORM_NAME[p]} at ${PLATFORM_HOSTS[p]}`,
  );
  return `This account has no access to ${PLATFORM_NAME[platform]}. Sign in to ${others.join(" or ")}.`;
}
