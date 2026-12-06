import type { SpendCaps, UsageEvent } from "./crypto/vault";

export const DEFAULT_CAPS: SpendCaps = {
  dailyUsd: 0,
  monthlyUsd: 0,
  warnAtPct: 80,
  action: "fallback",
};

type Bucket = { requests: number; tokensIn: number; tokensOut: number; cost: number; errors: number };

function empty(): Bucket {
  return { requests: 0, tokensIn: 0, tokensOut: 0, cost: 0, errors: 0 };
}

function add(bucket: Bucket, event: UsageEvent) {
  bucket.requests += 1;
  bucket.tokensIn += event.tokensIn;
  bucket.tokensOut += event.tokensOut;
  bucket.cost += event.cost;
  if (!event.ok) bucket.errors += 1;
}

const dayKey = (time: number) => new Date(time).toISOString().slice(0, 10);
const monthKey = (time: number) => dayKey(time).slice(0, 7);

export function usageSummary(
  events: UsageEvent[],
  period: "today" | "month" | "all",
  now = Date.now(),
) {
  const want = period === "today" ? dayKey(now) : period === "month" ? monthKey(now) : "";
  const total = empty();
  const byProvider: Record<string, Bucket> = Object.create(null);
  const byKey: Record<string, Bucket> = Object.create(null);
  const byAgent: Record<string, Bucket> = Object.create(null);
  for (const event of events) {
    const day = event.at.slice(0, 10);
    if (want && !day.startsWith(want)) continue;
    add(total, event);
    add((byProvider[event.provider] ??= empty()), event);
    add((byKey[event.keyName || event.keyId] ??= empty()), event);
    add((byAgent[event.agent || "master"] ??= empty()), event);
  }
  return { period, total, byProvider, byKey, byAgent };
}

export function capState(spent: number, cap: number, warnAtPct: number): "ok" | "warn" | "over" | "none" {
  if (!cap) return "none";
  if (spent >= cap) return "over";
  if (spent >= cap * (warnAtPct / 100)) return "warn";
  return "ok";
}

type UsageDay = {
  total: Bucket;
  byProvider: Record<string, Bucket>;
  byKey: Record<string, Bucket>;
  byAgent: Record<string, Bucket>;
};
export type MacUsage = Record<string, UsageDay>;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid usage file.");
  return value as Record<string, unknown>;
}

function readBucket(value: unknown): Bucket {
  const input = object(value);
  const result = empty();
  for (const field of Object.keys(result) as (keyof Bucket)[]) {
    const n = input[field];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) throw new Error("Invalid usage totals.");
    result[field] = n;
  }
  return result;
}

function readGroups(value: unknown) {
  return Object.fromEntries(Object.entries(object(value)).map(([name, counts]) => [name, readBucket(counts)]));
}

export function readMacUsage(text: string): MacUsage {
  const days = object(object(JSON.parse(text)).days);
  return Object.fromEntries(Object.entries(days).map(([date, value]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid usage date.");
    const day = object(value);
    return [date, { total: readBucket(day.total), byKey: readGroups(day.byKey),
      byAgent: readGroups(day.byAgent), byProvider: readGroups(day.byProvider) }];
  }));
}

export function macUsageSummary(days: MacUsage, period: "today" | "month" | "all", now = new Date()) {
  const result = usageSummary([], period);
  const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0")].join("-");
  const prefix = period === "today" ? date : period === "month" ? date.slice(0, 7) : "";
  function merge(target: Bucket, source: Bucket) {
    for (const field of Object.keys(target) as (keyof Bucket)[]) target[field] += source[field];
  }
  for (const [date, day] of Object.entries(days)) {
    if (!date.startsWith(prefix)) continue;
    merge(result.total, day.total);
    for (const group of ["byKey", "byProvider", "byAgent"] as const) {
      for (const [name, counts] of Object.entries(day[group])) {
        merge(result[group][name] ??= empty(), counts);
      }
    }
  }
  return result;
}
