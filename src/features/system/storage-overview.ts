/**
 * Prompt 114 — Aggregated storage-bucket overview for the system
 * dashboard.  Pure helper: one descriptor per bucket constant in code
 * (kept in sync with docs/STORAGE-BUCKETS-CHECKLIST.md by
 * `npm run check:storage`).  The live "does it exist in Supabase" check
 * is `getStorageBucketHealth()` in ./storage-health.ts.
 */

export interface BucketDescriptor {
  name: string;
  privacy: "private" | "public" | "unknown";
  usedBy: string;
  maxSizeMb: number | null;
  hasCleanupCron: boolean;
  hasMetadataStrip: boolean;
  /** Where in code the bucket constant is declared. */
  declaredAt: string;
}

export const BUCKET_DESCRIPTORS: BucketDescriptor[] = [
  {
    name: "task-attachments",
    privacy: "private",
    usedBy: "Field app — operation tasks, damage reports, material usage.",
    maxSizeMb: 12,
    hasCleanupCron: false,
    hasMetadataStrip: true,
    declaredAt: "src/features/attachments/schema.ts",
  },
  {
    name: "guest-request-attachments",
    privacy: "private",
    usedBy: "Guest concierge — service requests + AI handoffs.",
    maxSizeMb: 8,
    hasCleanupCron: true,
    hasMetadataStrip: true,
    declaredAt: "src/features/guest-ai-concierge/attachments-pure.ts",
  },
  {
    name: "arconique-documents",
    privacy: "private",
    usedBy: "Documents, knowledge base drawings, buyer-portal PDFs, identity documents.",
    maxSizeMb: 50,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/features/storage/storage-service.ts",
  },
  {
    name: "dev-os-site-photos",
    privacy: "private",
    usedBy: "Dev OS — site progress, safety and QA/QC photos.",
    maxSizeMb: 10,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/lib/development/server/photo-upload-actions.ts",
  },
  {
    name: "dev-os-voice-notes",
    privacy: "private",
    usedBy: "Dev OS — site supervisor voice notes.",
    maxSizeMb: 25,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/lib/development/server/cabinets/site-supervisor-capture-actions.ts",
  },
  {
    name: "owner-bundles",
    privacy: "private",
    usedBy: "Owner portal — generated statement / document bundles.",
    maxSizeMb: null,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/features/owner-portal/generate-bundle.ts",
  },
  {
    name: "agent-knowledge-docs",
    privacy: "private",
    usedBy: "AI agents — uploaded knowledge documents.",
    maxSizeMb: 50,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/lib/agents/knowledge-actions.ts",
  },
  {
    // Intentionally public: owner-portal / guest pages render villa photos
    // with plain <img src> (no signed URL). Marketing imagery only.
    name: "villa-photos",
    privacy: "public",
    usedBy: "Villa photo gallery (owner portal, guest pages). Marketing imagery only.",
    maxSizeMb: 10,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/features/villas/ensure-villa-photos-bucket.ts",
  },
  {
    // Intentionally public: portals, emails and PDFs render the company logo
    // with a plain URL. Logos only.
    name: "org-branding",
    privacy: "public",
    usedBy: "Company logos for white-label portals, emails and PDFs. Logos only.",
    maxSizeMb: 2,
    hasCleanupCron: false,
    hasMetadataStrip: false,
    declaredAt: "src/features/branding/ensure-bucket.ts",
  },
];

/** Buckets that are public by design; every other bucket must be private. */
export const INTENTIONALLY_PUBLIC_BUCKETS: readonly string[] = ["villa-photos", "org-branding"];

export function listBuckets(): BucketDescriptor[] {
  return [...BUCKET_DESCRIPTORS];
}
