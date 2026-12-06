"use client";

import { useMemo, useState } from "react";
import { AGENTS, MCP_TOOLS, agentSnippet, maskKey, mcpJsonSnippet } from "@/lib/agents";
import { CATALOG, CATALOG_NOTE, CATALOG_VERSION, providerCategories } from "@/lib/catalog";
import type { SpendCaps, VaultDocument } from "@/lib/crypto/vault";
import { browserCapabilities, healthCounts, healthIssues } from "@/lib/diagnostics";
import { localMonitorReport } from "@/lib/monitor-report";
import { capState, macUsageSummary, readMacUsage, usageSummary } from "@/lib/usage";

export const SECTIONS = [
  ["keys", "Keys"],
  ["universal", "Universal Key"],
  ["embed", "Embed an Agent"],
  ["usage", "Usage"],
  ["audit", "Keys Audit"],
  ["providers", "Free Providers"],
  ["monitor", "Agent Monitor"],
  ["diagnostics", "Diagnostics"],
] as const;

export type VaultSection = (typeof SECTIONS)[number][0];

const STATUS_LABEL = {
  valid: "Active",
  invalid: "Not active",
  no_credits: "No credits",
  rate_limited: "Rate-limited",
  error: "Error",
  unverifiable: "Cannot verify",
  unchecked: "Not checked",
} as const;

export function StatusBadge({ state }: { state: keyof typeof STATUS_LABEL | undefined }) {
  const key = state ?? "unchecked";
  return <span className={`badge s-${key}`}>{STATUS_LABEL[key]}</span>;
}

function DesktopNote({ children }: { children: React.ReactNode }) {
  return <p className="desktop-note">{children}</p>;
}

async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}

const NAV_GROUPS: { label: string; sections: VaultSection[] }[] = [
  { label: "Key library", sections: ["keys", "audit", "providers"] },
  { label: "Gateway & agents", sections: ["universal", "embed", "usage", "monitor"] },
  { label: "System", sections: ["diagnostics"] },
];

const NAV_ICONS: Record<VaultSection, string> = {
  keys: "M14 4a5 5 0 1 1-2 9L6 19H3v-3l6.7-6.7A5 5 0 0 1 14 4ZM15 7h.01",
  audit: "M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6z M8 12l3 3 5-6",
  providers: "M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z",
  universal: "M5 5v10a3 3 0 0 0 3 3h11 M5 8h14 M16 5l3 3-3 3 M16 15l3 3-3 3",
  embed: "m8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16",
  usage: "M3 3v17h18 M8 16v-5 M13 16V6 M18 16v-8",
  monitor: "M2 12h5l3-8 4 16 3-8h5",
  diagnostics: "M3 6h18 M3 12h18 M3 18h18 M8 4v4 M16 10v4 M10 16v4",
};

export function VaultNav({ section, onChange }: {
  section: VaultSection;
  onChange: (section: VaultSection) => void;
}) {
  return (
    <nav className="vault-nav" aria-label="Vault sections">
      <label className="vault-picker">Section
        <select value={section} onChange={(e) => onChange(e.target.value as VaultSection)}>
          {SECTIONS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {NAV_GROUPS.map(group => (
        <div className="vault-nav-group" key={group.label}>
          <p>{group.label}</p>
          {group.sections.map(id => (
            <button key={id} type="button" className={section === id ? "active" : ""}
              aria-current={section === id ? "page" : undefined} onClick={() => onChange(id)}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d={NAV_ICONS[id]} />
              </svg>
              {SECTIONS.find(([key]) => key === id)?.[1]}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function UniversalSection({
  doc,
  onChange,
}: {
  doc: VaultDocument;
  onChange: (doc: VaultDocument) => void;
}) {
  const [shown, setShown] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const key = doc.universalKey || "";
  const chain = doc.chain ?? [];
  const available = doc.entries.filter((entry) => !chain.some((item) => item.keyId === entry.id));

  return (
    <section className="vault-section">
      <h2>Universal Key</h2>
      <p className="lede">
        One local key for every agent. Requests go to the first working key in the chain. If a key
        is invalid, out of credits, rate-limited, or the provider is down, the next key takes the
        same request.
      </p>
      <DesktopNote>
        The gateway that answers this key listens on 127.0.0.1:8790 inside the desktop app. This
        website stores the key and the chain in the encrypted vault. It does not forward requests
        or provider keys.
      </DesktopNote>
      <div className="kv">
        <span>Universal key</span>
        <div className="row-actions">
          <code>{key ? (shown ? key : maskKey(key)) : "No key yet"}</code>
          {key ? (
            <>
              <button className="ghost" type="button" onClick={() => setShown((value) => !value)}>
                {shown ? "Hide" : "Show"}
              </button>
              <button
                className="ghost"
                type="button"
                onClick={() => void copyText(key).then(() => setNotice("Universal key copied."))}
              >
                Copy
              </button>
              <button
                className="ghost"
                type="button"
                onClick={() => {
                  const bytes = crypto.getRandomValues(new Uint8Array(18));
                  let binary = "";
                  for (const byte of bytes) binary += String.fromCharCode(byte);
                  const next = `ik-${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`;
                  onChange({ ...doc, universalKey: next });
                  setShown(false);
                  setNotice("Web vault key rotated. Your desktop gateway has its own key.");
                }}
              >
                Rotate
              </button>
            </>
          ) : (
            <button
              className="button"
              type="button"
              onClick={() => {
                const bytes = crypto.getRandomValues(new Uint8Array(18));
                let binary = "";
                for (const byte of bytes) binary += String.fromCharCode(byte);
                onChange({
                  ...doc,
                  universalKey: `ik-${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`,
                });
              }}
            >
              Create universal key
            </button>
          )}
        </div>
        <span>OpenAI base URL</span>
        <code>http://127.0.0.1:8790/v1</code>
        <span>Anthropic base URL</span>
        <code>http://127.0.0.1:8790/anthropic</code>
        <span>Load spreading</span>
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(doc.spreadLoad)}
            onChange={(event) => onChange({ ...doc, spreadLoad: event.target.checked })}
          />
          Prefer the key with the most rate limit left. Enable the same setting on your Mac to apply it.
        </label>
      </div>
      <h3>Fallback chain</h3>
      <p className="fine">
        Only keys you have already saved can be added. To use this plan, match the key order and models in Universal Key on your Mac.
      </p>
      {chain.length === 0 ? <p className="empty">The chain is empty.</p> : null}
      <ol className="chain">
        {chain.map((item, index) => {
          const entry = doc.entries.find((candidate) => candidate.id === item.keyId);
          return (
            <li key={item.keyId} className="chain-row">
              <span className="chain-pos">{index + 1}</span>
              <div>
                <strong>{entry?.label ?? "Missing key"}</strong>
                <div className="fine">{entry?.provider}</div>
              </div>
              <label className="sr-only" htmlFor={`model-${item.keyId}`}>
                Model for {entry?.label}
              </label>
              <input
                id={`model-${item.keyId}`}
                value={item.model}
                placeholder="Model (default)"
                onChange={(event) =>
                  onChange({
                    ...doc,
                    chain: chain.map((candidate) =>
                      candidate.keyId === item.keyId ? { ...candidate, model: event.target.value } : candidate,
                    ),
                  })
                }
              />
              <div className="row-actions">
                <button
                  className="ghost"
                  type="button"
                  disabled={index === 0}
                  onClick={() => {
                    const next = [...chain];
                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                    onChange({ ...doc, chain: next });
                  }}
                >
                  Up
                </button>
                <button
                  className="ghost"
                  type="button"
                  disabled={index === chain.length - 1}
                  onClick={() => {
                    const next = [...chain];
                    [next[index + 1], next[index]] = [next[index], next[index + 1]];
                    onChange({ ...doc, chain: next });
                  }}
                >
                  Down
                </button>
                <button
                  className="ghost"
                  type="button"
                  onClick={() => onChange({ ...doc, chain: chain.filter((candidate) => candidate.keyId !== item.keyId) })}
                >
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {available.length ? (
        <form
          className="row-actions"
          onSubmit={(event) => {
            event.preventDefault();
            const id = String(new FormData(event.currentTarget).get("key") ?? "");
            if (!id) return;
            onChange({ ...doc, chain: [...chain, { keyId: id, model: "" }] });
            event.currentTarget.reset();
          }}
        >
          <label htmlFor="chain-add">Add from saved keys</label>
          <select id="chain-add" name="key" defaultValue={available[0]?.id}>
            {available.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label} · {entry.provider}
              </option>
            ))}
          </select>
          <button className="button" type="submit">
            Add
          </button>
        </form>
      ) : (
        <p className="fine">Every saved key is already in the chain, or the vault has no keys.</p>
      )}
      <h3>Smart routing</h3>
      <p className="fine">
        The desktop gateway accepts <code>ik:free</code>, <code>ik:cheap</code>, <code>ik:fast</code>, and{" "}
        <code>ik:best</code> as the model. This website keeps the chain. It does not route live traffic.
      </p>
      {notice ? <p className="form-status">{notice}</p> : null}
    </section>
  );
}

export function EmbedSection({
  doc,
  onChange,
}: {
  doc: VaultDocument;
  onChange: (doc: VaultDocument) => void;
}) {
  const key = doc.universalKey || "ik-your-universal-key";
  const masked = maskKey(doc.universalKey || "");
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <section className="vault-section">
      <h2>Embed an Agent</h2>
      <p className="lede">
        The Mac app ships an MCP server and a local base URL, so Claude Code, Claude Desktop, Cursor,
        Hermes, and other agents can use the universal key. The snippets below match that setup.
      </p>
      <DesktopNote>
        These commands talk to the InfinityKeys app on this Mac. A browser cannot start that process
        or edit ~/.claude, Cursor, or Hermes for you. Copy a snippet into the agent yourself.
      </DesktopNote>
      <label htmlFor="secret-mode">When an agent calls get_secret</label>
      <select
        id="secret-mode"
        value={doc.secretAccess ?? "ask"}
        onChange={(event) =>
          onChange({ ...doc, secretAccess: event.target.value as VaultDocument["secretAccess"] })
        }
      >
        <option value="ask">Ask me every time (recommended)</option>
        <option value="off">Always refuse</option>
        <option value="on">Always allow</option>
      </select>
      <p className="fine">
        Ask shows an Allow / Deny dialog on your computer, and denies the request if you do not answer
        within 60 seconds. Agents can use the universal key and never see a provider key.
      </p>
      <h3>Point an agent at the universal key</h3>
      {AGENTS.map((agent) => {
        const snippet = agentSnippet(agent.id, {
          baseUrl: "http://127.0.0.1:8790",
          key: doc.universalKey ? masked : "••••",
        });
        return (
          <article key={agent.id} className="card">
            <h3>{agent.name}</h3>
            <p className="fine">{agent.where}</p>
            <pre className="codebox">{snippet.text}</pre>
            <p className="fine">{snippet.note}</p>
            <button
              className="ghost"
              type="button"
              disabled={!doc.universalKey}
              onClick={() => {
                const full = agentSnippet(agent.id, { baseUrl: "http://127.0.0.1:8790", key });
                void copyText(full.text).then(() => setCopied(agent.id));
              }}
            >
              {copied === agent.id ? "Copied with the key" : "Copy with the key"}
            </button>
          </article>
        );
      })}
      <h3>MCP config</h3>
      <p className="fine">Claude Desktop, Cursor, Windsurf, and Hermes (mcpServers JSON).</p>
      <pre className="codebox">{mcpJsonSnippet()}</pre>
      <p className="fine">Tools the desktop MCP server exposes: {MCP_TOOLS.join(", ")}.</p>
    </section>
  );
}

export function UsageSection({
  doc,
  onChange,
}: {
  doc: VaultDocument;
  onChange: (doc: VaultDocument) => void;
}) {
  const [period, setPeriod] = useState<"today" | "month" | "all">("month");
  const [importMessage, setImportMessage] = useState("");
  const summary = useMemo(() => doc.macUsage ? macUsageSummary(doc.macUsage, period) :
    usageSummary(doc.usage ?? [], period), [doc.usage, doc.macUsage, period]);
  const caps = doc.caps ?? { dailyUsd: 0, monthlyUsd: 0, warnAtPct: 80, action: "fallback" as const };
  const state = capState(summary.total.cost, period === "today" ? caps.dailyUsd : caps.monthlyUsd, caps.warnAtPct);
  return (
    <section className="vault-section">
      <h2>Usage</h2>
      <p className="lede">
        Tokens and estimated cost from requests that go through the gateway, by provider, key, and
        agent. Free-tier providers count as $0. Treat the numbers as estimates, not a bill.
      </p>
      <DesktopNote>
        The Mac app records this from its local gateway. This website does not send prompts, so it
        only shows usage stored in the encrypted vault. The demo numbers are fake.
      </DesktopNote>
      <label htmlFor="usage-file">Load desktop gateway usage</label>
      <p className="fine">Choose ~/.infinitykeys/usage.json from your Mac. Each import replaces the previous snapshot.</p>
      <input id="usage-file" type="file" accept=".json,application/json" onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
          if (file.size > 4 * 1024 * 1024) throw new Error("File too large");
          const macUsage = readMacUsage(await file.text());
          onChange({ ...doc, macUsage });
          setImportMessage("Mac usage loaded.");
        } catch {
          setImportMessage("Choose a desktop gateway usage.json file smaller than 4 MB.");
        }
      }} />
      <p role="status" className="fine">{importMessage}</p>
      <label htmlFor="spend-period">Period</label>
      <select id="spend-period" value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}>
        <option value="today">Today</option>
        <option value="month">This month</option>
        <option value="all">All time</option>
      </select>
      <div className="stat-grid">
        <div>
          <strong>${summary.total.cost.toFixed(4)}</strong>
          <span>Est. cost</span>
        </div>
        <div>
          <strong>{summary.total.requests}</strong>
          <span>Requests</span>
        </div>
        <div>
          <strong>{summary.total.tokensIn + summary.total.tokensOut}</strong>
          <span>Tokens</span>
        </div>
        <div>
          <strong>{summary.total.errors}</strong>
          <span>Failed</span>
        </div>
      </div>
      {state === "warn" ? <p className="badge s-rate_limited">Near the cap</p> : null}
      {state === "over" ? <p className="badge s-invalid">Cap reached</p> : null}
      <h3>Usage caps</h3>
      <p className="fine">Save your budget here. Set the same caps on your Mac to enforce them on gateway requests.</p>
      <form
        className="stack-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const next: SpendCaps = {
            dailyUsd: Number(form.get("daily") ?? 0),
            monthlyUsd: Number(form.get("monthly") ?? 0),
            warnAtPct: Number(form.get("warn") ?? 80),
            action: String(form.get("action")) === "block" ? "block" : "fallback",
          };
          onChange({ ...doc, caps: next });
        }}
      >
        <label htmlFor="cap-daily">Daily cap, all keys (USD, 0 = none)</label>
        <input id="cap-daily" name="daily" type="number" min={0} step="0.5" defaultValue={caps.dailyUsd} />
        <label htmlFor="cap-monthly">Monthly cap, all keys (USD)</label>
        <input id="cap-monthly" name="monthly" type="number" min={0} step="1" defaultValue={caps.monthlyUsd} />
        <label htmlFor="cap-warn">Warn at (% of cap)</label>
        <input id="cap-warn" name="warn" type="number" min={1} max={100} defaultValue={caps.warnAtPct} />
        <label htmlFor="cap-action">When a cap is hit</label>
        <select id="cap-action" name="action" defaultValue={caps.action}>
          <option value="fallback">Use free-tier keys only</option>
          <option value="block">Block requests</option>
        </select>
        <button className="button" type="submit">
          Save caps
        </button>
      </form>
      <Breakdown title="By provider" rows={summary.byProvider} />
      <Breakdown title="By key" rows={summary.byKey} />
      <Breakdown title="By agent" rows={summary.byAgent} />
    </section>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Record<string, { requests: number; tokensIn: number; tokensOut: number; cost: number }> }) {
  const list = Object.entries(rows);
  return (
    <>
      <h3>{title}</h3>
      {list.length === 0 ? (
        <p className="fine">No requests in this period.</p>
      ) : (
        <table className="entry-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Requests</th>
              <th scope="col">Tokens</th>
              <th scope="col">Est. cost</th>
            </tr>
          </thead>
          <tbody>
            {list.map(([name, bucket]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{bucket.requests}</td>
                <td>{bucket.tokensIn + bucket.tokensOut}</td>
                <td>${bucket.cost.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function AuditSection({
  doc,
  busy,
  onAudit,
}: {
  doc: VaultDocument;
  busy: boolean;
  onAudit: () => void;
}) {
  return (
    <section className="vault-section">
      <h2>Keys Audit</h2>
      <p className="lede">
        Each saved key is checked against that provider’s own lightweight auth endpoint, from this
        browser. A rejected, revoked, expired, rate-limited, or unverifiable key is flagged. The
        plaintext key is not sent to InfinityKeys or Supabase.
      </p>
      <button className="button" type="button" disabled={busy || doc.entries.length === 0} onClick={onAudit}>
        {busy ? "Checking…" : "Run audit"}
      </button>
      {doc.entries.length === 0 ? (
        <p className="empty">Add a key first.</p>
      ) : (
        <table className="entry-table">
          <thead>
            <tr>
              <th scope="col">Key</th>
              <th scope="col">Provider</th>
              <th scope="col">Status</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {doc.entries.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.label}</td>
                <td>{entry.provider}</td>
                <td>
                  <StatusBadge state={entry.status?.state} />
                </td>
                <td>{entry.status?.message ?? "Not checked yet."}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Check history</h3>
      {(doc.auditLog ?? []).length === 0 ? (
        <p className="fine">No checks yet.</p>
      ) : (
        <ul className="audit-log">
          {(doc.auditLog ?? []).slice(0, 12).map((event) => (
            <li key={event.id}>
              {event.state ? <StatusBadge state={event.state} /> : <span>Previous check</span>}{" "}
              {event.keyName} · {event.provider}. {event.reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ProvidersSection({
  doc,
  onInsert,
}: {
  doc: VaultDocument;
  onInsert: (provider: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [freeOnly, setFreeOnly] = useState(true);
  const saved = new Set(doc.entries.map((entry) => entry.provider.toLowerCase()));
  const categories = providerCategories(freeOnly);
  const needle = query.trim().toLowerCase();
  const list = CATALOG.filter((provider) => {
    if (provider.id === "custom") return false;
    if (freeOnly && !provider.free) return false;
    if (category !== "all" && provider.category !== category) return false;
    if (!needle) return true;
    return `${provider.name} ${provider.freeTier ?? ""} ${provider.id}`.toLowerCase().includes(needle);
  });
  return (
    <section className="vault-section">
      <h2>Free Providers</h2>
      <p className="lede">
        {CATALOG.filter((provider) => provider.free).length} providers with a free tier. Get key opens
        the signup page. Insert starts a new vault key for that provider. {CATALOG_NOTE} List version{" "}
        {CATALOG_VERSION}.
      </p>
      <div className="provider-tools">
        <label htmlFor="prov-q" className="sr-only">
          Search providers
        </label>
        <input id="prov-q" value={query} placeholder="Search providers" onChange={(event) => setQuery(event.target.value)} />
        <label htmlFor="prov-cat" className="sr-only">
          Category
        </label>
        <select id="prov-cat" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="all">All categories</option>
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={freeOnly} onChange={(event) => setFreeOnly(event.target.checked)} />
          Free only
        </label>
      </div>
      <p className="fine">{list.length} shown</p>
      <div className="provider-grid">
        {list.map((provider) => (
          <article key={provider.id} className="card">
            <h3>{provider.name}</h3>
            <p className="fine">
              <span className="tag">{provider.category}</span>
              {provider.check ? <span className="tag">health check</span> : null}
              {provider.source === "freellmapi" ? <span className="tag">unverified third party</span> : null}
              {saved.has(provider.name.toLowerCase()) ? <span className="tag">in vault</span> : null}
            </p>
            <p>{provider.freeTier || (provider.free ? "Free tier" : "Paid")}</p>
            <div className="row-actions">
              {provider.signupUrl ? (
                <a className="button button-quiet" href={provider.signupUrl} target="_blank" rel="noreferrer">
                  Get key
                </a>
              ) : null}
              <button className="button" type="button" onClick={() => onInsert(provider.name)}>
                Insert
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function MonitorSection({
  doc,
  onChange,
}: {
  doc: VaultDocument;
  onChange: (doc: VaultDocument) => void;
}) {
  const [running, setRunning] = useState(false);
  return (
    <section className="vault-section">
      <h2>Agent Monitor</h2>
      <p className="lede">
        In the desktop app, you pick an agent and InfinityKeys hands it a snapshot with no secrets: health,
        the fallback chain, usage, and reminders. The agent writes the report. Subscription logins
        stay on that Mac.
      </p>
      <DesktopNote>
        This browser can write that same secret-free snapshot locally. It cannot watch local agent
        processes, and it does not send the snapshot to a model. Run the desktop app for a live agent
        review.
      </DesktopNote>
      <div className="stat-grid">
        <div>
          <strong>Local</strong>
          <span>Secret-free snapshot</span>
        </div>
        <div>
          <strong>Manual</strong>
          <span>Runs when you press Run now</span>
        </div>
      </div>
      <label htmlFor="mon-agent">Agent</label>
      <select
        id="mon-agent"
        value={doc.monitorAgent}
        onChange={(event) => onChange({ ...doc, monitorAgent: event.target.value })}
      >
        <option>Universal key (auto-failover)</option>
        {AGENTS.map((agent) => (
          <option key={agent.id}>{agent.name}</option>
        ))}
      </select>
      <label htmlFor="mon-interval">Automatic runs</label>
      <select
        id="mon-interval"
        value={doc.monitorIntervalMin ?? 0}
        onChange={(event) => onChange({ ...doc, monitorIntervalMin: Number(event.target.value) })}
      >
        <option value={0}>Off</option>
        <option value={60}>Every hour</option>
        <option value={360}>Every 6 hours</option>
        <option value={1440}>Daily</option>
      </select>
      <p className="fine">Save your preferred interval here. To activate it, select the same interval in Agent Monitor on your Mac.</p>
      <button
        className="button"
        type="button"
        disabled={running}
        onClick={() => {
          setRunning(true);
          const output = localMonitorReport(doc, doc.monitorAgent || "Universal key (auto-failover)");
          onChange({
            ...doc,
            reports: [
              {
                id: crypto.randomUUID(),
                finishedAt: new Date().toISOString(),
                agent: doc.monitorAgent || "Universal key (auto-failover)",
                ok: true,
                output,
              },
              ...(doc.reports ?? []),
            ].slice(0, 20),
          });
          setRunning(false);
        }}
      >
        Run now
      </button>
      <h3>Reports</h3>
      {(doc.reports ?? []).length === 0 ? <p className="empty">No reports yet.</p> : null}
      {(doc.reports ?? []).map((report) => (
        <article key={report.id} className="card">
          <p className="fine">
            {new Date(report.finishedAt).toLocaleString()} · {report.agent}{" "}
            <span className={report.ok ? "badge s-valid" : "badge s-invalid"}>{report.ok ? "Completed" : "Failed"}</span>
          </p>
          <pre className="codebox">{report.output}</pre>
        </article>
      ))}
    </section>
  );
}

export function DiagnosticsSection({
  doc,
  demo,
  supabaseUrl,
  syncedAt,
}: {
  doc: VaultDocument;
  demo: boolean;
  supabaseUrl: string | null;
  syncedAt: string | null;
}) {
  const counts = healthCounts(doc.entries);
  const issues = healthIssues(doc);
  const caps = browserCapabilities();
  const [supabase, setSupabase] = useState<string>(demo ? "Not used in the demo." : "Not checked yet.");
  return (
    <section className="vault-section">
      <h2>Diagnostics</h2>
      <p className="lede">Local health for this browser vault. Nothing here includes a secret.</p>
      <div className="stat-grid">
        <div>
          <strong>{counts.total}</strong>
          <span>Keys</span>
        </div>
        <div>
          <strong>{counts.valid}</strong>
          <span>Active</span>
        </div>
        <div>
          <strong>{counts.invalid}</strong>
          <span>Not active</span>
        </div>
        <div>
          <strong>{counts.unverifiable}</strong>
          <span>Cannot verify</span>
        </div>
      </div>
      {issues.length ? (
        <ul className="audit-log">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : (
        <p className="fine">No vault issues.</p>
      )}
      <h3>This browser</h3>
      <ul className="audit-log">
        <li>WebCrypto: {caps.webCrypto ? "available (PBKDF2-SHA-256, AES-256-GCM)" : "missing"}</li>
        <li>Clipboard: {caps.clipboard ? "available" : "unavailable"}</li>
        <li>localStorage: {caps.localStorage ? "available for theme and lock timer only" : "unavailable"}</li>
        <li>Vault session: {demo ? "demo, nothing is saved" : "unlocked in this tab"}</li>
        <li>Last sync: {syncedAt ? new Date(syncedAt).toLocaleString() : "Not saved"}</li>
      </ul>
      <h3>Supabase</h3>
      <p>{supabase}</p>
      <button
        className="button"
        type="button"
        disabled={!supabaseUrl || demo}
        onClick={() => {
          setSupabase("Checking…");
          void fetch(`${supabaseUrl}/auth/v1/health`)
            .then((response) => setSupabase(response.ok ? "Auth health endpoint answered." : `Auth health returned HTTP ${response.status}.`))
            .catch(() => setSupabase("Could not reach Supabase from this browser."));
        }}
      >
        Check Supabase
      </button>
      <h3>Needs the desktop app</h3>
      <ul className="audit-log">
        <li>The local gateway, failover, and live request log.</li>
        <li>Watching local agent processes and sending a snapshot to a model.</li>
        <li>MCP stdio server, Touch ID, Keychain, leak scan, and git hooks.</li>
        <li>Provider checks that the browser blocks. Those stay marked Cannot verify. They are not proxied.</li>
      </ul>
    </section>
  );
}
