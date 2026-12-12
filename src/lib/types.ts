export interface LeaseInput {
  address: string;
  rent: number;
  deposit: number;
  fees: number; // non-refundable move-in fees (screening, cleaning, admin...)
  petDeposit: number;
  lateFee: number; // per month
  leaseMonths: number;
  leaseStart: string; // YYYY-MM-DD
  floodDisclosure: "yes" | "no" | "unsure";
}

export type Status = "violation" | "warning" | "ok" | "info";

export interface RuleCheck {
  id: string;
  title: string;
  status: Status;
  detail: string;
  sourceTitle: string;
  sourceUrl: string;
}

export interface RuleVerification {
  ruleId: string; // deposit-cap | fee-cap | pet-cap | late-fee | rent-notice | rent-cap | flood-2027
  rule: string;
  status: "matches" | "changed" | "unverified";
  officialText: string;
  sourceUrl: string;
  note: string;
}

export interface Registration {
  propertyName: string;
  address: string;
  units: string;
  status: string;
  registeredDate: string;
  expiresDate: string;
  url: string;
}

export interface Complaint {
  recordNum: string;
  type: string;
  status: string;
  address: string;
  openDate: string;
  description: string;
  url: string;
}

export interface CityRecords {
  geocoded: { matchedAddress: string; lat: number; lon: number } | null;
  registrations: Registration[];
  complaints: Complaint[]; // at this address
  nearbyComplaintCount: number | null; // within ~150m, last 2 years
  errors: string[];
}

export interface WebSource {
  title: string;
  url: string;
  content: string;
}

export type InvestigationEvent =
  | { type: "step"; id: string; label: string; state: "running" | "done" | "error"; detail?: string }
  | { type: "rules"; checks: RuleCheck[] }
  | { type: "records"; records: CityRecords }
  | { type: "sources"; sources: WebSource[] }
  | { type: "report"; report: unknown }
  | { type: "brief"; content: string; sources: WebSource[] }
  | { type: "verification"; items: RuleVerification[] }
  | { type: "error"; message: string }
  | { type: "done" };
