import { CANNOT_VERIFY } from "./audit/check";
import type { AuditEvent, KeyStatus, VaultDocument, VaultEntry } from "./crypto/vault";

const NOW = "2026-12-02T14:00:00.000Z";

function entry(
  id: string,
  provider: string,
  label: string,
  status: KeyStatus,
): VaultEntry {
  return {
    id,
    provider,
    label,
    secret: "sk-test-FAKE-NOT-A-REAL-KEY",
    notes: "Fake key for the local demo.",
    createdAt: NOW,
    updatedAt: NOW,
    status,
  };
}

export function demoDocument(): VaultDocument {
  return {
    entries: [
      entry("demo-1", "OpenAI", "Demo chat", {
        state: "valid",
        checkedAt: NOW,
        httpStatus: 200,
        message: "Key works",
      }),
      entry("demo-2", "Anthropic (Claude)", "Demo claude", {
        state: "invalid",
        checkedAt: NOW,
        httpStatus: 401,
        message: "Rejected by the provider (revoked, expired, or wrong key)",
      }),
      entry("demo-3", "Groq", "Demo fast", {
        state: "rate_limited",
        checkedAt: NOW,
        httpStatus: 429,
        message: "Provider rate limit reached",
      }),
    ],
    universalKey: "ik-demo-NOT-A-REAL-KEY-0000",
    spreadLoad: false,
    chain: [
      { keyId: "demo-1", model: "gpt-4.1-mini" },
      { keyId: "demo-3", model: "llama-3.3-70b-versatile" },
    ],
    secretAccess: "ask",
    usage: [
      {
        id: "use-1",
        at: NOW,
        keyId: "demo-1",
        keyName: "Demo chat",
        provider: "OpenAI",
        model: "gpt-4.1-mini",
        agent: "cursor",
        tokensIn: 1200,
        tokensOut: 400,
        cost: 0.0011,
        ok: true,
      },
      {
        id: "use-2",
        at: NOW,
        keyId: "demo-3",
        keyName: "Demo fast",
        provider: "Groq",
        model: "llama-3.3-70b-versatile",
        agent: "claude-code",
        tokensIn: 800,
        tokensOut: 200,
        cost: 0,
        ok: false,
      },
    ],
    auditLog: [
      {
        id: "aud-1",
        state: "invalid",
        at: NOW,
        event: "check",
        provider: "Anthropic (Claude)",
        keyName: "Demo claude",
        ok: false,
        reason: "Rejected by the provider (revoked, expired, or wrong key)",
      },
    ],
    caps: { dailyUsd: 2, monthlyUsd: 20, warnAtPct: 80, action: "fallback" },
    monitorIntervalMin: 0,
    monitorAgent: "Universal key (auto-failover)",
    reports: [
      {
        id: "rep-1",
        finishedAt: NOW,
        agent: "Universal key (auto-failover)",
        ok: true,
        output:
          "Demo report. One key is rejected and one is rate-limited. No secret is in this report. The Mac app is what can send this snapshot to a local agent.",
      },
    ],
  };
}

export function mintUniversalKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `ik-${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`;
}

/** Demo audits never call a provider. The canned statuses are labels, not live checks. */
export function applyDemoAudit(document: VaultDocument, ids: string[] | "all"): VaultDocument {
  const canned: Record<string, KeyStatus> = {};
  for (const entry of demoDocument().entries) {
    if (entry.status) canned[entry.id] = entry.status;
  }
  const events: AuditEvent[] = [];
  const entries = document.entries.map((entry) => {
    if (ids !== "all" && !ids.includes(entry.id)) return entry;
    const result: KeyStatus = canned[entry.id] ?? {
      state: "unverifiable",
      checkedAt: new Date().toISOString(),
      httpStatus: null,
      message: CANNOT_VERIFY,
    };
    events.push({
      id: crypto.randomUUID(),
      at: result.checkedAt ?? new Date().toISOString(),
      event: "check",
      provider: entry.provider,
      keyName: entry.label,
      state: result.state,
      ok: result.state === "valid",
      reason: result.message,
    });
    return { ...entry, status: result };
  });
  return { ...document, entries, auditLog: [...events, ...(document.auditLog ?? [])].slice(0, 200) };
}

export function freshDocument(universalKey: string): VaultDocument {
  return {
    entries: [],
    universalKey,
    spreadLoad: false,
    chain: [],
    secretAccess: "ask",
    usage: [],
    auditLog: [],
    caps: { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: "fallback" },
    monitorIntervalMin: 0,
    monitorAgent: "Universal key (auto-failover)",
    reports: [],
  };
}
