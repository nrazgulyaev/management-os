import { z } from "zod";
import { parseCoordinates } from "./geo";

export const villaStatusEnum = z.enum([
  "occupied",
  "checkout_pending",
  "cleaning",
  "inspection",
  "ready",
  "maintenance_blocked",
  "owner_stay",
  "out_of_service",
  // DB CHECK (villas_status_check) also allows these; the form offers them
  // and Archive writes "archived", so the schema must accept them or an
  // archived villa can never be re-saved.
  "available",
  "archived",
]);
/** An empty numeric input means "no value", not 0 (z.coerce turns "" into 0). */
const optionalNumber = (max: number) =>
  z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().min(0).max(max).optional(),
  );

export const villaModelEnum = z.enum(["individual", "pooled", "hybrid"]);

export const createVillaSchema = z.object({
  projectId: z.string().uuid("Pick a project"),
  unitCode: z.string().min(1).max(32),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Small letters and numbers, words joined by a dash"),
  name: z.string().max(160).optional().or(z.literal("")),
  status: villaStatusEnum.default("ready"),
  bedrooms: z.coerce.number().int().min(0).max(20).default(0),
  bathrooms: optionalNumber(20),
  builtAreaSqm: optionalNumber(5000),
  landAreaSqm: optionalNumber(50000),
  poolAreaSqm: optionalNumber(2000),
  viewType: z.string().max(64).optional().or(z.literal("")),
  managementModel: villaModelEnum.default("individual"),
  currentNightlyRateUsd: optionalNumber(20000),
  /** "lat, lng" or a Google Maps link; "" clears the location. */
  coordinates: z
    .string()
    .max(2000)
    .optional()
    .refine((v) => parseCoordinates(v) !== "invalid", {
      message: "Paste the coordinates, like -8.650000, 115.130000, or a Google Maps link",
    }),
});

export type CreateVillaInput = z.infer<typeof createVillaSchema>;
