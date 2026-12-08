/**
 * Investor-portal verification prompt — PURE. Decides whether the portal
 * should nudge the investor to complete KYC, and with what copy. Hidden once
 * approved or when an operator recorded an override.
 */
import { normalizeKycStatus } from "./rules";

export interface KycPrompt {
  tone: "info" | "warning" | "danger";
  title: string;
  body: string;
  cta: string | null;
}

export function kycPromptFor(input: {
  kycStatus: string | null | undefined;
  kycOverrideAt: Date | null | undefined;
  rejectionReason?: string | null;
}): KycPrompt | null {
  if (input.kycOverrideAt) return null;
  switch (normalizeKycStatus(input.kycStatus)) {
    case "approved":
      return null;
    case "submitted":
      return {
        tone: "info",
        title: "Verification under review",
        body: "Thanks — your documents are with our team. We'll let you know once they're approved.",
        cta: null,
      };
    case "rejected":
      return {
        tone: "danger",
        title: "Verification needs attention",
        body: input.rejectionReason
          ? `Your documents were not accepted: ${input.rejectionReason}. Please upload corrected documents.`
          : "Your documents were not accepted. Please upload corrected documents.",
        cta: "Update documents",
      };
    default:
      return {
        tone: "warning",
        title: "Please complete your identity verification",
        body: "Before you can sign commitments or receive capital calls and payouts, we need to verify your identity (KYC). It takes a few minutes: upload your ID and proof of address.",
        cta: "Start verification",
      };
  }
}
