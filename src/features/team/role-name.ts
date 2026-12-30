import { humanize } from "@/lib/display";
import { MGMT_STAFF_ROLES } from "./product-staff-roles";

const known = new Map(MGMT_STAFF_ROLES.map((r) => [r.internalRole, r]));

/** The role as the "Add a person" form calls it: "property_manager" → "Villa manager". */
export const roleName = (key: string): string => known.get(key)?.label ?? humanize(key);

export const roleAbout = (key: string): string | undefined => known.get(key)?.description;
