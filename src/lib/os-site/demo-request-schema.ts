import { z } from "zod";

/**
 * Validation for os.arconique.com "Book a demo" / contact submissions.
 * Pure (no I/O) so it unit-tests and can run on the client for instant
 * feedback as well as on the server, which is the real gate.
 */
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const demoRequestSchema = z.object({
  kind: z.enum(["demo", "contact"]).default("demo"),
  fullName: z.string().trim().min(2, "Please enter your name").max(120),
  email: z.string().trim().toLowerCase().email("Please enter a valid email").max(200),
  company: opt(160),
  phone: opt(40),
  country: opt(80),
  product: z.enum(["management", "development", "bundle", "not_sure"]).optional(),
  portfolioSize: opt(40),
  preferredTime: opt(120),
  message: opt(2000),
  sourcePath: opt(200),
  utm: z.record(z.string().max(200)).optional(),
  /** Honeypot — real users never see or fill it. */
  website: z.string().max(0).optional(),
});

export type DemoRequestInput = z.infer<typeof demoRequestSchema>;
