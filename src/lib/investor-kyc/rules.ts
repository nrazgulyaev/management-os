/**
 * Pure rules for investor KYC (manual review). No I/O; shared by the portal
 * uploader (early validation), server actions (enforcement) and tests.
 */

export type InvestorKycStatus =
  | "not_started"
  | "submitted"
  | "approved"
  | "rejected";

export type KycEntityKind = "individual" | "company";

export type KycDocKind =
  | "id_document"
  | "proof_of_address"
  | "company_deed"
  | "company_nib";

export const KYC_DOC_KIND_LABEL: Record<KycDocKind, string> = {
  id_document: "ID / passport",
  proof_of_address: "Proof of address",
  company_deed: "Deed of establishment",
  company_nib: "NIB / business registration",
};

export const KYC_DOC_KIND_HINT: Record<KycDocKind, string> = {
  id_document:
    "Passport or national ID of the individual (for companies: of the director / authorised signatory).",
  proof_of_address:
    "Utility bill or bank statement from the last 3 months (for companies: the registered address).",
  company_deed: "Deed of establishment / articles of association.",
  company_nib: "NIB (Indonesia) or the foreign business registration extract.",
};

const REQUIRED: Record<KycEntityKind, readonly KycDocKind[]> = {
  individual: ["id_document", "proof_of_address"],
  company: ["id_document", "proof_of_address", "company_deed", "company_nib"],
};

export function kycEntityKind(legalEntityType: string | null): KycEntityKind {
  return !legalEntityType || legalEntityType === "individual"
    ? "individual"
    : "company";
}

export function requiredKycDocKinds(kind: KycEntityKind): readonly KycDocKind[] {
  return REQUIRED[kind];
}

export function isKycDocKind(v: string): v is KycDocKind {
  return v in KYC_DOC_KIND_LABEL;
}

export function missingKycDocKinds(
  kind: KycEntityKind,
  have: readonly string[],
): KycDocKind[] {
  const set = new Set(have);
  return REQUIRED[kind].filter((k) => !set.has(k));
}

export function normalizeKycStatus(raw: string | null | undefined): InvestorKycStatus {
  return raw === "submitted" || raw === "approved" || raw === "rejected"
    ? raw
    : "not_started";
}

/** Investor may start/redo a submission from these states only. */
export function canSubmitKyc(status: InvestorKycStatus): boolean {
  return status === "not_started" || status === "rejected";
}

/** Operator may approve/reject only a submitted one. */
export function canReviewKyc(status: InvestorKycStatus): boolean {
  return status === "submitted";
}

export interface KycGateInput {
  kycStatus: string | null | undefined;
  kycOverrideAt: Date | null | undefined;
}

export type KycGateDecision =
  | { cleared: true; via: "approved" | "override" }
  | { cleared: false; message: string };

/**
 * The KYC gate for money/legal steps (marking a commitment signed, requesting
 * a drawdown). Cleared when the investor's KYC is approved, or when an
 * operator recorded an explicit, audited override.
 */
export function kycGateDecision(input: KycGateInput): KycGateDecision {
  const status = normalizeKycStatus(input.kycStatus);
  if (status === "approved") return { cleared: true, via: "approved" };
  if (input.kycOverrideAt) return { cleared: true, via: "override" };
  const why: Record<InvestorKycStatus, string> = {
    not_started: "has not submitted KYC documents",
    submitted: "KYC is submitted and awaiting review",
    rejected: "KYC was rejected",
    approved: "",
  };
  return {
    cleared: false,
    message:
      `KYC not approved: the investor ${why[status]}. ` +
      "Approve the investor's KYC on the investor page first, or record an explicit operator override with a reason.",
  };
}

// ---------------------------------------------------------------------------
// Upload rules
// ---------------------------------------------------------------------------

export const KYC_BUCKET = "arconique-documents";
export const KYC_UPLOAD_MIME_TYPES: readonly string[] = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];
export const KYC_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const KYC_UPLOAD_LABEL = "PDF, PNG, JPEG or WebP up to 10 MB";
export const KYC_UPLOAD_ACCEPT = KYC_UPLOAD_MIME_TYPES.join(",");

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function kycExtension(mimeType: string): string {
  return EXT[mimeType] ?? "bin";
}

/** Org-partitioned storage prefix for an investor's KYC files. */
export function kycPathPrefix(organizationId: string, investorId: string): string {
  return `org/${organizationId}/investor_kyc/${investorId}/`;
}

/** True when `path` is exactly prefix + server-issued `<uuid>.<ext>`. */
export function isIssuedKycPath(
  path: string,
  organizationId: string,
  investorId: string,
): boolean {
  const prefix = kycPathPrefix(organizationId, investorId);
  if (!path.startsWith(prefix)) return false;
  return /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(path.slice(prefix.length));
}

export function kycValidateFile(file: { type: string; size: number }): string | null {
  if (!KYC_UPLOAD_MIME_TYPES.includes(file.type)) {
    return `Unsupported file type (${file.type || "unknown"}). Allowed: ${KYC_UPLOAD_LABEL}.`;
  }
  if (file.size > KYC_UPLOAD_MAX_BYTES) {
    return `File is ${(file.size / 1048576).toFixed(1)} MB — the limit is 10 MB.`;
  }
  return null;
}
