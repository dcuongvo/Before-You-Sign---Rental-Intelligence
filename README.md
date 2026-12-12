# Before You Sign — Seattle Rental Intelligence

**An AI investigator that checks a Seattle apartment, and the lease you were offered, against Seattle law, City records and the live web before you sign.**

Built at the Seattle Claude Community × Tavily Build Day (Dec 12, 2026). Track: City Hall Navigator.

Zillow helps you *find* an apartment. Before You Sign *investigates the decision*.

**Demo video (2:14, recorded from a real live run):** [`docs/demo/before-you-sign-demo-final.webm`](docs/demo/before-you-sign-demo-final.webm)

## What it does
Enter an address and the lease terms. In about a minute you get:

1. **Lease vs. Seattle law (instant):** deposit + fees cap (one month's rent), 10% fee cap, 25% pet-deposit cap, $10 late-fee cap, your right to pay move-in costs in installments, the **new 2027 flood-disclosure requirement** (RCW 59.18.060(13)), and rent-increase protections. Computed in code, not by the AI, and every rule links to seattle.gov or the RCW.
2. **Regulatory verification (legal freshness check):** while the investigation runs, Tavily retrieves today's official text (seattle.gov, WA Commerce, RCW) and Claude compares it against each encoded rule: *Matches source*, *Change detected*, or *Could not verify*. Unconfirmed rules mark the dependent checks "needs verification" instead of claiming compliance. Only URLs Tavily actually returned are accepted as citations.
3. **City of Seattle records (live):** rental registration (RRIO) and SDCI code complaints for the address, plus complaints nearby.
4. **Live web research with Tavily:** Search (reviews, news, construction, hazards), Extract (read a page before citing it), and Research (an async neighborhood risk brief).
5. **Claude as investigator:** decides what to research next, confirms the building's identity (two identifiers must agree), and writes a structured report. Every finding is labeled **Verified / Needs verification / Not found** and cited.
6. **Next steps:** questions to ask the landlord and who to contact.

## Stack
Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · Claude Opus 5.5 (`@anthropic-ai/sdk`) · Tavily Search / Extract / Research · City of Seattle Socrata open data · US Census geocoder

```
form → POST /api/investigate (streams progress events)
  ├─ rule engine (src/lib/rules.ts)
  ├─ regulatory verification: Tavily official sources → Claude compare (src/lib/verify.ts)
  ├─ Census geocoder + Seattle open data (src/lib/city.ts)
  ├─ Tavily Search / Research (src/lib/tavily.ts)
  ├─ Claude tool loop with tavily_search / tavily_extract (src/lib/agent.ts)
  └─ Claude structured report → live UI (src/app/page.tsx)
```

## Run it
```bash
npm install
cp .env.example .env.local   # add ANTHROPIC_API_KEY and TAVILY_API_KEY
npm run dev                  # http://localhost:3000
```
Click **Demo: Capitol Hill**, then **Investigate before I sign**. Open `/?replay` to play back a recorded real run (labeled as a replay on screen).

## Data sources
- City of Seattle Open Data: [Rental Property Registration](https://data.seattle.gov/d/j2xh-c7vt), [Code Complaints and Violations](https://data.seattle.gov/d/ez4a-iug7)
- [Renting in Seattle](https://www.seattle.gov/rentinginseattle) (City rules)
- [RCW 59.18](https://app.leg.wa.gov/RCW/default.aspx?cite=59.18) (Washington Residential Landlord-Tenant Act)

Docs: [`docs/PRD.md`](docs/PRD.md) · [`docs/DEMO.md`](docs/DEMO.md)

*Information, not legal advice. City complaint records are allegations under review, not proven violations.*
