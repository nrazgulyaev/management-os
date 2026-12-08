import "server-only";

import {
  INVESTOR_ESIGN_CONSENT_TEXT,
  INVESTOR_ESIGN_METHOD_TYPED_NAME,
  hashAgreementPayload,
  normalizeSignerName,
  type AgreementPayload,
} from "./agreement";

/**
 * e-Sign / KYC provider seam (Stage 10.7 Phase 4 #3).
 *
 * Today only the `manual` implementations exist: a typed-name electronic
 * signature captured in our own portal, and KYC documents reviewed by a human
 * operator. NO external call is made and nothing here may be presented as
 * "verified by a provider". When the founder opens an account with a provider
 * (e.g. Privy.id), add an implementation of these interfaces, a new `method`
 * value (e.g. 'privy') and select it in `getEsignProvider` / `getKycProvider`;
 * the persisted `method` + `provider_ref` columns are already in place.
 */

export interface EsignEvidence {
  /** Persisted in investor_commitment_signatures.method. */
  method: string;
  /** Persisted in investor_commitment_signatures.provider_ref (null = none). */
  providerRef: string | null;
  signerName: string;
  consentText: string;
  agreementHash: string;
  agreementPayload: AgreementPayload;
}

export interface EsignProvider {
  readonly id: string;
  /** Build the evidence record for a signature; may call a provider later. */
  buildEvidence(input: {
    payload: AgreementPayload;
    typedName: string;
  }): Promise<EsignEvidence>;
}

export interface KycProvider {
  readonly id: string;
  /** Persisted in investor_kyc_submissions.method. */
  readonly method: string;
  /** True when a human operator must approve / reject the submission. */
  readonly requiresManualReview: boolean;
}

export const manualEsignProvider: EsignProvider = {
  id: "manual",
  async buildEvidence({ payload, typedName }) {
    return {
      method: INVESTOR_ESIGN_METHOD_TYPED_NAME,
      providerRef: null,
      signerName: normalizeSignerName(typedName),
      consentText: INVESTOR_ESIGN_CONSENT_TEXT,
      agreementHash: hashAgreementPayload(payload),
      agreementPayload: payload,
    };
  },
};

export const manualKycProvider: KycProvider = {
  id: "manual",
  method: "manual",
  requiresManualReview: true,
};

export function getEsignProvider(): EsignProvider {
  return manualEsignProvider;
}

export function getKycProvider(): KycProvider {
  return manualKycProvider;
}
