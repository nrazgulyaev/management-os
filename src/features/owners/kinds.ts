/** Who an owner is, asked as one question. A PT PMA is an Indonesian company, whoever its shareholders are. */
export const OWNER_KINDS = {
  individual: "A person",
  local_company: "Local company (PT)",
  foreign_owned_company: "PT PMA (foreign capital)",
  company_abroad: "Foreign company",
} as const;
export type OwnerKind = keyof typeof OWNER_KINDS | "company" | "family_office";
export const OWNER_KIND_IDS = ["individual", "local_company", "foreign_owned_company", "company_abroad", "company", "family_office"] as const satisfies readonly OwnerKind[];

/** Owners written down before the kind was asked keep "company" until somebody picks one. */
export const kindWords = (k: OwnerKind): string => (k === "company" ? "Company, kind not set yet" : k === "family_office" ? "Family office" : OWNER_KINDS[k]);

type CompanyKind = Exclude<keyof typeof OWNER_KINDS, "individual">;
export const isCompanyKind = (k: string | null | undefined): k is CompanyKind => k === "local_company" || k === "foreign_owned_company" || k === "company_abroad";

export const typeOfKind = (k: OwnerKind): "individual" | "company" | "family_office" => (isCompanyKind(k) ? "company" : (k as "individual" | "company" | "family_office"));

/** The kind is kept as `holding` of the owner's tax scheme (Finance, Owner schemes), so both places always agree. */
export const kindOf = (type: string, holding: string | null | undefined): OwnerKind =>
  isCompanyKind(holding) ? holding : type === "company" ? "company" : type === "family_office" ? "family_office" : "individual";

export const kindOptions = (current: OwnerKind) =>
  OWNER_KIND_IDS.filter((k) => k in OWNER_KINDS || k === current).map((value) => ({ value, label: kindWords(value) }));
