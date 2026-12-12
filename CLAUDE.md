# Before You Sign — Seattle Rental Intelligence

AI rental due-diligence investigator for Seattle renters (Seattle Claude × Tavily Build Day, Dec 12 2026, Track A: City Hall Navigator). Full PRD: `docs/PRD.md`.

## Objective
User enters an apartment address and the lease terms they were offered. The app checks the terms against Seattle/WA law (deterministic code), pulls City of Seattle records for the address, researches the building and area with Tavily, and has Claude produce an evidence-backed report. Every finding is labeled verified / needs verification / not found. Never fabricate records.

## Architecture
- Next.js 16 App Router, React 19, TypeScript, Tailwind 4. `cacheComponents` is on, so **do not add `export const runtime`** to route files (build error).
- `POST /api/investigate` streams NDJSON `InvestigationEvent`s (`src/lib/types.ts`): `step`, `rules`, `records`, `sources`, `report`, `error`, `done`.
- Pipeline (`src/app/api/investigate/route.ts`):
  1. `runRuleChecks` (`src/lib/rules.ts`): pure TS, no LLM math. Rule text verified against seattle.gov Renting in Seattle pages.
  2. `lookupCityRecords` (`src/lib/city.ts`): US Census geocoder (no key) → Socrata. Match by street-text prefix (`'1531 BELMONT %'`) because Census coordinates can be ~70 m off city points; 150 m radius is used only for the nearby count.
  3. Two baseline `tavilySearch` calls in parallel (building reviews/news, area hazards).
  4. `investigate` (`src/lib/agent.ts`): Claude manual tool loop with `tavily_search` / `tavily_extract`, max 3 rounds, effort `low`.
  5. `writeReport`: Claude structured output (`output_config.format` JSON schema), effort `medium`.
- UI: `src/app/page.tsx`, a single client component that reads the stream and renders the log, legal checks, city records, report, and sources.

## Folder structure
```
docs/PRD.md
src/app/page.tsx                    UI
src/app/api/investigate/route.ts    streaming pipeline
src/lib/rules.ts                    Seattle/WA rule engine
src/lib/city.ts                     geocode + Socrata
src/lib/tavily.ts                   Tavily REST client
src/lib/agent.ts                    Claude loop + report
src/lib/types.ts                    shared types
```

## Commands
- `npm run dev`: http://localhost:3000
- `npx tsc --noEmit`: type check
- `npm run build`: production build
- API smoke test: `curl -N -X POST localhost:3000/api/investigate -H "Content-Type: application/json" -d '{"address":"1531 Belmont Ave, Seattle, WA","rent":1950,"deposit":2500,"fees":200,"petDeposit":600,"lateFee":50,"leaseMonths":12}'`

## Environment variables (`.env.local`, gitignored; template in `.env.example`)
- `ANTHROPIC_API_KEY`
- `TAVILY_API_KEY`
Server-side only. Never log keys, never prefix them with `NEXT_PUBLIC_`.

## Tavily integration
REST endpoints with `Authorization: Bearer $TAVILY_API_KEY`:
- `POST /search`: 2 baseline queries, plus any Claude makes through the `tavily_search` tool. Results are capped at 1,200 characters each.
- `POST /extract`: Claude's `tavily_extract` tool. Capped at 4,000 characters.
- `POST /research` (`model: "mini"`) then `GET /research/{request_id}`: neighborhood risk brief, started right after the city records step and run in parallel with the rest. It has a 75 s deadline; on timeout the run continues without it.
Crawl and Map are not used in the live path. Reference material: `../reference/tavily-hackathon-starter/.agents/skills/tavily-sdk/references/` (cloned starter repo; read only, don't run).

## Claude integration
`@anthropic-ai/sdk`, model `claude-opus-5-5`, through `client.beta.messages.create` with beta `server-side-fallback-2026-07-01` and `fallbacks: "default"` (refusal fallback). Always check `stop_reason === "refusal"`. Thinking is always on for this model, so never send `thinking: {type: "disabled"}` or `budget_tokens`. No assistant prefill. Forced `tool_choice` is not allowed; use `auto` plus instructions.

## Conventions
- Every factual claim shown in the UI carries a source URL.
- City complaint records are allegations; show type/status/date and link to the record. Do not render free-text descriptions raw.
- Each pipeline step fails independently and emits `step` with `state: "error"`; never crash the whole run for one source.

## Testing
Manual end-to-end with the demo presets; curl smoke test above; `npx tsc --noEmit`.

## Patterns adopted from tavily-hackathon-starter
- `explainError()` (agent.ts): plain-English messages for bad keys, missing credits, rate limits. Tavily 432 = plan limit, 433 = pay-as-you-go limit (verified in docs.tavily.com).
- Claude's `tavily_search` tool uses `search_depth: "advanced"` and exposes `topic`, `time_range`, `include_domains`, `exclude_domains`; `tavily_extract` takes up to 3 `urls` plus a rerank `query`.
- System prompt adds the `tavily-entity` rule (a name is not an identity; two identifiers must agree) and the `researcher.md` evidence rules (a snippet is a lead; prefer authoritative sources; a gap is a result).
- Report titles state the finding, not the topic (from `report-writer.md`).

## Status
- [x] Scaffold, rule engine, city records, Tavily client, Claude loop + report, streaming UI
- [x] 2027 flood-disclosure rule (RCW 59.18.060(13), leases after Dec 31, 2026)
- [x] End-to-end with real keys on 1531 Belmont: red verdict, $862.50 over caps, building identity confirmed through Bellwether Housing, open complaints surfaced. Took ~123 s, so latency tuning is in progress.
- [x] Latency: report no longer waits on Tavily Research (brief streams into its own card); report effort `low`. Full run is ~50–60 s.
- [x] Demo backup: `/?replay` plays back `public/demo/capitol-hill.ndjson` (a recorded real run, labeled in the UI). Re-record with the script in docs if the output changes.
- [x] `npm run build` passes; keys verified absent from `.next/static`.
- [x] Demo runbook: `docs/DEMO.md`
- [x] Regulatory verification (`src/lib/verify.ts`): Tavily Extract (seattle.gov move-in costs, Renting in Seattle, RCW 59.18.060) + Search (commerce.wa.gov rent cap, leg.wa.gov) → Claude structured compare → `verification` event. Runs in parallel; awaited before the report so that unconfirmed rules force needs_verification. "matches" is downgraded to "unverified" if the cited URL wasn't returned by Tavily. Hidden in replay mode (recording predates it).
- [ ] Compare two apartments (P1, post-hackathon)
