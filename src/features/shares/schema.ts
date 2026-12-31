import { z } from "zod";
import { OWNER_CHANGES } from "./pure";

export const shareModelEnum = z.enum(["individual", "pooled", "hybrid"]);
export const shareStatusEnum = z.enum(["active", "scheduled", "ended"]);

export const createShareSchema = z
  .object({
    ownerId: z.string().uuid("Pick an owner"),
    villaId: z.string().uuid().optional().or(z.literal("")),
    projectId: z.string().uuid().optional().or(z.literal("")),
    sharePercent: z.coerce.number().gt(0, "More than 0").lte(100, "Not more than 100"),
    model: shareModelEnum.default("individual"),
    startsOn: z.string().date(),
    endsOn: z.string().date().optional().or(z.literal("")),
    status: shareStatusEnum.default("active"),
  })
  .refine((d) => Boolean(d.villaId) || Boolean(d.projectId), {
    message: "Choose a villa, or a project for a shared pool.",
    path: ["villaId"],
  })
  .refine(
    (d) => (d.model === "pooled" ? Boolean(d.projectId) && !d.villaId : true),
    { message: "A shared pool needs a project, not a villa.", path: ["model"] },
  )
  .refine(
    (d) => (d.model !== "pooled" ? Boolean(d.villaId) : true),
    { message: "This way of sharing needs a villa.", path: ["model"] },
  );

export type CreateShareInput = z.infer<typeof createShareSchema>;

/** Setting who owns a villa: the owner and the villa are enough, the rest is asked only when it matters. */
export const setOwnerSchema = z.object({
  ownerId: z.string().uuid("Pick an owner"),
  villaId: z.string().uuid("Pick a villa"),
  sharePercent: z.coerce.number({ message: "Write a number" }).gt(0, "More than 0").lte(100, "Not more than 100").default(100),
  change: z.enum(OWNER_CHANGES).optional(),
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Pick a month").optional(),
});
