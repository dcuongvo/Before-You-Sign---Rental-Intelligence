import Anthropic from "@anthropic-ai/sdk";
import { tavilyExtract, tavilySearch } from "./tavily";
import type { InvestigationEvent, RuleVerification, WebSource } from "./types";

// The rules our deterministic engine encodes. Verification checks these against
// live official text; the engine still does all the math.
export const ENCODED_RULES: { id: string; rule: string; encoded: string }[] = [
  { id: "deposit-cap", rule: "Security deposit + fees limit", encoded: "Security deposit plus non-refundable move-in fees may not exceed one month's rent (Seattle)." },
  { id: "fee-cap", rule: "Non-refundable fee limit", encoded: "Non-refundable move-in fees only for screening/cleaning, max 10% of one month's rent (Seattle)." },
  { id: "pet-cap", rule: "Pet deposit limit", encoded: "Pet damage deposit max 25% of one month's rent (Seattle)." },
  { id: "late-fee", rule: "Late fee limit", encoded: "Late fees may not exceed $10 per month (Seattle)." },
  { id: "rent-notice", rule: "Rent increase notice", encoded: "Seattle requires at least 180 days' written notice of any housing cost increase." },
  { id: "rent-cap", rule: "Annual rent increase cap (2027)", encoded: "Washington caps annual increases at 7% + CPI or 10%, whichever is lower; the 2027 maximum is 10%." },
  { id: "flood-2027", rule: "Flood disclosure (2027)", encoded: "Leases entered into after Dec 31, 2026 must include a flood disclosure (RCW 59.18.060(13))." },
];

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["rule_id", "status", "official_text", "source_url", "note"],
        properties: {
          rule_id: { type: "string", enum: ENCODED_RULES.map((r) => r.id) },
          status: { type: "string", enum: ["matches", "changed", "unverified"] },
          official_text: { type: "string" },
          source_url: { type: "string" },
          note: { type: "string" },
        },
      },
    },
  },
} as const;

type Emit = (e: InvestigationEvent) => void;

function unverifiedAll(note: string): RuleVerification[] {
  return ENCODED_RULES.map((r) => ({
    ruleId: r.id,
    rule: r.rule,
    status: "unverified",
    officialText: "",
    sourceUrl: "",
    note,
  }));
}

/** Retrieve current official rule text with Tavily, then have Claude compare it to the encoded rules. */
export async function verifyRules(emit: Emit): Promise<RuleVerification[]> {
  const fetchLabel = "Tavily: retrieving current rules from seattle.gov, WA Commerce & RCW";
  emit({ type: "step", id: "verify-fetch", label: fetchLabel, state: "running" });

  const settled = await Promise.allSettled([
    tavilyExtract(
      [
        "https://www.seattle.gov/rentinginseattle/renters/moving-in/move-in-costs",
        "https://www.seattle.gov/rentinginseattle",
        "https://app.leg.wa.gov/RCW/default.aspx?cite=59.18.060",
      ],
      "security deposit fees pet deposit late fee limits rent increase notice 180 days flood disclosure flood area renter's insurance",
    ),
    tavilySearch("Washington rent stabilization maximum allowable rent increase 2027", {
      maxResults: 3,
      depth: "advanced",
      includeDomains: ["commerce.wa.gov"],
    }),
    tavilySearch("RCW 59.18.060 landlord flood disclosure lease", {
      maxResults: 3,
      depth: "advanced",
      includeDomains: ["app.leg.wa.gov", "leg.wa.gov"],
    }),
  ]);
  const official: WebSource[] = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  emit({
    type: "step",
    id: "verify-fetch",
    label: fetchLabel,
    state: official.length ? "done" : "error",
    detail: official.length ? `${official.length} official source(s)` : "No official sources retrieved",
  });
  if (!official.length) return unverifiedAll("Current regulation could not be verified (official sources unavailable).");

  const cmpLabel = "Claude: comparing official text with our encoded rules";
  emit({ type: "step", id: "verify-compare", label: cmpLabel, state: "running" });
  try {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
    const anthropic = new Anthropic();
    const res = await anthropic.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system:
        "You verify encoded legal rules against official source text. Be strict and literal. " +
        "'matches' = the retrieved official text explicitly states the same threshold/requirement. " +
        "'changed' = the official text explicitly states a different threshold, date, or requirement (explain the difference in note). " +
        "'unverified' = the retrieved text does not clearly address the rule. Never use your own knowledge to mark a rule as matching. " +
        "official_text: a short quote or close paraphrase from the source (empty if unverified). source_url: the URL it came from (empty if unverified). note: one short sentence.",
      messages: [
        {
          role: "user",
          content: `Encoded rules:\n${JSON.stringify(ENCODED_RULES, null, 1)}\n\nRetrieved official sources:\n${JSON.stringify(
            official.map((s) => ({ url: s.url, text: s.content })),
            null,
            1,
          )}\n\nReturn exactly one item per encoded rule.`,
        },
      ],
    } as Anthropic.Beta.MessageCreateParamsNonStreaming);
    if (res.stop_reason === "refusal") throw new Error("Claude declined the comparison");
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const parsed = JSON.parse(text) as {
      items: { rule_id: string; status: RuleVerification["status"]; official_text: string; source_url: string; note: string }[];
    };
    // Only accept source URLs that Tavily actually returned (no invented citations).
    const allowed = new Set(official.map((s) => s.url));
    const results = ENCODED_RULES.map((r): RuleVerification => {
      const it = parsed.items.find((i) => i.rule_id === r.id);
      if (!it) return { ruleId: r.id, rule: r.rule, status: "unverified", officialText: "", sourceUrl: "", note: "Not addressed in retrieved sources." };
      const urlOk = allowed.has(it.source_url);
      const status = it.status === "matches" && !urlOk ? "unverified" : it.status;
      return {
        ruleId: r.id,
        rule: r.rule,
        status,
        officialText: it.official_text,
        sourceUrl: urlOk ? it.source_url : "",
        note: it.note,
      };
    });
    const counts = results.reduce<Record<string, number>>((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
    emit({
      type: "step",
      id: "verify-compare",
      label: cmpLabel,
      state: "done",
      detail: `${counts.matches ?? 0} match · ${counts.changed ?? 0} changed · ${counts.unverified ?? 0} unverified`,
    });
    return results;
  } catch (e) {
    emit({ type: "step", id: "verify-compare", label: cmpLabel, state: "error", detail: (e as Error).message });
    return unverifiedAll("Current regulation could not be verified.");
  }
}
