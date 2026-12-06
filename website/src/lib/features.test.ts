import assert from "node:assert/strict";
import { test } from "vitest";
import { auditEntries, buildRequest, CANNOT_VERIFY, checkKey, classify } from "./audit/check";
import { agentSnippet, maskKey } from "./agents";
import { findProvider } from "./catalog";
import { demoDocument } from "./demo-vault";
import { healthCounts } from "./diagnostics";
import { localMonitorReport } from "./monitor-report";
import { capState, usageSummary } from "./usage";

const FAKE = "sk-test-FAKE-NOT-A-REAL-KEY";

test("classify distinguishes rejected credentials from denied check permissions", () => {
  assert.equal(classify(200), "valid");
  assert.equal(classify(401), "invalid");
  assert.equal(classify(403), "unverifiable");
  assert.equal(classify(403, { url: "" }, "API key has invalid permissions"), "unverifiable");
  assert.equal(classify(403, { url: "" }, "Invalid API key"), "invalid");
  assert.equal(classify(400, { url: "", validStatuses: [400] }, "API_KEY_INVALID"), "invalid");
  assert.equal(classify(402), "no_credits");
  assert.equal(classify(429), "rate_limited");
  assert.equal(classify(400, { url: "" }, "API key not valid"), "invalid");
  assert.equal(classify(500), "error");
});

test("a browser check never returns the key, and a CORS failure is unverifiable", async () => {
  const provider = findProvider("Groq");
  assert.ok(provider?.check?.url);
  const request = buildRequest(provider!.check!, FAKE);
  assert.equal((request.init.headers as Record<string, string>).Authorization, `Bearer ${FAKE}`);

  const good = await checkKey(
    { provider: "Groq", secret: FAKE },
    { fetchImpl: async () => new Response("{}", { status: 200 }) },
  );
  assert.equal(good.state, "valid");
  assert.equal(JSON.stringify(good).includes(FAKE), false);

  const blocked = await checkKey(
    { provider: "Groq", secret: FAKE },
    {
      fetchImpl: async () => {
        throw new TypeError("Failed to fetch");
      },
    },
  );
  assert.equal(blocked.state, "unverifiable");
  assert.equal(blocked.message, CANNOT_VERIFY);
  assert.equal(JSON.stringify(blocked).includes(FAKE), false);

  const unknown = await checkKey({ provider: "Not a real provider", secret: FAKE }, { fetchImpl: fetch });
  assert.equal(unknown.state, "unchecked");
});

test("running an audit stores status on the entry and not the secret", async () => {
  const start = demoDocument();
  start.entries = start.entries.map((entry) => ({ ...entry, status: undefined, secret: FAKE }));
  const next = await auditEntries(start, "all", {
    fetchImpl: async (input) => {
      const href = String(input);
      return new Response("no", { status: href.includes("anthropic.com") ? 401 : 200 });
    },
  });
  assert.equal(next.entries[1]?.status?.state, "invalid");
  assert.equal(next.auditLog?.[0]?.event, "check");
  assert.equal(JSON.stringify(next.auditLog).includes(FAKE), false);
  assert.equal(JSON.stringify(next.entries.map((entry) => entry.status)).includes(FAKE), false);
});

test("blocked and timed-out checks remain unverifiable in diagnostics and history", async () => {
  const start = demoDocument();
  start.entries = start.entries.slice(0, 2).map(entry => ({ ...entry, secret: FAKE }));
  const next = await auditEntries(start, "all", {
    fetchImpl: async input => {
      if (String(input).includes("anthropic.com")) throw new DOMException("Timed out", "AbortError");
      throw new TypeError("Failed to fetch");
    },
  });
  assert.equal(healthCounts(next.entries).unverifiable, 2);
  assert.equal(healthCounts(next.entries).invalid, 0);
  assert.ok(next.auditLog?.slice(0, 2).every(event => event.state === "unverifiable"));
});

test("usage totals and caps follow the period", () => {
  const summary = usageSummary(demoDocument().usage ?? [], "all", Date.parse("2026-12-01T18:00:00.000Z"));
  assert.equal(summary.total.requests, 2);
  assert.equal(summary.total.tokensIn, 2000);
  assert.equal(summary.byProvider.Groq?.errors, 1);
  assert.equal(capState(1.7, 2, 80), "warn");
  assert.equal(capState(2, 2, 80), "over");
  assert.equal(capState(0, 0, 80), "none");
});

test("agent snippets mask the universal key until copy", () => {
  const key = "ik-demo-NOT-A-REAL-KEY-0000";
  const shown = agentSnippet("claude-code", { baseUrl: "http://127.0.0.1:8790", key: maskKey(key) });
  assert.equal(shown.text.includes(key), false);
  assert.match(shown.text, /ANTHROPIC_BASE_URL=http:\/\/127.0.0.1:8790\/anthropic/);
  const copied = agentSnippet("generic", { baseUrl: "http://127.0.0.1:8790", key });
  assert.equal(copied.text.includes(key), true);
});

test("the monitor report names keys and omits secrets", () => {
  const document = demoDocument();
  const report = localMonitorReport(document, "Universal key (auto-failover)", new Date("2026-12-01T15:00:00.000Z"));
  assert.match(report, /Demo chat/);
  assert.match(report, /invalid|rate-limited|Rate-limited/i);
  assert.equal(report.includes(document.entries[0]!.secret), false);
  assert.equal(report.includes("ik-demo"), false);
  const counts = healthCounts(document.entries);
  assert.equal(counts.valid, 1);
  assert.equal(counts.invalid, 1);
  assert.equal(counts.rate_limited, 1);
});

test("Mac ledger imports preserve each breakdown and replace snapshots without double counting", async () => {
  const { readMacUsage, macUsageSummary } = await import("./usage");
  const bucket = { requests: 2, tokensIn: 5, tokensOut: 7, cost: 0.1, errors: 1 };
  const day = { total: bucket, byKey: { k: bucket }, byAgent: { a: bucket }, byProvider: { p: bucket } };
  const days = readMacUsage(JSON.stringify({ days: { "2026-12-01": day, "2026-11-30": day } }));
  const now = new Date(2026, 11, 1);
  assert.deepEqual(macUsageSummary(days, "month", now).byKey.k, bucket);
  assert.equal(macUsageSummary(days, "all", now).byAgent.a.requests, 4);
  assert.equal(macUsageSummary(days, "today", now).byProvider.p.cost, 0.1);
  assert.throws(() => readMacUsage('{"keys":[]}'));
});
