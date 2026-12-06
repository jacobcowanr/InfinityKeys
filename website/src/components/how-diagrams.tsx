"use client";

import { useId, useRef, useState, type ReactNode } from "react";

// Diagrams for /how-it-works. Every value here comes from the recorded universal-key test
// or from the desktop gateway source (src/core/gateway.js in jacobcowanr/InfinityKeys).

/* ------------------------------------------------------------------ sequence */

const LANES = ["OpenCode", "Local gateway", "Groq (revoked key)", "Coarena"] as const;
type Lane = 0 | 1 | 2 | 3;
type Msg =
  | { kind: "call"; from: Lane; to: Lane; label: ReactNode; tone?: "ok" | "bad" }
  | { kind: "note"; at: Lane; label: ReactNode; tone?: "ok" | "bad" };

const REQUEST_ONE: Msg[] = [
  { kind: "call", from: 0, to: 1, label: <>POST /v1/chat/completions · model <code>auto</code> · key <code>ik-••••</code></> },
  { kind: "note", at: 1, label: <>Checks the <code>ik-</code> key, orders the chain. The revoked Groq key is Unchecked, so it goes first.</> },
  { kind: "call", from: 1, to: 2, label: <>Same request, with the stored Groq key swapped in for <code>ik-</code></> },
  { kind: "call", from: 2, to: 1, label: <>401 Unauthorized</>, tone: "bad" },
  { kind: "note", at: 1, label: <>Records the attempt, marks Groq Invalid, keeps the request open.</>, tone: "bad" },
  { kind: "call", from: 1, to: 3, label: <>Same request, Coarena key swapped in, its default model</> },
  { kind: "call", from: 3, to: 1, label: <>200 OK · the answer</>, tone: "ok" },
  { kind: "call", from: 1, to: 0, label: <>200 OK · <code>x-infinitykeys-attempts: 2</code> · logged as <code>failover_served</code></>, tone: "ok" },
];

const REQUEST_TWO: Msg[] = [
  { kind: "call", from: 0, to: 1, label: <>POST /v1/chat/completions · the haiku question</> },
  { kind: "note", at: 1, label: <>Orders the chain again. Groq (revoked) is Invalid now, so it moves to the back.</> },
  { kind: "call", from: 1, to: 3, label: <>Same request, straight to Coarena</> },
  { kind: "call", from: 3, to: 1, label: <>200 OK · the haiku</>, tone: "ok" },
  { kind: "call", from: 1, to: 0, label: <>200 OK · <code>x-infinitykeys-attempts: 1</code> · logged as <code>served</code></>, tone: "ok" },
];

function MessageRow({ m, index }: { m: Msg; index: number }) {
  if (m.kind === "note") {
    return (
      <li className={`seq-row is-note${m.tone ? ` is-${m.tone}` : ""}`}>
        <span className="seq-num">{index + 1}</span>
        <div className="seq-body">
          <span className="seq-route">{LANES[m.at]} · internal</span>
          <span className="seq-text">{m.label}</span>
        </div>
      </li>
    );
  }
  return (
    <li className={`seq-row${m.tone ? ` is-${m.tone}` : ""}`}>
      <span className="seq-num">{index + 1}</span>
      <div className="seq-body">
        <span className="seq-route">
          {LANES[m.from]} <span aria-hidden="true">→</span> {LANES[m.to]}
        </span>
        <span className="seq-text">{m.label}</span>
      </div>
    </li>
  );
}

export function SequenceDiagram() {
  const [reqIndex, setReqIndex] = useState<0 | 1>(0);
  const activeMsgs = reqIndex === 0 ? REQUEST_ONE : REQUEST_TWO;

  return (
    <figure className="seq-workbench">
      <div className="seq-header">
        <div className="seq-lanes" aria-label="Participants">
          {LANES.map((lane, idx) => (
            <span
              key={lane}
              className={`seq-lane${idx === 2 ? " is-bad" : idx === 3 ? " is-ok" : ""}`}
            >
              <span className="seq-lane-dot" aria-hidden="true" />
              {lane}
            </span>
          ))}
        </div>
        <div className="order-switch seq-switch" role="tablist" aria-label="Select recorded request">
          <button
            type="button"
            role="tab"
            aria-selected={reqIndex === 0}
            aria-pressed={reqIndex === 0}
            onClick={() => setReqIndex(0)}
          >
            Request 1: the first question ({REQUEST_ONE.length} steps)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reqIndex === 1}
            aria-pressed={reqIndex === 1}
            onClick={() => setReqIndex(1)}
          >
            Request 2: the second question ({REQUEST_TWO.length} steps)
          </button>
        </div>
      </div>

      <ol className="seq-list" aria-live="polite">
        {activeMsgs.map((m, i) => (
          <MessageRow key={`${reqIndex}-${i}`} m={m} index={i} />
        ))}
      </ol>

      <figcaption>
        <strong>Both requests from the recording, message by message.</strong> OpenCode only ever
        talks to the gateway; it sends one request and gets one answer each time. DeepSeek, Groq and
        OpenRouter were in the chain too but were never needed.
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------- chain order */

const TIERS = [
  { name: "Ready, with room", detail: "Healthy keys in your chain order. With load spreading on, the ones with the most rate limit left go first." },
  { name: "Close to a rate limit", detail: "Under 5% of the provider’s rate limit left, read from its rate-limit headers." },
  { name: "Cooling down", detail: "Recently out of credits, rate-limited or down. Still tried, after everything above." },
  { name: "Marked Invalid", detail: "The provider rejected the key (401 or 403). Last resort only." },
];

const BEFORE = ["Groq (revoked demo key)", "Coarena", "DeepSeek AI", "Groq", "OpenRouter"];
const AFTER = ["Coarena", "DeepSeek AI", "Groq", "OpenRouter", "Groq (revoked demo key)"];

export function ChainOrderDiagram() {
  const [request, setRequest] = useState(0);
  const [tier, setTier] = useState(0);
  const tierId = useId();
  const order = request === 0 ? BEFORE : AFTER;
  return (
    <figure className="order-workbench">
      <div className="order-priorities">
        <p className="order-label">Priority, before every request</p>
        <h3>Health sets the order.</h3>
        <div className="order-tier-list" aria-label="Priority groups">
          {TIERS.map((item, i) => (
            <button key={item.name} className={`order-tier order-tier-${i}`} type="button" aria-pressed={tier === i} aria-controls={tierId} onClick={() => setTier(i)}>
              <span className="order-tier-dot" aria-hidden="true" />
              <span>{item.name}</span><span className="order-priority">{i + 1}</span>
            </button>
          ))}
        </div>
        <p id={tierId} className="order-tier-detail" aria-live="polite">{TIERS[tier].detail}</p>
      </div>
      <div className="order-queue">
        <div className="order-queue-top">
          <span>From the recorded test</span>
          <div className="order-switch" role="group" aria-label="Compare request order">
            <button type="button" aria-pressed={request === 0} onClick={() => setRequest(0)}>First request</button>
            <button type="button" aria-pressed={request === 1} onClick={() => setRequest(1)}>Next request</button>
          </div>
        </div>
        <div className="order-columns" aria-hidden="true"><span>Try</span><span>Provider key</span><span>Status</span></div>
        <ol className="order-rows" aria-label={`Key order for request ${request + 1}`}>
          {order.map((key, index) => {
            const revoked = key === BEFORE[0];
            return <li key={key} style={{ transform: `translateY(${index * 62}px)` }} className={revoked ? "order-revoked" : ""}>
              <span className="order-rank">{index + 1}</span>
              <span className="order-key">{revoked ? "Groq" : key}{revoked && <small>Revoked demo key</small>}</span>
              <span className={`order-status ${revoked ? request ? "order-invalid" : "order-unchecked" : "order-ready"}`}>{revoked ? request ? "Invalid · last" : "Unchecked" : request && index === 0 ? "Tried first" : "Ready"}</span>
            </li>;
          })}
        </ol>
        <p className="order-result" aria-live="polite"><span aria-hidden="true">{request ? "↓" : "!"}</span>{request ? "Groq’s 401 moves that key to the back. Coarena is tried first." : "The revoked Groq key is still unchecked, so the first request tries it."}</p>
      </div>
      <figcaption><strong>Your saved chain stays yours.</strong> Only the order for a request changes. If an invalid key works again, it returns to Valid. Load spreading can also reorder healthy keys by remaining rate limit.</figcaption>
    </figure>
  );
}

/* --------------------------------------------------------------- lifecycle */

const STAGES: { name: string; does: ReactNode; stops: ReactNode }[] = [
  {
    name: "Who is calling",
    does: <>Accepts the universal <code>ik-</code> key, a unique per-agent key, or the network key for Tailscale.</>,
    stops: <>Any other key gets 401. Ten failed tries in a minute from one address pause that address.</>,
  },
  {
    name: "What a shared key may send",
    does: <>Unique and network keys may only send chat, completion, response, embedding and message requests, as a plain JSON body.</>,
    stops: <>403 for other endpoints, 400 for a malformed body. The universal key on this computer is not limited here.</>,
  },
  {
    name: "Budgets and model limits",
    does: <>Checks a unique key’s spend budget and its allowed models and providers.</>,
    stops: <>429 when the budget is used up, 403 for a model the key may not use.</>,
  },
  {
    name: "Usage caps",
    does: <>Checks your overall spend cap. Depending on your setting it blocks, or allows free-tier keys only.</>,
    stops: <>429 when the cap blocks, or when no free-tier key is left.</>,
  },
  {
    name: "Build the candidate list",
    does: <>Takes the fallback chain, or a smart-routing alias such as <code>ik:cheap</code>, and drops keys this caller may not use.</>,
    stops: <>503 if the chain is empty.</>,
  },
  {
    name: "Order it",
    does: <>Sorts the candidates into the four groups shown above.</>,
    stops: <>Nothing stops here.</>,
  },
  {
    name: "Cache (if you turned it on)",
    does: <>Returns an identical recent answer without calling a provider.</>,
    stops: <>Off by default.</>,
  },
  {
    name: "Try each key in turn",
    does: <>Swaps in the real key and the model (<code>auto</code> becomes that entry’s model), forwards the request, and on a failure records it and moves to the next key.</>,
    stops: <>Only when every key has failed: you get the last provider’s error, with any stored key redacted from it.</>,
  },
];

const STAGE_LABELS = ["Identity", "Allowed requests", "Agent limits", "Usage caps", "Candidates", "Priority", "Optional cache", "Provider attempts"];
const NEXT = [
  "A recognized key moves on to the caller’s permissions.",
  "An allowed request moves on to budget and model checks.",
  "A request within this agent’s limits moves on to overall usage caps.",
  "A request within your cap moves on to the available keys.",
  "An eligible set of keys moves on to priority ordering.",
  "The ordered keys are ready for this request. Nothing is blocked at this stage.",
  "A cache hit returns the saved answer. Otherwise, the gateway tries the providers.",
  "A successful provider response goes back to the agent. A failed attempt moves to the next key.",
];

export function LifecycleDiagram() {
  const [active, setActive] = useState(0);
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const stage = STAGES[active];
  return (
    <figure className="request-explorer">
      <div className="request-stage-list" role="tablist" aria-label="Eight request stages" aria-orientation="vertical">
        {STAGES.map((item, i) => <button
          ref={node => { buttons.current[i] = node; }} key={item.name} type="button" role="tab"
          id={`${id}-tab-${i}`} aria-selected={active === i} aria-controls={`${id}-panel`} tabIndex={active === i ? 0 : -1}
          onClick={() => setActive(i)}
          onKeyDown={event => {
            let next = i;
            if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (i + 1) % STAGES.length;
            else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (i + STAGES.length - 1) % STAGES.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = STAGES.length - 1;
            else return;
            event.preventDefault(); setActive(next); buttons.current[next]?.focus();
          }}>
          <span className="request-stage-number">{String(i + 1).padStart(2, "0")}</span>
          <span>{STAGE_LABELS[i]}</span><span className="request-selected-mark" aria-hidden="true">›</span>
        </button>)}
      </div>
      <div className="request-detail" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`} tabIndex={0}>
        <div className="request-detail-top"><span>{active < 4 ? "Access & limits" : active < 6 ? "Build the route" : "Find the answer"}</span><span>Stage {active + 1} of 8</span></div>
        <div className="request-path" aria-hidden="true">{STAGES.map((_, i) => <span key={i} className={i === active ? "request-node-active" : ""}><svg viewBox="0 0 56 56"><path d="M4 16L28 2 52 16 28 30Z"/><path d="M4 16L28 30V54L4 40Z"/><path d="M28 30L52 16V40L28 54Z"/></svg></span>)}</div>
        <h3>{stage.name}</h3>
        <p className="request-description">{stage.does}</p>
        <div className="request-outcomes">
          <div className="request-continue"><h4>{active === 7 ? "On success" : "Continue"}</h4><p>{NEXT[active]}</p></div>
          <div className={active === 5 || active === 6 ? "request-neutral" : "request-stop"}>
            <h4>{active === 5 ? "No rejection here" : active === 6 ? "Optional" : active === 7 ? "If every key fails" : "If it stops here"}</h4>
            <p>{stage.stops}</p>
          </div>
        </div>
      </div>
      <figcaption><span className="request-record-dot" aria-hidden="true"/><span><strong>In the recording</strong> No agent budget or model restrictions applied, no usage cap was reached, and the optional cache was off. The gateway built the candidate list, ordered it, and tried the providers.</span></figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------- failure table */

const FAILURES = [
  {
    response: "401 or 403",
    meaning: "The provider rejected the key itself.",
    status: "Invalid, “Rejected during a gateway request”",
    wait: "None. It moves to the back of the order.",
  },
  {
    response: "402, or an out-of-credit message (400, 403 or 429)",
    meaning: "The key has no credits or quota left.",
    status: "Out of credits",
    wait: "10 minutes, or the provider’s Retry-After (up to 1 hour)",
  },
  {
    response: "429",
    meaning: "Rate-limited.",
    status: "Rate-limited",
    wait: "60 seconds, or the provider’s Retry-After (up to 1 hour)",
  },
  {
    response: "400, 404, 405 or 422",
    meaning: "This provider can’t take this particular request.",
    status: "Unchanged: the key is fine",
    wait: "None",
  },
  {
    response: "5xx, no answer, or a timeout",
    meaning: "The provider is down or hung.",
    status: "Provider down",
    wait: "15 seconds, or the provider’s Retry-After (up to 1 hour)",
  },
];

export function FailureTable() {
  return (
    <figure className="hiw-figure hiw-fail">
      <div className="hiw-table-scroll">
        <table>
          <caption className="sr-only">What the gateway does with each kind of provider failure</caption>
          <thead>
            <tr>
              <th scope="col">Provider answers</th>
              <th scope="col">What it means</th>
              <th scope="col">Key status becomes</th>
              <th scope="col">Waits before using the key again</th>
            </tr>
          </thead>
          <tbody>
            {FAILURES.map((f) => (
              <tr key={f.response}>
                <th scope="row">{f.response}</th>
                <td>{f.meaning}</td>
                <td>{f.status}</td>
                <td>{f.wait}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption>
        Every row moves on to the next key inside the same request; the kind of failure only decides
        the key’s status and how long it sits out. A provider gets 15 seconds to start streaming (60
        for a normal reply) before it counts as hung.
      </figcaption>
    </figure>
  );
}
