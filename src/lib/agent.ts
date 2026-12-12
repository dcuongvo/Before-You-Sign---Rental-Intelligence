import Anthropic from "@anthropic-ai/sdk";
import { TavilyError, tavilyExtract, tavilySearch } from "./tavily";
import type { CityRecords, InvestigationEvent, LeaseInput, RuleCheck, WebSource } from "./types";
import { leaseCosts } from "./rules";

const MODEL = "claude-opus-5-5";
const BETAS = ["server-side-fallback-2026-07-01"];
const MAX_TOOL_ROUNDS = 3;

type Emit = (e: InvestigationEvent) => void;

const today = () => new Date().toISOString().slice(0, 10);

const SYSTEM = () => `Today is ${today()}. You are "Before You Sign", a meticulous rental due-diligence investigator for Seattle renters.
You receive: the renter's lease terms, deterministic legal checks (already computed in code; trust their math, do not recompute), City of Seattle records for the address, and web research from Tavily.

Identify the building before attributing anything to it:
- A name is not an identity. Many buildings share names ("The Annapolis" exists in several cities). Attribute a review, news story, or lawsuit to this property only when two identifiers agree: the building name plus the street address, or the address plus the property manager from the city registration. Otherwise discard it or mark it needs_verification and say why.
- Put the street address or registered manager into follow-up searches, not the bare building name.

Evidence rules:
- A search snippet is a lead, not proof. Before stating a number, date, or quote, extract the page.
- Prefer the authoritative source: seattle.gov, the City's open data records, RCW / app.leg.wa.gov, King County. Use news or blogs only for facts the authoritative page does not state, and say so.
- Never invent records, violations, reviews, or facts. A gap is a useful result: say what was searched and not found, and what the renter should verify.
- Status labels: "verified" = directly supported by a cited page in the evidence; "needs_verification" = suggestive, indirect, or single non-authoritative source; "not_found" = searched, nothing found.
- City code complaints are allegations filed with the city, not proven violations. Summarize neutrally; never quote names or personal details.
- For a recent topic, trust what you just retrieved over your training data.

Style: concrete, plain language, short sentences, renter-first. This is information, not legal advice.`;

const tools: Anthropic.Beta.BetaTool[] = [
  {
    name: "tavily_search",
    description:
      "Search the live web with Tavily (advanced depth: relevance-ranked chunks). Use for tenant reviews, landlord/property-manager history, building news, nearby construction, flooding or hazards. Include the street address or manager name in the query. Run independent searches in parallel. Returns titles, URLs and snippets; snippets are leads, extract pages before citing numbers.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Short, specific search-engine query (under 400 chars)" },
        topic: { type: "string", enum: ["general", "news"], description: "Use 'news' for recent reporting" },
        time_range: {
          type: "string",
          enum: ["day", "week", "month", "year"],
          description: "Optional recency filter",
        },
        include_domains: {
          type: "array",
          items: { type: "string" },
          description: "Restrict to these domains, e.g. ['seattle.gov', 'kingcounty.gov']",
        },
        exclude_domains: {
          type: "array",
          items: { type: "string" },
          description: "Skip these domains, e.g. listing sites",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "tavily_extract",
    description:
      "Read the full content of up to 3 URLs from earlier results, to confirm a specific claim before citing it. Pass a query so the most relevant passages come back.",
    input_schema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" }, description: "1-3 URLs" },
        query: { type: "string", description: "What you are looking for on the pages" },
      },
      required: ["urls"],
    },
  },
];

const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "sections", "landlord_questions", "contacts"],
  properties: {
    verdict: {
      type: "object",
      additionalProperties: false,
      required: ["level", "headline", "summary"],
      properties: {
        level: { type: "string", enum: ["red", "yellow", "green"] },
        headline: { type: "string" },
        summary: { type: "string" },
      },
    },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "title", "findings"],
        properties: {
          key: { type: "string", enum: ["rights", "property", "risks", "costs", "next_steps"] },
          title: { type: "string" },
          findings: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["title", "detail", "status", "severity", "sources"],
              properties: {
                title: { type: "string" },
                detail: { type: "string" },
                status: { type: "string", enum: ["verified", "needs_verification", "not_found"] },
                severity: { type: "string", enum: ["high", "medium", "low", "info"] },
                sources: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["title", "url"],
                    properties: { title: { type: "string" }, url: { type: "string" } },
                  },
                },
              },
            },
          },
        },
      },
    },
    landlord_questions: { type: "array", items: { type: "string" } },
    contacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "why", "url"],
        properties: { name: { type: "string" }, why: { type: "string" }, url: { type: "string" } },
      },
    },
  },
} as const;

function evidenceBlock(
  input: LeaseInput,
  checks: RuleCheck[],
  records: CityRecords,
  sources: WebSource[],
): string {
  const costs = leaseCosts(input);
  return JSON.stringify(
    {
      lease: input,
      computed_costs: costs,
      legal_checks: checks,
      city_records: {
        geocoded: records.geocoded,
        rental_registration_RRIO: records.registrations,
        code_complaints_at_address: records.complaints,
        complaints_within_150m_last_2_years: records.nearbyComplaintCount,
        lookup_errors: records.errors,
        datasets: {
          registration: "https://data.seattle.gov/d/j2xh-c7vt",
          complaints: "https://data.seattle.gov/d/ez4a-iug7",
        },
      },
      web_research_tavily: sources,
    },
    null,
    1,
  );
}

function client() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set in .env.local");
  return new Anthropic();
}

/** Turn the common key / credit errors into one plain line (pattern from tavily-hackathon-starter). */
export function explainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof Anthropic.AuthenticationError)
    return "Claude rejected ANTHROPIC_API_KEY. Copy it again from console.anthropic.com into .env.local and restart.";
  if (e instanceof Anthropic.NotFoundError) return "Claude does not recognize the model ID.";
  if (e instanceof Anthropic.RateLimitError) return "Claude rate limit hit. Wait a few seconds and try again.";
  if (e instanceof Anthropic.APIError && /credit balance/i.test(msg))
    return "This Claude API account has no credits. Claim the Build Day credits in the Console, then retry.";
  if (e instanceof TavilyError) {
    if (e.status === 401) return "Tavily rejected TAVILY_API_KEY (or it is missing). Copy it again from app.tavily.com.";
    if (e.status === 432 || e.status === 433) return "This Tavily key is out of credits. Redeem the Build Day code at app.tavily.com.";
  }
  return msg;
}

/** Phase A: Claude decides what extra research is needed and runs Tavily tools. */
export async function investigate(
  input: LeaseInput,
  checks: RuleCheck[],
  records: CityRecords,
  sources: WebSource[],
  emit: Emit,
): Promise<string> {
  const anthropic = client();
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: `Evidence gathered so far:\n${evidenceBlock(input, checks, records, sources)}\n\nYou may run up to ${MAX_TOOL_ROUNDS} rounds of follow-up research with the Tavily tools to close the most important gaps (e.g. landlord or property manager history, building-specific news, nearby construction or hazards). Then write concise investigation notes: what you confirmed, what you could not confirm, with URLs.`,
    },
  ];

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const res = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: BETAS,
      fallbacks: "default",
      system: SYSTEM(),
      output_config: { effort: "low" },
      tools,
      messages,
    } as Anthropic.Beta.MessageCreateParamsNonStreaming);

    if (res.stop_reason === "refusal") throw new Error("Claude declined this request.");
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });

    const toolUses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || toolUses.length === 0 || round === MAX_TOOL_ROUNDS) {
      return res.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
    }

    const results = await Promise.all(
      toolUses.map(async (tu): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        const args = tu.input as {
          query?: string;
          urls?: string[] | string;
          topic?: "general" | "news";
          time_range?: "day" | "week" | "month" | "year";
          include_domains?: string[];
          exclude_domains?: string[];
        };
        const urls = (Array.isArray(args.urls) ? args.urls : args.urls ? [args.urls] : []).filter(Boolean);
        const id = `claude-${tu.id}`;
        const label =
          tu.name === "tavily_search"
            ? `Claude → Tavily Search: “${args.query}”`
            : `Claude → Tavily Extract: ${urls.map((u) => u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 50)).join(", ")}`;
        emit({ type: "step", id, label, state: "running" });
        try {
          if (tu.name === "tavily_search" && !args.query) throw new Error("query is required");
          if (tu.name === "tavily_extract" && urls.length === 0) throw new Error("urls is required");
          const found =
            tu.name === "tavily_search"
              ? await tavilySearch(String(args.query), {
                  maxResults: 5,
                  depth: "advanced",
                  topic: args.topic,
                  timeRange: args.time_range,
                  includeDomains: args.include_domains,
                  excludeDomains: args.exclude_domains,
                })
              : await tavilyExtract(urls, args.query);
          emit({ type: "sources", sources: found });
          emit({ type: "step", id, label, state: "done", detail: `${found.length} result(s)` });
          return { type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(found) };
        } catch (e) {
          emit({ type: "step", id, label, state: "error", detail: explainError(e) });
          return { type: "tool_result", tool_use_id: tu.id, content: (e as Error).message, is_error: true };
        }
      }),
    );
    const content: Anthropic.Beta.BetaContentBlockParam[] = [...results];
    if (round === MAX_TOOL_ROUNDS - 1) {
      content.push({ type: "text", text: "Research budget used up. Do not call more tools; write your investigation notes now." });
    }
    messages.push({ role: "user", content });
  }
  return "";
}

/** Phase B: structured, evidence-backed report. */
export async function writeReport(
  input: LeaseInput,
  checks: RuleCheck[],
  records: CityRecords,
  sources: WebSource[],
  notes: string,
): Promise<unknown> {
  const anthropic = client();
  const res = await anthropic.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: BETAS,
    fallbacks: "default",
    system: SYSTEM(),
    output_config: { effort: "low", format: { type: "json_schema", schema: REPORT_SCHEMA } },
    messages: [
      {
        role: "user",
        content: `Evidence:\n${evidenceBlock(input, checks, records, sources)}\n\nInvestigator notes:\n${notes}\n\nWrite the final report for the renter. Use exactly these five sections in order: rights ("Know your rights"), property ("Know your property"), risks ("Know your risks"), costs ("Know your costs"), next_steps ("Know your next steps"). 2–3 findings per section (keep each detail to 1–3 sentences), each with sources (URLs from the evidence only; city record links or dataset URLs for city data). A claim without a URL in the evidence does not go in the report unless it is labeled not_found.
Finding titles must state the specific result, not the topic: "Deposit is $750 over Seattle's legal cap", not "Deposit". The verdict headline does the same. Bold nothing; plain text only.
Include 4–5 specific questions to ask the landlord, and 2–3 contacts (e.g. Renting in Seattle helpline https://www.seattle.gov/rentinginseattle, SDCI). Verdict: red if any legal violation or serious unresolved issue, yellow if things need verification, green otherwise.`,
      },
    ],
  } as Anthropic.Beta.MessageCreateParamsNonStreaming);

  if (res.stop_reason === "refusal") throw new Error("Claude declined to write the report.");
  const text = res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  return JSON.parse(text);
}
