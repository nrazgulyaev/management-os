import { z } from "zod";

const slug = z
  .string()
  .min(2, "At least 2 letters")
  .max(64, "No more than 64 letters")
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Small letters and numbers, words joined by a dash");

export const projectStatusEnum = z.enum([
  "planning",
  "under_construction",
  "active",
  "managed",
  "archived",
]);
export const projectMgmtStatusEnum = z.enum([
  "lead",
  "onboarding",
  "managed",
  "paused",
  "exited",
]);

export const createProjectSchema = z.object({
  slug,
  name: z.string().min(2, "Write the name"),
  concept: z.string().max(280).optional().or(z.literal("")),
  location: z.string().min(2, "Write the location"),
  area: z.string().max(120).optional().or(z.literal("")),
  description: z.string().max(2000).optional().or(z.literal("")),
  status: projectStatusEnum.default("active"),
  managementStatus: projectMgmtStatusEnum.default("managed"),
  totalVillas: z.coerce.number().int().min(0).max(500).optional(),
  targetHandoverDate: z.string().date().optional().or(z.literal("")),
  leaseholdUntil: z.string().date().optional().or(z.literal("")),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export type ProjectStatus = z.infer<typeof projectStatusEnum>;
export type ProjectManagementStatus = z.infer<typeof projectMgmtStatusEnum>;
