import { explainError, investigate, writeReport } from "@/lib/agent";
import { lookupCityRecords } from "@/lib/city";
import { runRuleChecks } from "@/lib/rules";
import { verifyRules } from "@/lib/verify";
import { tavilyResearch, tavilySearch } from "@/lib/tavily";
import type { InvestigationEvent, LeaseInput, WebSource } from "@/lib/types";

export const maxDuration = 300;

function parseInput(body: Record<string, unknown>): LeaseInput {
  const num = (v: unknown) => Math.max(0, Number(v) || 0);
  const address = String(body.address ?? "").trim().slice(0, 200);
  if (!address) throw new Error("Address is required");
  const rent = num(body.rent);
  if (!rent) throw new Error("Monthly rent is required");
  return {
    address,
    rent,
    deposit: num(body.deposit),
    fees: num(body.fees),
    petDeposit: num(body.petDeposit),
    lateFee: num(body.lateFee),
    leaseMonths: Math.min(36, Math.max(1, num(body.leaseMonths) || 12)),
    leaseStart: /^\d{4}-\d{2}-\d{2}$/.test(String(body.leaseStart)) ? String(body.leaseStart) : new Date().toISOString().slice(0, 10),
    floodDisclosure: body.floodDisclosure === "yes" || body.floodDisclosure === "no" ? body.floodDisclosure : "unsure",
  };
}

export async function POST(req: Request) {
  let input: LeaseInput;
  try {
    input = parseInput(await req.json());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: InvestigationEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      const allSources: WebSource[] = [];
      try {
        // 1. Legal checks (deterministic)
        emit({ type: "step", id: "rules", label: "Checking lease terms against Seattle & WA law", state: "running" });
        const checks = runRuleChecks(input);
        emit({ type: "rules", checks });
        const flagged = checks.filter((c) => c.status === "violation" || c.status === "warning").length;
        emit({ type: "step", id: "rules", label: "Checking lease terms against Seattle & WA law", state: "done", detail: flagged ? `${flagged} issue(s) flagged` : "No issues flagged" });

        // 1b. Legal freshness check: Tavily pulls current official rule text, Claude compares it
        // to the encoded rules. Runs in parallel with everything below.
        const verifyP = verifyRules(emit).then((items) => {
          emit({ type: "verification", items });
          return items;
        });

        // 2. City records
        emit({ type: "step", id: "records", label: "Searching City of Seattle records (rental registration, code complaints)", state: "running" });
        const records = await lookupCityRecords(input.address);
        // Complaint free text can contain personal details: Claude summarizes it server-side,
        // but the browser only gets type / status / date / record link.
        emit({
          type: "records",
          records: { ...records, complaints: records.complaints.map((c) => ({ ...c, description: "" })) },
        });
        emit({
          type: "step",
          id: "records",
          label: "Searching City of Seattle records (rental registration, code complaints)",
          state: "done",
          detail: `${records.registrations.length ? "Registration found" : "No registration found"} · ${records.complaints.length} complaint record(s) at address`,
        });

        // 3a. Tavily Research (async, runs alongside everything below, hard deadline)
        const place = records.geocoded?.matchedAddress ?? input.address;
        const researchLabel = "Tavily Research: neighborhood risk brief (construction, flooding, safety)";
        emit({ type: "step", id: "research", label: researchLabel, state: "running" });
        const researchP = tavilyResearch(
          `Neighborhood risk brief for someone about to rent an apartment at ${place}, Seattle, WA. Cover, for the immediate area and only with 2025-2026 information: major nearby construction projects, flood/landslide/liquefaction exposure, noise or air-quality concerns, road or transit disruptions, and notable public-safety trends. Be specific to this location, cite sources, under 250 words.`,
          70000,
        )
          .then((r) => {
            if (r) {
              allSources.push(...r.sources);
              emit({ type: "sources", sources: r.sources });
              emit({ type: "brief", content: r.content, sources: r.sources });
              emit({ type: "step", id: "research", label: researchLabel, state: "done", detail: `${r.sources.length} source(s)` });
            } else {
              emit({ type: "step", id: "research", label: researchLabel, state: "error", detail: "Timed out; continuing without it" });
            }
            return r;
          })
          .catch((e) => {
            emit({ type: "step", id: "research", label: researchLabel, state: "error", detail: explainError(e) });
            return null;
          });

        // 3b. Baseline Tavily searches (parallel)
        const street = (records.geocoded?.matchedAddress ?? input.address).split(",")[0];
        const zip = records.geocoded?.matchedAddress.split(",").pop()?.trim() ?? "";
        const name = records.registrations[0]?.propertyName;
        const queries: { id: string; label: string; q: string; domains?: string[] }[] = [
          {
            id: "web-building",
            label: `Tavily Search: tenant reviews & news for ${name ? `“${name}”` : street}`,
            q: `${name ? `"${name}" ` : ""}${street} Seattle apartment tenant reviews complaints`,
          },
          {
            id: "web-area",
            label: `Tavily Search: construction, flooding & hazards near ${street}`,
            q: `${street} Seattle ${zip} construction OR flooding OR hazard OR road closure 2026`,
          },
        ];
        await Promise.all(
          queries.map(async ({ id, label, q, domains }) => {
            emit({ type: "step", id, label, state: "running" });
            try {
              const found = await tavilySearch(q, { maxResults: 5, includeDomains: domains });
              allSources.push(...found);
              emit({ type: "sources", sources: found });
              emit({ type: "step", id, label, state: "done", detail: `${found.length} result(s)` });
            } catch (e) {
              emit({ type: "step", id, label, state: "error", detail: explainError(e) });
            }
          }),
        );

        // 4. Claude investigator loop
        emit({ type: "step", id: "claude", label: "Claude is cross-checking evidence and deciding what to research next", state: "running" });
        const notes = await investigate(input, checks, records, allSources, (e) => {
          if (e.type === "sources") allSources.push(...e.sources);
          emit(e);
        });
        emit({ type: "step", id: "claude", label: "Claude is cross-checking evidence and deciding what to research next", state: "done" });

        // 5. Report
        emit({ type: "step", id: "report", label: "Claude is writing your evidence-backed report", state: "running" });
        // Don't block the report on Tavily Research; the brief streams into its own card.
        const verification = await verifyP;
        const notVerified = verification.filter((v) => v.status !== "matches");
        const verifyNotes = notVerified.length
          ? `\n\nRegulatory verification against live official sources: these encoded rules were NOT confirmed (${notVerified
              .map((v) => `${v.rule}: ${v.status}${v.note ? ` - ${v.note}` : ""}`)
              .join("; ")}). Findings that depend on them must be labeled needs_verification, not verified.`
          : "\n\nRegulatory verification: all encoded rules matched current official sources.";
        const report = await writeReport(input, checks, records, allSources, notes + verifyNotes);
        emit({ type: "report", report });
        emit({ type: "step", id: "report", label: "Claude is writing your evidence-backed report", state: "done" });
        await researchP; // let the brief finish (bounded by its own deadline) before closing the stream
        emit({ type: "done" });
      } catch (e) {
        emit({ type: "error", message: explainError(e) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
