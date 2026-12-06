/**
 * Topbar label for an internal role key. `super_admin` is the tenant's own
 * workspace admin (every self-serve signup gets it); platform-wide access is
 * granted separately via PLATFORM_ADMIN_EMAILS, so calling the tenant admin
 * "Super Admin" was misleading.
 */
const OVERRIDES: Record<string, string> = {
  super_admin: "Workspace admin",
};

export function humaniseRole(roleKey: string): string {
  if (OVERRIDES[roleKey]) return OVERRIDES[roleKey];
  return roleKey
    .split("_")
    .map((word) => (word.length ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}
