import type { LeaseInput, RuleCheck } from "./types";

// Deterministic Seattle / Washington rental rule checks.
// Rule text verified against seattle.gov "Renting in Seattle" pages on 2026-12-12.
const MOVE_IN_URL = "https://www.seattle.gov/rentinginseattle/renters/moving-in/move-in-costs";
const INSTALLMENT_URL =
  "https://seattle.gov/rentinginseattle/housing-providers/moving-a-tenant-in/move-in-fees-and-deposits";
const RIS_URL = "https://www.seattle.gov/rentinginseattle";
const EDRA_URL = "https://www.seattle.gov/rentinginseattle/edra";

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function runRuleChecks(input: LeaseInput): RuleCheck[] {
  const { rent, deposit, fees, petDeposit, lateFee, leaseMonths } = input;
  const checks: RuleCheck[] = [];

  // 1. Deposit + non-refundable fees <= one month's rent
  const combined = deposit + fees;
  checks.push(
    combined > rent
      ? {
          id: "deposit-cap",
          title: "Deposit + move-in fees exceed one month's rent",
          status: "violation",
          detail: `Security deposit (${usd(deposit)}) + non-refundable fees (${usd(fees)}) = ${usd(combined)}. Seattle caps the combined total at one month's rent (${usd(rent)}). That is ${usd(combined - rent)} over the limit.`,
          sourceTitle: "Renting in Seattle: Move-in costs",
          sourceUrl: MOVE_IN_URL,
        }
      : {
          id: "deposit-cap",
          title: "Deposit + move-in fees within the one-month cap",
          status: "ok",
          detail: `${usd(combined)} combined, at or under one month's rent (${usd(rent)}).`,
          sourceTitle: "Renting in Seattle: Move-in costs",
          sourceUrl: MOVE_IN_URL,
        },
  );

  // 2. Non-refundable fees <= 10% of rent, screening/cleaning only
  const feeCap = rent * 0.1;
  checks.push(
    fees > feeCap
      ? {
          id: "fee-cap",
          title: "Non-refundable fees above 10% of rent",
          status: "warning",
          detail: `Fees of ${usd(fees)} exceed 10% of rent (${usd(feeCap)}). Fees may only cover screening and cleaning; a landlord may exceed 10% only if actual screening costs are higher. Ask for an itemized breakdown.`,
          sourceTitle: "Renting in Seattle: Move-in costs",
          sourceUrl: MOVE_IN_URL,
        }
      : {
          id: "fee-cap",
          title: "Non-refundable fees within 10% of rent",
          status: "ok",
          detail: `${usd(fees)} is within the ${usd(feeCap)} limit. Fees may only be for screening and cleaning.`,
          sourceTitle: "Renting in Seattle: Move-in costs",
          sourceUrl: MOVE_IN_URL,
        },
  );

  // 3. Pet deposit <= 25% of rent
  if (petDeposit > 0) {
    const petCap = rent * 0.25;
    checks.push(
      petDeposit > petCap
        ? {
            id: "pet-cap",
            title: "Pet deposit above 25% of rent",
            status: "violation",
            detail: `Pet deposit ${usd(petDeposit)} exceeds the 25% cap (${usd(petCap)}) by ${usd(petDeposit - petCap)}. Pet deposits cannot be charged for service animals.`,
            sourceTitle: "Renting in Seattle: Move-in costs",
            sourceUrl: MOVE_IN_URL,
          }
        : {
            id: "pet-cap",
            title: "Pet deposit within 25% cap",
            status: "ok",
            detail: `${usd(petDeposit)} is within the ${usd(petCap)} limit.`,
            sourceTitle: "Renting in Seattle: Move-in costs",
            sourceUrl: MOVE_IN_URL,
          },
    );
  }

  // 4. Late fee <= $10/month
  if (lateFee > 0) {
    checks.push(
      lateFee > 10
        ? {
            id: "late-fee",
            title: "Late fee above Seattle's $10/month cap",
            status: "violation",
            detail: `The lease lists a ${usd(lateFee)} late fee. Seattle caps late fees at $10 per month.`,
            sourceTitle: "Renting in Seattle: Most recent rental regulations",
            sourceUrl: RIS_URL,
          }
        : {
            id: "late-fee",
            title: "Late fee within $10/month cap",
            status: "ok",
            detail: `${usd(lateFee)} per month is within the cap.`,
            sourceTitle: "Renting in Seattle: Most recent rental regulations",
            sourceUrl: RIS_URL,
          },
    );
  }

  // 5. Installment right
  const installments = leaseMonths >= 6 ? 6 : leaseMonths > 1 ? 4 : 2;
  checks.push({
    id: "installments",
    title: `You can pay move-in costs in ${installments} installments`,
    status: "info",
    detail: `For a ${leaseMonths}-month lease, Seattle lets you split the security deposit and fees into ${installments} equal monthly payments${petDeposit > 0 ? " and the pet deposit into 3" : ""}. Request it in writing before you sign.`,
    sourceTitle: "Renting in Seattle: Move-in fees & installment payments",
    sourceUrl: INSTALLMENT_URL,
  });

  // 6. NEW for 2027: flood disclosure (RCW 59.18.060(13), SSB 6237, Ch. 234 Laws of 2026)
  const signedIn2027 = input.leaseStart >= "2027-01-01";
  const floodBase = {
    id: "flood-2027",
    sourceTitle: "RCW 59.18.060 (landlord duties, subsection 13)",
    sourceUrl: "https://app.leg.wa.gov/RCW/default.aspx?cite=59.18.060",
  };
  if (!signedIn2027) {
    checks.push({
      ...floodBase,
      title: "New in 2027: flood disclosure in every lease",
      status: "info",
      detail:
        "Leases entered into after Dec 31, 2026 must tell you the property may be in a flood area, that the landlord's insurance does not cover your belongings (consider renter's and flood insurance), and where to find county hazard information. If you sign in January or later, expect this in the lease.",
    });
  } else if (input.floodDisclosure === "yes") {
    checks.push({
      ...floodBase,
      title: "2027 flood disclosure included",
      status: "ok",
      detail: "Required for leases signed after Dec 31, 2026. Note: the landlord's insurance does not cover your belongings; consider renter's and flood insurance.",
    });
  } else {
    checks.push({
      ...floodBase,
      title:
        input.floodDisclosure === "no"
          ? "Lease is missing the flood disclosure required from Jan 1, 2027"
          : "Check the lease for the flood disclosure required from Jan 1, 2027",
      status: input.floodDisclosure === "no" ? "violation" : "warning",
      detail:
        "A lease starting in 2027 must include a flood disclosure: the property may be in a flood area, the landlord's insurance does not cover tenant belongings (renter's/flood insurance recommended), and county hazard information is available. Ask the landlord to add it before you sign.",
    });
  }

  // 7. Future rent increases
  checks.push({
    id: "rent-increase",
    title: "Future rent increases are limited",
    status: "info",
    detail:
      "No rent increase in the first 12 months. After that, Seattle requires 180 days' written notice, and Washington caps yearly increases at 7% + CPI or 10%, whichever is lower (9.683% for 2026, 10% for 2027). If housing costs rise 10%+ within 12 months, income-qualified renters (≤80% AMI) who move may get up to 3 months' housing costs through EDRA.",
    sourceTitle: "Renting in Seattle: EDRA",
    sourceUrl: EDRA_URL,
  });

  return checks;
}

export function leaseCosts(input: LeaseInput) {
  const totalRent = input.rent * input.leaseMonths;
  const upfront = input.rent + input.deposit + input.fees + input.petDeposit;
  const legalMaxDepositPlusFees = input.rent;
  const overcharge = Math.max(0, input.deposit + input.fees - input.rent) +
    Math.max(0, input.petDeposit - input.rent * 0.25);
  return { totalRent, upfront, legalMaxDepositPlusFees, overcharge };
}
