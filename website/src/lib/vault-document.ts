import type { SpendCaps, VaultDocument } from "./crypto/vault";

const CAPS: SpendCaps = { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: "fallback" };

export function normalizeDocument(document: VaultDocument): VaultDocument {
  const entries = document.entries ?? [];
  const ids = new Set(entries.map((entry) => entry.id));
  return {
    entries,
    universalKey: document.universalKey ?? "",
    spreadLoad: document.spreadLoad ?? false,
    // A deleted key leaves the chain too, as it does in the Mac app.
    chain: (document.chain ?? []).filter((item) => ids.has(item.keyId)),
    secretAccess: document.secretAccess ?? "ask",
    macUsage: document.macUsage,
    usage: document.usage ?? [],
    auditLog: document.auditLog ?? [],
    caps: { ...CAPS, ...document.caps },
    monitorIntervalMin: document.monitorIntervalMin ?? 0,
    monitorAgent: document.monitorAgent || "Universal key (auto-failover)",
    reports: document.reports ?? [],
  };
}
