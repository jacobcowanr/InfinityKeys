import type { VaultDocument } from "./crypto/vault";
import { healthCounts, healthIssues } from "./diagnostics";

/** A local report. It names keys and states. It never includes a secret. */
export function localMonitorReport(document: VaultDocument, agent: string, now = new Date()): string {
  const counts = healthCounts(document.entries);
  const issues = healthIssues(document);
  const chain = (document.chain ?? [])
    .map((item, index) => {
      const entry = document.entries.find((candidate) => candidate.id === item.keyId);
      if (!entry) return null;
      return `${index + 1}. ${entry.label} (${entry.provider}) ${entry.status?.state ?? "unchecked"}${item.model ? ` · ${item.model}` : ""}`;
    })
    .filter(Boolean);
  const lines = [
    `Agent monitor report`,
    `Agent: ${agent}`,
    `When: ${now.toISOString()}`,
    `Keys: ${counts.total}. Valid ${counts.valid}. Invalid ${counts.invalid}. Rate-limited ${counts.rate_limited}. Out of credits ${counts.no_credits}. Unverifiable ${counts.unverifiable}. Unchecked ${counts.unchecked}.`,
    chain.length ? `Fallback chain:\n${chain.join("\n")}` : "Fallback chain: empty.",
    issues.length ? `Needs attention:\n${issues.map((issue) => `- ${issue}`).join("\n")}` : "Needs attention: none.",
    "This report was written in the browser. It was not sent to a model. The Mac app can hand the same secret-free snapshot to a local agent.",
  ];
  return lines.join("\n\n");
}
