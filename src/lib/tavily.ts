import type { WebSource } from "./types";

const BASE = "https://api.tavily.com";

export class TavilyError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

function key(): string {
  const k = process.env.TAVILY_API_KEY;
  if (!k) throw new TavilyError("TAVILY_API_KEY is not set in .env.local", 401);
  return k;
}

async function post<T>(path: string, body: unknown, ms: number): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key()}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new TavilyError(`Tavily ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  return (await res.json()) as T;
}

export interface SearchOptions {
  maxResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  // Tavily docs: "advanced" = highest relevance, reranked chunks (2 credits); "basic" = page summary (1 credit)
  depth?: "basic" | "advanced" | "fast";
  timeRange?: "day" | "week" | "month" | "year";
  topic?: "general" | "news";
}

interface RawResult {
  title: string;
  url: string;
  content: string;
}

export async function tavilySearch(query: string, opts: SearchOptions = {}): Promise<WebSource[]> {
  const data = await post<{ results: RawResult[] }>(
    "/search",
    {
      query: query.slice(0, 400), // docs: keep queries under 400 chars
      max_results: opts.maxResults ?? 5,
      search_depth: opts.depth ?? "basic",
      chunks_per_source: opts.depth === "advanced" ? 3 : undefined,
      include_domains: opts.includeDomains?.length ? opts.includeDomains : undefined,
      exclude_domains: opts.excludeDomains?.length ? opts.excludeDomains : undefined,
      time_range: opts.timeRange,
      topic: opts.topic,
      country: opts.topic === "news" ? undefined : "united states",
    },
    20000,
  );
  return data.results.map((r) => ({ title: r.title, url: r.url, content: r.content.slice(0, 1200) }));
}

/** Extract up to 3 URLs at once; with a query, Tavily reranks page chunks by relevance. */
export async function tavilyExtract(urls: string[], query?: string): Promise<WebSource[]> {
  const data = await post<{ results: { url: string; raw_content: string }[]; failed_results?: { url: string }[] }>(
    "/extract",
    { urls: urls.slice(0, 3), query, format: "markdown" },
    25000,
  );
  return data.results.map((r) => ({ title: r.url, url: r.url, content: (r.raw_content ?? "").slice(0, 4000) }));
}

/**
 * Tavily Research (async task): start, then poll until completed or the deadline passes.
 * Returns null on timeout so the pipeline never blocks on it.
 */
export async function tavilyResearch(
  input: string,
  deadlineMs: number,
): Promise<{ content: string; sources: WebSource[] } | null> {
  const start = Date.now();
  const { request_id } = await post<{ request_id: string }>("/research", { input, model: "mini" }, 20000);

  while (Date.now() - start < deadlineMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const poll = await fetch(`${BASE}/research/${request_id}`, {
      headers: { Authorization: `Bearer ${key()}` },
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (!poll || !poll.ok) continue;
    const data = (await poll.json()) as {
      status: string;
      content?: unknown;
      sources?: { url: string; title?: string }[];
      error?: string;
    };
    if (data.status === "failed") throw new TavilyError(`Tavily research failed: ${data.error ?? "unknown"}`);
    if (data.status === "completed") {
      const content = typeof data.content === "string" ? data.content : JSON.stringify(data.content);
      return {
        content: content.slice(0, 6000),
        sources: (data.sources ?? []).map((s) => ({ title: s.title ?? s.url, url: s.url, content: "" })),
      };
    }
  }
  return null;
}
