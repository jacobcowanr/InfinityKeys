import { findProvider, type ProviderCheck } from "../catalog";
import type { AuditEvent, KeyStatus, VaultDocument, VaultEntry } from "../crypto/vault";

export const CANNOT_VERIFY =
  "Cannot verify from the browser. The browser could not read the provider’s response. Check your connection or try the desktop app.";

const BAD_KEY_BODY =
  /\b(?:(?:api[ _-]?key|token)(?:[ _-]+is)?[ _-]+(?:not valid|invalid|incorrect|expired|revoked)|(?:invalid|incorrect|expired|revoked)[ _-]+(?:api[ _-]?key|token))\b/i;

const MESSAGES: Record<string, string> = {
  valid: "Key works",
  invalid: "Rejected by the provider (revoked, expired, or wrong key)",
  no_credits: "Provider requires payment or credits",
  rate_limited: "Provider rate limit reached",
  unverifiable: "The provider denied access to this check (HTTP 403). Key validity is unknown.",
  error: "The provider returned an unexpected response",
};

export function classify(status: number, check: ProviderCheck = { url: "" }, body = ""): KeyStatus["state"] {
  if (status === 401) return "invalid";
  if ((status === 400 || status === 403) && BAD_KEY_BODY.test(body)) return "invalid";
  if (status === 403) return "unverifiable";
  if ((check.validStatuses ?? []).includes(status)) return "valid";
  if (status >= 200 && status < 300) return "valid";
  if (status === 402) return "no_credits";
  if (status === 429) return "rate_limited";
  return "error";
}

/** Builds the provider request. Callers must not log the result: the header or URL can hold the key. */
export function buildRequest(check: ProviderCheck, secret: string): { url: string; init: RequestInit } {
  const url = new URL(check.url);
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(check.headers ?? {}),
  };
  const auth = check.auth || "bearer";
  if (auth === "bearer") headers.Authorization = `Bearer ${secret}`;
  else if (auth.startsWith("header:")) headers[auth.slice(7)] = secret;
  else if (auth.startsWith("query:")) url.searchParams.set(auth.slice(6), secret);
  const init: RequestInit = { method: check.method || "GET", headers };
  if (check.body !== undefined) {
    init.body = JSON.stringify(check.body);
    headers["Content-Type"] = "application/json";
  }
  return { url: url.toString(), init };
}

function status(partial: Omit<KeyStatus, "checkedAt" | "httpStatus"> & Partial<Pick<KeyStatus, "checkedAt" | "httpStatus">>): KeyStatus {
  return { checkedAt: new Date().toISOString(), httpStatus: null, ...partial };
}

export async function checkKey(
  entry: Pick<VaultEntry, "provider" | "secret">,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<KeyStatus> {
  const provider = findProvider(entry.provider);
  const check = provider?.check;
  if (!check?.url) {
    return status({
      state: "unchecked",
      message: "No health check is defined for this provider.",
    });
  }
  let request: { url: string; init: RequestInit };
  try {
    request = buildRequest(check, entry.secret);
  } catch {
    return status({ state: "error", message: "The health-check URL is not a valid URL." });
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);
  try {
    const response = await fetchImpl(request.url, {
      ...request.init,
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "manual",
    });
    if (response.type === "opaqueredirect" || response.status === 0) {
      return status({ state: "unverifiable", message: CANNOT_VERIFY });
    }
    const body = await response.text();
    const state = classify(response.status, check, body);
    const message =
      state === "error" && response.status
        ? `${MESSAGES.error} (HTTP ${response.status})`
        : MESSAGES[state];
    return status({ state, httpStatus: response.status, message });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      return status({ state: "unverifiable", message: "The provider check timed out." });
    }
    return status({ state: "unverifiable", message: CANNOT_VERIFY });
  } finally {
    clearTimeout(timer);
  }
}

export async function auditEntries(
  document: VaultDocument,
  ids: string[] | "all",
  options: { fetchImpl?: typeof fetch } = {},
): Promise<VaultDocument> {
  const targets = document.entries.filter((entry) => ids === "all" || ids.includes(entry.id));
  const updates = new Map<string, KeyStatus>();
  const events: AuditEvent[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < targets.length) {
      const entry = targets[cursor++];
      const result = await checkKey(entry, options);
      updates.set(entry.id, result);
      events.push({
        id: crypto.randomUUID(),
        at: result.checkedAt ?? new Date().toISOString(),
        event: "check",
        provider: entry.provider,
        keyName: entry.label,
        state: result.state,
        ok: result.state === "valid" || result.state === "rate_limited" || result.state === "no_credits",
        reason: result.message,
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, targets.length) }, () => worker()));
  return {
    ...document,
    entries: document.entries.map((entry) =>
      updates.has(entry.id) ? { ...entry, status: updates.get(entry.id) } : entry,
    ),
    auditLog: [...events, ...(document.auditLog ?? [])].slice(0, 200),
  };
}
