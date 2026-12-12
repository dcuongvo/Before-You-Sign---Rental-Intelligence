# Before You Sign — Seattle Rental Intelligence: Demo Runbook

## Before you go on stage (5 min)
1. `npm run dev` in `app/`, then open **http://localhost:3000**. Zoom the browser to ~110% so the back row can read it.
2. Do one warm-up run (click **Demo: Capitol Hill** → **Investigate**) so the server is compiled and warm.
3. Open a second tab at **http://localhost:3000/?replay**. This is the **backup**: a recorded real run, labeled as a replay on screen. Use it only if Wi-Fi or an API fails.
4. Close everything else. Turn off notifications.

## 30-second opening (memorize)
> "Yesterday, KIRO 7 reported the City of Seattle ordered four adults and a child out of a West Seattle rental. The boiler set off their carbon monoxide alarm, and the landlord missed the repair deadline. They're packing days before Christmas.
> In Seattle, the warning signs for a rental are usually public: city complaint records, whether the building is registered, the rules on what a landlord can charge. But nobody checks before signing, because it's spread across a dozen government sites.
> **Before You Sign — Seattle Rental Intelligence** is an AI investigator that checks an apartment, and the lease you were offered, against Seattle law, City records and the live web, before you commit."

## 2-minute live demo (timings from a real run)
| Time | Do | Say |
|---|---|---|
| 0:00 | Click **Demo: Capitol Hill**, then **Investigate before I sign** | "A real registered building on Capitol Hill. Rent $1,950, deposit $2,500, $200 in fees, a $600 pet deposit, a $50 late fee, lease starting January 1." |
| ~0:01 | Point at **Lease terms vs. Seattle law** | "Before any AI runs, our rule engine checks the lease against seattle.gov rules. Deposit plus fees is **$750 over** Seattle's one-month cap. The pet deposit and the late fee are over their limits too. And because the lease starts in 2027, a **new state law that takes effect January 1** requires a flood disclosure. Every line links to the official source." |
| ~0:03 | Point at **Regulatory verification** | "And we don't just hardcode the law or trust an AI to interpret it. Right now **Tavily is pulling today's official text** from seattle.gov, WA Commerce and the RCW, and **Claude is checking our encoded rules against it**. Each rule gets *Matches source*, *Change detected* or *Could not verify*. If a rule can't be confirmed, we flag it instead of claiming the lease is compliant." |
| ~0:05 | Point at **City of Seattle records** | "Live from Seattle's open data: registered, 23 units, and **11 city complaint records**, one still under investigation." |
| ~0:10 | Point at the **Investigation log** | "Now Claude takes over, with Tavily Search, Extract and Research as tools. Watch it work out who manages the building, **Bellwether Housing**, and search by that name *plus the address*. We told it a name is not an identity, so it won't mix this Annapolis up with another one. Tavily Research is writing a neighborhood risk brief in parallel." |
| ~0:35 | (Filler while Claude writes) Scroll the cost tiles | "$5,250 due at move-in. **$863 over the legal limit.**" |
| ~0:50 | **Neighborhood risk brief** appears | "Tavily Research found an **8-story, 172-unit redevelopment of the Goodwill site on Belmont** and another 8-story project on East Olive Way. That's construction noise right next door, which you'd want to know before a 12-month lease." |
| ~1:00 | **Verdict** appears; scroll the sections | "Red verdict. Every finding is labeled **Verified**, **Needs verification**, or **Not found**, with sources. It even tells you what it couldn't check, instead of making something up." |
| ~1:30 | Scroll to **Ask your landlord** / **Who to contact** | "Exact questions to send the landlord, the right to split move-in costs into 6 payments, and who to call." |
| ~1:45 | Closing line | ↓ |

If the report is slow (>60 s), keep talking over the cost tiles and the investigation log. Never wait in silence.

## The trust architecture (say this, it's the differentiator)
> "We don't just hardcode rental laws, and we don't blindly trust an AI to interpret them. **Tavily** retrieves the current regulations from official sources, **Claude** checks them against our rules and flags any change, and **deterministic code** does the exact math. Anything not confirmed today is marked 'needs verification'."

## How Claude and Tavily work together (Q&A answer)
- **Code** does the legal math, so dollar figures are exact and every one is cited to seattle.gov or the state law (RCW).
- **Seattle open data** (rental registration + SDCI code complaints) provides official records about the building.
- **Tavily** is the research engine: **Search** (advanced depth) for reviews, news and hazards; **Extract** to read a page before citing it; **Research** for an async neighborhood brief.
- **Claude Opus 5.5** is the investigator: it decides what to search next, requires two matching identifiers before attributing anything to the building, and writes a structured report where every claim is labeled and sourced.

## What makes it different
- Zillow helps you **find** an apartment. Before You Sign **investigates the decision**.
- It knows rules that are new or easy to miss: the 2027 flood disclosure, the 10% rent cap for 2027, Seattle's deposit and fee limits (stricter than state law).
- It's honest about uncertainty: Verified / Needs verification / Not found on every finding.

## Seattle impact
- About 190,000 registered rental units in Seattle (SDCI 2024 RRIO Annual Report).
- Next: check **rent-increase letters** (180-day notice, the state cap, relocation assistance for income-qualified renters after a 10%+ increase), and compare two apartments side by side.

## Architecture (one breath)
Next.js + TypeScript → one streaming API route → rule engine + Seattle open data + Census geocoder → Tavily Search / Extract / Research → Claude tool loop → structured JSON report → live UI. API keys stay on the server; nothing the renter enters is stored.

## Closing (memorize)
> "A lease is the biggest financial commitment most Seattle renters make every year, and they sign it blind. Before You Sign does a lawyer's due diligence in about a minute, and shows every source."

## Likely judge questions
- **"What if the AI is wrong?"** The dollar math isn't AI; it's code checked against seattle.gov. Claude only writes the narrative, must cite every claim, and labels anything unconfirmed.
- **"Where does the data come from?"** City of Seattle open data (live), seattle.gov and the RCW for rules, and Tavily for the web.
- **"Is this legal advice?"** No. It's information with sources, plus who to contact.
- **"Why not just ChatGPT?"** A chatbot doesn't query the city's registration and complaint records for the exact address, and it can't guarantee exact legal math. We do both, live.
