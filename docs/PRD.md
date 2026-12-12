# Before You Sign — Seattle Rental Intelligence: PRD

**Product name:** Before You Sign — Seattle Rental Intelligence

**One-line pitch:** An AI investigator that checks a Seattle apartment, and the lease you were offered, against city records and Seattle tenant law *before* you sign.

**Track:** A — City Hall Navigator (local rules, permits/records, who to contact).
**Deadline:** Dec 12, 2026, 1:00 PM. Solo build. Scope is cut to what one developer can ship and demo in ~1h45m.

## 1. Problem
Seattle renters sign leases with almost no due diligence. The information that matters is public but fragmented:
- Seattle-specific limits on deposits/fees that are stricter than state law (SMC 7.24) — most renters don't know them.
- Whether the building is registered as a rental with the city (RRIO) and whether it has open code/landlord-tenant complaints (SDCI).
- Statewide rent-increase caps (HB 1217) and Seattle's 180-day notice rule.
Listing sites (Zillow, Apartments.com) are built to sell the unit, not to investigate it.

## 2. Evidence (verified via Tavily + direct API calls, Dec 12 2026)
- Deposit + non-refundable move-in fees may not exceed first month's rent; fees only for screening/cleaning, max 10% of rent; pet deposit max 25%; installment rights; $10/mo late-fee cap — SMC 7.24 (seattle.gov/rentinginseattle; multiple secondary sources agree).
- Rent increases: 180 days' written notice in Seattle; no increase in first 12 months; state cap 7%+CPI or 10% (9.683% for 2026, 10% for 2027) — RCW 59.18.700 / HB 1217.
- EDRA: ≥10% housing-cost increase within 12 months + household ≤80% AMI ($81,700 for 1 person, 2026) + tenant moves → up to 3× monthly housing cost, paid by City, reimbursed by landlord (seattle.gov/rentinginseattle/edra).
- ~28k registered rental properties / ~190k units in RRIO (SDCI 2024 RRIO Annual Report).
- Open datasets confirmed queryable by address with no key: Rental Property Registration (`j2xh-c7vt`), Code Complaints & Violations (`ez4a-iug7`, includes "LandLord/Tenant" type).

## 3. Target users
Seattle renters about to sign or renew a lease — especially first-time renters, people new to Seattle, and anyone comparing two units.

## 4. Existing alternatives and limits
| Alternative | Limitation |
|---|---|
| Zillow / Apartments.com | Marketing; no legal check, no city records |
| seattle.gov Renting in Seattle | Accurate but generic; renter must apply rules to their own numbers |
| SDCI Shaping Seattle map / portal | Raw records, no interpretation |
| Tenant hotlines | Helpful but reactive, after a problem occurs |

## 5. Solution
User enters an address + lease terms (rent, deposit, fees, pet deposit, late fee). The app:
1. Runs **deterministic legal checks** in code (no LLM math) against Seattle/WA rules.
2. Pulls **city records** for the address (rental registration, code complaints).
3. Uses **Tavily** to research the building and neighborhood (news, landlord issues, construction/flood/risk) and to pull official rule pages for citations.
4. Uses **Claude** as the investigator: decides follow-up Tavily searches, cross-references evidence, and writes an evidence-backed report where every finding is labeled **Verified**, **Needs verification**, or **Not found**.

## 6. User journey
Land → fill form (or click a demo preset) → "Investigate" → live progress feed of agent steps → report: verdict banner, 5 sections (Rights, Property, Risks, Costs, Next steps), landlord questions, sources.

## 7. Core features (MVP)
- P0 Address + lease details form, demo presets
- P0 Live research feed (streamed steps)
- P0 Rules engine: deposit/fee cap, fee purpose cap, pet deposit cap, late fee cap, installment rights
- P0 City records: RRIO registration + code complaints near the address
- P0 Tavily research + Claude evidence-backed report with citations
- P1 Questions to ask the landlord, who to contact (Renting in Seattle helpline etc.)
- P1 Compare two apartments (only if time remains)

## 8. Explicitly excluded
Lease PDF upload, map, accounts, database, saved reports, rent-increase/EDRA calculator (strong follow-up idea), homebuyers, apartment search.

## 9. Claude usage
- Model `claude-opus-5-5`, adaptive thinking, server-side refusal fallback.
- Phase A — investigator loop: given the evidence bundle, Claude may call `tavily_search` / `tavily_extract` (capped at a few calls) to fill gaps.
- Phase B — report: structured output (Zod schema) so the UI renders reliably. Claude must not invent records; anything not in evidence is "Not found / needs verification".

## 10. Tavily usage
- **Search:** building/address news and complaints; neighborhood risks; official rule pages (`include_domains: seattle.gov`).
- **Extract:** Claude-initiated reading of a specific page to confirm a claim.
- **Research (`mini`):** async neighborhood risk brief (construction, flooding, safety) started in parallel with the rest of the pipeline; 75 s deadline, skipped gracefully on timeout. Gives the app three stacked Tavily capabilities (Search + Extract + Research), which the organizers' guide says the best projects do.
- **Crawl / Map:** not in the live path. Future work: nightly crawl of seattle.gov/rentinginseattle into a rules cache so rule text stays current.

## 11. Architecture & data flow
Next.js (App Router, TS, Tailwind). One API route `POST /api/investigate` streams NDJSON events.
```
form → /api/investigate
  ├─ geocode (US Census geocoder, no key)
  ├─ Socrata: RRIO registration + SDCI complaints within ~60 m
  ├─ rules engine (pure TS)
  ├─ Tavily searches (parallel)
  ├─ Claude investigator loop (Tavily tools)
  └─ Claude structured report → stream "report" event → UI
```
Secrets (`ANTHROPIC_API_KEY`, `TAVILY_API_KEY`) only in `.env.local`, used only server-side.

## 12. UI/UX
Clean civic look, one primary button, progress feed with check marks, color-coded status chips, every factual claim with a source link, disclaimer "Not legal advice".

## 13. Errors & fallbacks
Each step fails independently and reports "unavailable" rather than breaking the run. Geocode failure → fall back to address-string match. Tavily/Claude missing key → clear error message in UI. Rules engine always runs.

## 14. Security
Keys server-only; no keys in client bundle, logs, or git. Complaint free text is summarized, not shown raw. No user data stored.

## 15. Testing
Manual end-to-end on 2–3 real Seattle addresses; unit sanity of rules engine via a quick script; `npm run build` passes.

## 16. Demo scenario
Preset: real registered building (1531 Belmont Ave, Capitol Hill), rent $1,950, deposit $2,500, fees $200. App flags deposit+fees $2,700 > $1,950 legal max (over by $750), confirms RRIO registration, surfaces complaint history and neighborhood findings from Tavily, and generates landlord questions.

## 17. Implementation phases
1. Scaffold + env + data clients (Socrata, geocode, Tavily) — verify with curl
2. Rules engine
3. Streaming API route + Claude loop + structured report
4. UI: form, progress feed, report
5. Polish, demo presets, README/CLAUDE.md, pitch

## 18. Success criteria
End-to-end run on a real address in < ~90 s, with real Tavily results, citations, and at least one correct legal flag.
