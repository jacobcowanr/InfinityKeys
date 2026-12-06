import type { VaultDocument, VaultEntry } from "./crypto/vault";

export function healthCounts(entries: VaultEntry[]) {
  const counts = {
    total: entries.length,
    valid: 0,
    invalid: 0,
    rate_limited: 0,
    no_credits: 0,
    error: 0,
    unverifiable: 0,
    unchecked: 0,
  };
  for (const entry of entries) {
    const state = entry.status?.state ?? "unchecked";
    counts[state] += 1;
  }
  return counts;
}

export function healthIssues(document: VaultDocument): string[] {
  const issues: string[] = [];
  const chain = document.chain ?? [];
  if (!chain.length) issues.push("The fallback chain is empty. The universal key cannot serve requests.");
  const missing = chain.filter((item) => !document.entries.some((entry) => entry.id === item.keyId));
  if (missing.length) {
    issues.push(
      missing.length === 1
        ? "1 fallback chain entry points to a deleted key."
        : `${missing.length} fallback chain entries point to a deleted key.`,
    );
  }
  const usable = chain.filter((item) => {
    const entry = document.entries.find((candidate) => candidate.id === item.keyId);
    if (!entry) return false;
    const state = entry.status?.state ?? "unchecked";
    return state === "valid" || state === "unchecked" || state === "rate_limited";
  });
  if (chain.length && usable.length < 2) {
    issues.push("The fallback chain has fewer than 2 usable keys. One failure ends the request.");
  }
  const stale = document.entries.filter((entry) => {
    const checked = entry.status?.checkedAt ? Date.parse(entry.status.checkedAt) : 0;
    return !checked || Date.now() - checked > 24 * 60 * 60 * 1000;
  });
  if (stale.length) issues.push(`${stale.length} key(s) have not been checked in 24 hours.`);
  return issues;
}

export function browserCapabilities() {
  const subtle = typeof crypto !== "undefined" && "subtle" in crypto;
  let storage = false;
  try {
    storage = typeof localStorage !== "undefined";
  } catch {
    storage = false;
  }
  return {
    webCrypto: subtle,
    clipboard: typeof navigator !== "undefined" && "clipboard" in navigator,
    localStorage: storage,
  };
}
