"use client";

import { useRef, useState } from "react";
import type { CityRecords, InvestigationEvent, RuleCheck, RuleVerification, WebSource } from "@/lib/types";

interface Finding {
  title: string;
  detail: string;
  status: "verified" | "needs_verification" | "not_found";
  severity: "high" | "medium" | "low" | "info";
  sources: { title: string; url: string }[];
}
interface Report {
  verdict: { level: "red" | "yellow" | "green"; headline: string; summary: string };
  sections: { key: string; title: string; findings: Finding[] }[];
  landlord_questions: string[];
  contacts: { name: string; why: string; url: string }[];
}
interface Step {
  id: string;
  label: string;
  state: "running" | "done" | "error";
  detail?: string;
}

const PRESETS = {
  a: {
    label: "Demo: Capitol Hill",
    address: "1531 Belmont Ave, Seattle, WA",
    rent: 1950,
    deposit: 2500,
    fees: 200,
    petDeposit: 600,
    lateFee: 50,
    leaseMonths: 12,
    leaseStart: "2027-01-01",
    floodDisclosure: "unsure" as "yes" | "no" | "unsure",
  },
  b: {
    label: "Demo: Fair lease",
    address: "1531 Belmont Ave, Seattle, WA",
    rent: 2100,
    deposit: 1800,
    fees: 150,
    petDeposit: 0,
    lateFee: 10,
    leaseMonths: 12,
    leaseStart: "2027-01-01",
    floodDisclosure: "yes" as "yes" | "no" | "unsure",
  },
};

type Form = Omit<(typeof PRESETS)["a"], "label">;
const EMPTY: Form = {
  address: "",
  rent: 0,
  deposit: 0,
  fees: 0,
  petDeposit: 0,
  lateFee: 0,
  leaseMonths: 12,
  leaseStart: "2027-01-01",
  floodDisclosure: "unsure",
};

const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const statusStyle: Record<RuleCheck["status"], string> = {
  violation: "border-red-200 bg-red-50 text-red-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  ok: "border-emerald-200 bg-emerald-50 text-emerald-900",
  info: "border-sky-200 bg-sky-50 text-sky-900",
};
const statusIcon: Record<RuleCheck["status"], string> = { violation: "✕", warning: "!", ok: "✓", info: "i" };

const findingBadge: Record<Finding["status"], { text: string; cls: string }> = {
  verified: { text: "Verified", cls: "bg-emerald-100 text-emerald-800" },
  needs_verification: { text: "Needs verification", cls: "bg-amber-100 text-amber-800" },
  not_found: { text: "Not found", cls: "bg-slate-200 text-slate-700" },
};
const sevDot: Record<Finding["severity"], string> = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
  info: "bg-slate-400",
};
const sectionIcon: Record<string, string> = {
  rights: "⚖️",
  property: "🏢",
  risks: "⚠️",
  costs: "💵",
  next_steps: "✅",
};

// Which live-verified rules each legal check depends on.
const CHECK_RULES: Record<string, string[]> = {
  "deposit-cap": ["deposit-cap"],
  "fee-cap": ["fee-cap"],
  "pet-cap": ["pet-cap"],
  "late-fee": ["late-fee"],
  "rent-increase": ["rent-notice", "rent-cap"],
  "flood-2027": ["flood-2027"],
};
const verifyChip: Record<RuleVerification["status"], { text: string; cls: string }> = {
  matches: { text: "✓ Matches source", cls: "bg-emerald-100 text-emerald-800" },
  changed: { text: "⚠ Change detected", cls: "bg-red-100 text-red-800" },
  unverified: { text: "? Could not verify", cls: "bg-amber-100 text-amber-800" },
};

function host(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default function Home() {
  const [form, setForm] = useState<Form>(EMPTY);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [checks, setChecks] = useState<RuleCheck[] | null>(null);
  const [records, setRecords] = useState<CityRecords | null>(null);
  const [sources, setSources] = useState<WebSource[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [brief, setBrief] = useState<{ content: string; sources: WebSource[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<Form | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [verification, setVerification] = useState<RuleVerification[] | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: typeof f[k] === "number" ? Number(e.target.value) : e.target.value }));

  function handleEvent(ev: InvestigationEvent) {
    switch (ev.type) {
      case "step":
        setSteps((prev) => {
          const i = prev.findIndex((s) => s.id === ev.id);
          const step = { id: ev.id, label: ev.label, state: ev.state, detail: ev.detail };
          if (i === -1) return [...prev, step];
          const next = [...prev];
          next[i] = step;
          return next;
        });
        break;
      case "rules":
        setChecks(ev.checks);
        break;
      case "records":
        setRecords(ev.records);
        break;
      case "sources":
        setSources((prev) => {
          const seen = new Set(prev.map((s) => s.url));
          return [...prev, ...ev.sources.filter((s) => !seen.has(s.url))];
        });
        break;
      case "report":
        setReport(ev.report as Report);
        break;
      case "brief":
        setBrief({ content: ev.content, sources: ev.sources });
        break;
      case "verification":
        setVerification(ev.items);
        break;
      case "error":
        setError(ev.message);
        break;
    }
  }

  // Backup for unreliable venue Wi-Fi: open the page with ?replay to play back a
  // recorded real run of the Capitol Hill demo (clearly labeled in the UI).
  async function replay() {
    const { label: _l, ...demo } = PRESETS.a;
    setForm(demo);
    setSubmitted(demo);
    setReplaying(true);
    const text = await (await fetch("/demo/capitol-hill.ndjson")).text();
    const rows = text
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as { t: number; e: InvestigationEvent });
    const start = performance.now();
    for (const { t, e } of rows) {
      const wait = t - (performance.now() - start);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      handleEvent(e);
    }
  }

  async function run(e?: React.FormEvent) {
    e?.preventDefault();
    const isReplay = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("replay");
    if (!isReplay && (!form.address || !form.rent)) {
      setError("Enter an address and monthly rent.");
      return;
    }
    setRunning(true);
    setSteps([]);
    setChecks(null);
    setRecords(null);
    setSources([]);
    setReport(null);
    setBrief(null);
    setVerification(null);
    setError(null);
    setReplaying(false);
    setSubmitted(form);
    setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth" }), 50);

    try {
      if (isReplay) {
        await replay();
        return;
      }
      const res = await fetch("/api/investigate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim()) handleEvent(JSON.parse(line) as InvestigationEvent);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const overcharge = submitted
    ? Math.max(0, submitted.deposit + submitted.fees - submitted.rent) +
      Math.max(0, submitted.petDeposit - submitted.rent * 0.25)
    : 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-lg font-bold text-white">
              ✍︎
            </div>
            <div>
              <div className="text-lg font-semibold tracking-tight">Before You Sign</div>
              <div className="text-xs text-slate-500">Seattle Rental Intelligence</div>
            </div>
          </div>
          <div className="hidden text-xs text-slate-500 sm:block">Powered by Claude + Tavily · City of Seattle open data</div>
        </div>
      </header>

      {/* Hero + form */}
      <section className="bg-gradient-to-b from-white to-slate-50">
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-12 lg:grid-cols-2">
          <div className="flex flex-col justify-center">
            <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
              Know your home.
              <br />
              Know your rights.
              <br />
              <span className="text-emerald-700">Know your risks.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg text-slate-600">
              Listing sites tell you why to rent an apartment. We investigate it. Enter the address and the lease
              terms you were offered — an AI investigator checks them against Seattle law, City records, and the live
              web, then shows its evidence.
            </p>
            <ul className="mt-6 space-y-2 text-sm text-slate-600">
              <li>⚖️ Seattle deposit, fee & late-fee limits checked instantly</li>
              <li>🏢 City rental registration & code-complaint history</li>
              <li>🔎 Live web research on the building and neighborhood</li>
              <li>📋 Questions to ask your landlord before signing</li>
            </ul>
          </div>

          <form onSubmit={run} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex flex-wrap gap-2">
              {Object.entries(PRESETS).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    const { label: _l, ...rest } = p;
                    setForm(rest);
                  }}
                  className="rounded-full border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label className="block text-sm font-medium text-slate-700">Apartment address</label>
            <input
              value={form.address}
              onChange={set("address")}
              placeholder="e.g. 1531 Belmont Ave, Seattle, WA"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
            />
            <div className="mt-4 grid grid-cols-2 gap-4">
              {(
                [
                  ["rent", "Monthly rent ($)"],
                  ["deposit", "Security deposit ($)"],
                  ["fees", "Non-refundable fees ($)"],
                  ["petDeposit", "Pet deposit ($)"],
                  ["lateFee", "Late fee ($/month)"],
                  ["leaseMonths", "Lease length (months)"],
                ] as [keyof Form & ("rent" | "deposit" | "fees" | "petDeposit" | "lateFee" | "leaseMonths"), string][]
              ).map(([k, label]) => (
                <div key={k}>
                  <label className="block text-sm font-medium text-slate-700">{label}</label>
                  <input
                    type="number"
                    min={0}
                    value={form[k] === 0 && k !== "leaseMonths" ? "" : form[k]}
                    onChange={set(k)}
                    placeholder="0"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700">Lease start date</label>
                <input
                  type="date"
                  value={form.leaseStart}
                  onChange={set("leaseStart")}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700">Lease has a flood disclosure?</label>
                <select
                  value={form.floodDisclosure}
                  onChange={set("floodDisclosure")}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                >
                  <option value="unsure">Not sure</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={running}
              className="mt-6 w-full rounded-lg bg-slate-900 py-3 text-base font-semibold text-white transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-70"
            >
              {running ? "Investigating…" : "Investigate before I sign →"}
            </button>
            <p className="mt-3 text-center text-xs text-slate-500">Not legal advice. Nothing you enter is stored.</p>
          </form>
        </div>
      </section>

      {/* Results */}
      <div ref={resultsRef} className="mx-auto max-w-6xl px-6 pb-20">
        {replaying && (
          <div className="mb-6 rounded-xl border border-violet-200 bg-violet-50 p-3 text-center text-sm text-violet-800">
            Replay of a recorded live run (Dec 12, 2026). Real Claude + Tavily output, played back for reliability.
          </div>
        )}
        {error && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <strong>Something went wrong:</strong> {error}
          </div>
        )}

        {steps.length > 0 && (
          <div className="grid gap-6 lg:grid-cols-3">
            {/* Agent feed */}
            <aside className="lg:col-span-1">
              <div className="sticky top-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Investigation log</h2>
                <ol className="mt-4 space-y-3">
                  {steps.map((s) => (
                    <li key={s.id} className="flex gap-3 text-sm">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                        {s.state === "running" && (
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
                        )}
                        {s.state === "done" && <span className="text-emerald-600">✓</span>}
                        {s.state === "error" && <span className="text-red-600">✕</span>}
                      </span>
                      <div className="min-w-0">
                        <div className="break-words text-slate-800">{s.label}</div>
                        {s.detail && <div className="text-xs text-slate-500">{s.detail}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
                {sources.length > 0 && (
                  <div className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-500">
                    {sources.length} web sources reviewed via Tavily
                  </div>
                )}
              </div>
            </aside>

            <main className="space-y-6 lg:col-span-2">
              {/* Verdict */}
              {report ? (
                <div
                  className={`rounded-2xl border p-6 shadow-sm ${
                    report.verdict.level === "red"
                      ? "border-red-200 bg-red-50"
                      : report.verdict.level === "yellow"
                        ? "border-amber-200 bg-amber-50"
                        : "border-emerald-200 bg-emerald-50"
                  }`}
                >
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    {report.verdict.level === "red"
                      ? "🔴 Stop and resolve before signing"
                      : report.verdict.level === "yellow"
                        ? "🟡 Verify before signing"
                        : "🟢 No major red flags found"}
                  </div>
                  <h2 className="mt-2 text-2xl font-bold tracking-tight">{report.verdict.headline}</h2>
                  <p className="mt-2 text-slate-700">{report.verdict.summary}</p>
                </div>
              ) : (
                running && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 text-slate-500 shadow-sm">
                    <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
                    <div className="mt-3 h-6 w-2/3 animate-pulse rounded bg-slate-200" />
                    <div className="mt-3 text-sm">Claude is investigating — legal checks and city records appear first.</div>
                  </div>
                )
              )}

              {/* Cost snapshot */}
              {submitted && checks && (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {[
                    ["Monthly rent", usd(submitted.rent)],
                    ["Lease total", usd(submitted.rent * submitted.leaseMonths)],
                    ["Due at move-in", usd(submitted.rent + submitted.deposit + submitted.fees + submitted.petDeposit)],
                    ["Over legal limit", overcharge ? usd(overcharge) : "$0"],
                  ].map(([k, v], i) => (
                    <div
                      key={k}
                      className={`rounded-xl border bg-white p-4 shadow-sm ${i === 3 && overcharge ? "border-red-300" : "border-slate-200"}`}
                    >
                      <div className="text-xs text-slate-500">{k}</div>
                      <div className={`mt-1 text-xl font-bold ${i === 3 && overcharge ? "text-red-700" : ""}`}>{v}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Regulatory verification (legal freshness check) */}
              {checks && !replaying && (
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-semibold">Regulatory verification</h3>
                    <span className="text-xs text-slate-500">Tavily retrieves today&apos;s official text · Claude compares it to our rules</span>
                  </div>
                  {!verification ? (
                    <div className="mt-3 flex items-center gap-2 text-sm text-slate-500">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-900" />
                      Checking our encoded rules against seattle.gov, WA Commerce and the RCW…
                    </div>
                  ) : (
                    <table className="mt-3 w-full text-left text-sm">
                      <thead className="text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Rule</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2">Official source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {verification.map((v) => (
                          <tr key={v.ruleId} className="border-t border-slate-100 align-top">
                            <td className="py-2 pr-3 font-medium">{v.rule}</td>
                            <td className="py-2 pr-3">
                              <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${verifyChip[v.status].cls}`}>
                                {verifyChip[v.status].text}
                              </span>
                            </td>
                            <td className="py-2 text-xs text-slate-600">
                              {v.status === "unverified" ? (
                                <span>Current regulation could not be verified. {v.note}</span>
                              ) : (
                                <>
                                  {v.officialText && <span>“{v.officialText}” </span>}
                                  {v.status === "changed" && v.note && <span className="font-semibold text-red-700">{v.note} </span>}
                                  {v.sourceUrl && (
                                    <a href={v.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                                      {host(v.sourceUrl)}
                                    </a>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}

              {/* Legal checks */}
              {checks && (
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h3 className="text-lg font-semibold">Lease terms vs. Seattle law</h3>
                  <p className="text-xs text-slate-500">Computed deterministically from the rules published on seattle.gov</p>
                  <div className="mt-4 space-y-3">
                    {checks.map((c) => (
                      <div key={c.id} className={`flex gap-3 rounded-xl border p-4 ${statusStyle[c.status]}`}>
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/70 text-sm font-bold">
                          {statusIcon[c.status]}
                        </span>
                        <div>
                          <div className="font-semibold">{c.title}</div>
                          <div className="mt-1 text-sm opacity-90">{c.detail}</div>
                          <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs underline">
                            Source: {c.sourceTitle}
                          </a>
                          {verification && CHECK_RULES[c.id] && (() => {
                            const vs = verification.filter((v) => CHECK_RULES[c.id].includes(v.ruleId));
                            const ok = vs.length > 0 && vs.every((v) => v.status === "matches");
                            const changed = vs.some((v) => v.status === "changed");
                            return (
                              <span
                                className={`ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  ok ? "bg-white/80 text-emerald-700" : changed ? "bg-white/80 text-red-700" : "bg-white/80 text-amber-700"
                                }`}
                              >
                                {ok
                                  ? "✓ Rule verified against today's official source"
                                  : changed
                                    ? "⚠ Rule may have changed: needs verification"
                                    : "? Rule not confirmed today: needs verification"}
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* City records */}
              {records && (
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h3 className="text-lg font-semibold">City of Seattle records</h3>
                  <p className="text-xs text-slate-500">
                    {records.geocoded ? `Matched: ${records.geocoded.matchedAddress}` : "Matched by street text"} · Live from
                    data.seattle.gov
                  </p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 p-4">
                      <div className="text-xs font-semibold uppercase text-slate-500">Rental registration (RRIO)</div>
                      {records.registrations[0] ? (
                        <>
                          <div className="mt-2 font-semibold">{records.registrations[0].propertyName || records.registrations[0].address}</div>
                          <div className="text-sm text-slate-600">
                            {records.registrations[0].status} · {records.registrations[0].units} units · expires{" "}
                            {records.registrations[0].expiresDate}
                          </div>
                          {records.registrations[0].url && (
                            <a className="text-xs underline" href={records.registrations[0].url} target="_blank" rel="noreferrer">
                              View city record
                            </a>
                          )}
                        </>
                      ) : (
                        <div className="mt-2 text-sm text-amber-800">
                          No registration found for this address. Ask the landlord for their RRIO registration number.
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl border border-slate-200 p-4">
                      <div className="text-xs font-semibold uppercase text-slate-500">Code complaints (SDCI)</div>
                      <div className="mt-2 text-3xl font-bold">{records.complaints.length}</div>
                      <div className="text-sm text-slate-600">
                        records at this address
                        {records.complaints.filter((c) => /investigat|open|active/i.test(c.status)).length > 0 &&
                          ` · ${records.complaints.filter((c) => /investigat|open|active/i.test(c.status)).length} still open`}
                        {records.nearbyComplaintCount !== null && ` · ${records.nearbyComplaintCount} within 150 m (2 yrs)`}
                      </div>
                    </div>
                  </div>
                  {records.complaints.length > 0 && (
                    <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Opened</th>
                            <th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Record</th>
                          </tr>
                        </thead>
                        <tbody>
                          {records.complaints.slice(0, 6).map((c) => (
                            <tr key={c.recordNum} className="border-t border-slate-100">
                              <td className="px-3 py-2">{c.openDate}</td>
                              <td className="px-3 py-2">{c.type}</td>
                              <td className="px-3 py-2">{c.status}</td>
                              <td className="px-3 py-2">
                                {c.url ? (
                                  <a className="underline" href={c.url} target="_blank" rel="noreferrer">
                                    {c.recordNum}
                                  </a>
                                ) : (
                                  c.recordNum
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {records.errors.length > 0 && (
                    <div className="mt-3 text-xs text-amber-700">{records.errors.join(" ")}</div>
                  )}
                </section>
              )}

              {/* Claude report sections */}
              {report?.sections.map((sec) => (
                <section key={sec.key} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <h3 className="text-lg font-semibold">
                    {sectionIcon[sec.key] ?? "•"} {sec.title}
                  </h3>
                  <div className="mt-4 space-y-4">
                    {sec.findings.map((f, i) => (
                      <div key={i} className="border-l-2 border-slate-200 pl-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`h-2 w-2 rounded-full ${sevDot[f.severity]}`} />
                          <span className="font-semibold">{f.title}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${findingBadge[f.status].cls}`}>
                            {findingBadge[f.status].text}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-slate-700">{f.detail}</p>
                        {f.sources.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-2">
                            {f.sources.map((s, j) => (
                              <a
                                key={j}
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                title={s.title}
                                className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200"
                              >
                                ↗ {host(s.url)}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}

              {/* Tavily Research brief */}
              {brief && (
                <section className="rounded-2xl border border-violet-200 bg-white p-6 shadow-sm">
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-semibold">🧭 Neighborhood risk brief</h3>
                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800">Tavily Research</span>
                  </div>
                  <div className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700">
                    {brief.content
                      .split("\n")
                      .map((l) => l.trim())
                      .filter(Boolean)
                      .slice(0, 30)
                      .map((line, i) => {
                        const heading = /^#{1,6}\s/.test(line);
                        const text = line
                          .replace(/^#{1,6}\s*/, "")
                          .replace(/\*\*/g, "")
                          .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1")
                          .replace(/^[-*]\s+/, "• ");
                        return heading ? (
                          <div key={i} className="pt-1 font-semibold text-slate-900">
                            {text}
                          </div>
                        ) : (
                          <p key={i}>{text}</p>
                        );
                      })}
                  </div>
                  {brief.sources.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {brief.sources.slice(0, 10).map((s, j) => (
                        <a
                          key={j}
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                          title={s.title}
                          className="rounded bg-violet-50 px-2 py-0.5 text-xs text-violet-700 hover:bg-violet-100"
                        >
                          ↗ {host(s.url)}
                        </a>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {report && (
                <div className="grid gap-6 sm:grid-cols-2">
                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h3 className="text-lg font-semibold">Ask your landlord</h3>
                    <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700">
                      {report.landlord_questions.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ol>
                  </section>
                  <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                    <h3 className="text-lg font-semibold">Who to contact</h3>
                    <ul className="mt-3 space-y-3 text-sm">
                      {report.contacts.map((c, i) => (
                        <li key={i}>
                          <a href={c.url} target="_blank" rel="noreferrer" className="font-semibold underline">
                            {c.name}
                          </a>
                          <div className="text-slate-600">{c.why}</div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>
              )}

              {report && sources.length > 0 && (
                <details className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <summary className="cursor-pointer text-sm font-semibold">All web sources reviewed ({sources.length})</summary>
                  <ul className="mt-3 space-y-2 text-sm">
                    {sources.map((s) => (
                      <li key={s.url}>
                        <a href={s.url} target="_blank" rel="noreferrer" className="underline">
                          {s.title || s.url}
                        </a>{" "}
                        <span className="text-xs text-slate-500">{host(s.url)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {report && (
                <p className="text-center text-xs text-slate-500">
                  Before You Sign provides information, not legal advice. City complaint records are allegations under review,
                  not proven violations. Verify with Renting in Seattle (seattle.gov/rentinginseattle).
                </p>
              )}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}
