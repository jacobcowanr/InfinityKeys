import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { Curve } from "@/components/curve";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { ProcessDiagram } from "@/components/process-diagram";
import "@/components/routing-hero.css";
import { HiwTrace } from "@/components/hiw-trace";
import { ProofStudy } from "@/components/proof-study";
import { ChainOrderDiagram, FailureTable, LifecycleDiagram, SequenceDiagram } from "@/components/how-diagrams";

export const metadata = publicMetadata("/how-it-works",
  "AI Provider Failover Demo",
  "Watch the real OpenCode test: the first provider key fails and the same request gets an answer through the local InfinityKeys gateway.",
);

const CONTENTS = [
  { href: "#walkthrough", label: "The recorded test, step by step" },
  { href: "#messages", label: "Both requests, message by message" },
  { href: "#order", label: "How the chain gets reordered" },
  { href: "#inside", label: "Inside one request" },
  { href: "#failures", label: "What each failure does" },
  { href: "#records", label: "What gets recorded" },
  { href: "#big-picture", label: "The big picture" },
  { href: "#try", label: "Try it with your own agent" },
];

export default function HowItWorksPage() {
  return (
    <>
      <SiteHeader current="how" />
      <main id="content" className="hiw-main">
        <section className={"routing-hero"}>
          <div className={"routing-layout"}>
            <div className={"routing-copy"}>
              <h1>One request.<br />A way through.</h1>
              <p>Your universal key stays the same. If a provider key fails, InfinityKeys moves through the chain until one answers—or the chain is exhausted.</p>
              <a href="#walkthrough"><span aria-hidden="true">▶</span> Watch the real test</a>
              <small>OpenCode · Live recording</small>
            </div>
            <HiwTrace />
          </div>
          <nav className={"routing-navigator"} aria-label="Explore how it works">
            <span>Explore the details</span>
            <ul>{CONTENTS.map(c => <li key={c.href}><a href={c.href}>{c.label}</a></li>)}</ul>
          </nav>
        </section>

        <div className="room-mist hiw-room">
          <Curve color="#EFEAF8" />
          <section id="walkthrough" className="wrap hiw-section" aria-labelledby="walkthrough-h">
            <div className="hiw-head">
              <h2 id="walkthrough-h">The recorded test, step by step</h2>
              <p>
                Each step in the video says what is being done, why, and what should happen, then
                shows the result. As it plays, a card pops up beside it with that step written out
                and what the gateway was doing underneath.
              </p>
            </div>
            <ProofStudy />
          </section>
        </div>

        <section className="room-paper hiw-room">
          <div id="messages" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>Both requests, message by message</h2>
              <p>
                What actually went over the wire. OpenCode only ever talks to the gateway on your
                computer; the gateway talks to the providers.
              </p>
            </div>
            <SequenceDiagram />
          </div>

          <div id="order" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>How the chain gets reordered</h2>
              <p>
                Why the second request skipped Groq without anyone touching a setting: before every
                request, the gateway sorts the chain by how each key has been doing.
              </p>
            </div>
            <ChainOrderDiagram />
          </div>
        </section>

        <Curve color="#17143A" />
        <section className="room-ink hiw-room">
          <div id="inside" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>Inside one request</h2>
              <p>
                The eight checks every request passes through on your computer, in order, and the answer
                you get when one of them stops it.
              </p>
            </div>
            <LifecycleDiagram />
          </div>

          <div id="failures" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>What each failure does</h2>
              <p>
                The gateway reads the provider’s answer and decides what it means for that key. The
                request itself always moves on.
              </p>
            </div>
            <FailureTable />
          </div>
        </section>

        <div className="room-mist hiw-room">
          <Curve color="#EFEAF8" />
          <section id="records" className="wrap hiw-section" aria-labelledby="records-h">
            <div className="hiw-head">
              <h2 id="records-h">What gets recorded</h2>
              <p>
                Three places show what happened, so you never have to take the agent’s word for it.
                None of them ever holds a secret.
              </p>
            </div>
            <div className="hiw-records">
              <article>
                <h3>The response headers</h3>
                <p>Sent back to the agent with every answer. The provider header names whichever key answered.</p>
                <pre className="hiw-code">
                  <code>{`x-infinitykeys-provider: <provider>
x-infinitykeys-attempts: 2`}</code>
                </pre>
                <p className="hiw-note">
                  Attempts counts the keys tried, including the one that answered. Unique and
                  network keys see these two headers but never the provider’s account headers or
                  your key names.
                </p>
              </article>
              <article>
                <h3>The gateway log</h3>
                <p>In Diagnostics, newest first. These are the two requests from the recording.</p>
                <pre className="hiw-code">
                  <code>{`served  Coarena
  attempts: none

failover_served  Coarena
  tried: Groq (revoked demo key)
  status: 401`}</code>
                </pre>
                <p className="hiw-note">
                  Each entry keeps key names, providers and status codes. If every key fails, the
                  entry is <span className="mono">all_failed</span> with the full attempt list.
                </p>
              </article>
              <article>
                <h3>The key’s status</h3>
                <p>On the key’s row in the vault, until you act on it.</p>
                <pre className="hiw-code">
                  <code>{`Groq (revoked demo key)
  Invalid
  Rejected during a gateway request
  Get a new Groq key ↗   Swap`}</code>
                </pre>
                <p className="hiw-note">
                  Nothing is deleted for you. If the key works again later, the gateway marks it
                  Valid on its own.
                </p>
              </article>
            </div>
          </section>
        </div>

        <section className="room-paper hiw-room">
          <div id="big-picture" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>The big picture</h2>
              <p>
                The same diagrams as the GitHub README: where the gateway sits, how failover works
                in general, and what protects the keys at rest.
              </p>
            </div>
            <div className="diagram-stack hiw-diagrams">
              <ProcessDiagram
                tag="Architecture"
                title="How InfinityKeys fits together"
                summary="Agents send requests to one local gateway with an ik- key. The gateway decrypts the real provider key in memory from vault.enc and your local keystore, and swaps it in on the way out."
                src="/diagrams/architecture.svg"
                alt="Diagram: Claude Code, Cursor, Hermes, and the Tailscale phone dashboard connect to the local InfinityKeys gateway on port 8790, which reads vault.enc via your local keystore and forwards requests with real provider keys."
                width={1200}
                height={820}
                variant="paper"
              />
              <ProcessDiagram
                tag="Request failover"
                title="Failover inside one request"
                summary="The general case of the recording: one key out of credits, the next rate-limited, the third answers. The agent sends once and receives once."
                src="/diagrams/failover.svg"
                alt="Diagram: an agent sends one request; Key 1 (Groq) returns 402 and parks for 10 minutes, Key 2 (OpenRouter) returns 429 and cools down, and Key 3 (Cerebras) returns 200 OK without the agent retrying."
                width={1200}
                height={600}
                variant="paper"
              />
              <ProcessDiagram
                tag="Security"
                title="What protects the keys"
                summary="From the per-agent keys an agent holds, down through the gateway and the encrypted vault file, to the data key in the macOS Keychain or local key file."
                src="/diagrams/security-layers.svg"
                alt="Diagram: five security layers from top to bottom — 1. Agent ik- keys, 2. Allow or Deny approval dialog, 3. Touch ID or passcode lock, 4. AES-256-GCM encrypted vault.enc, and 5. macOS Keychain or local key file."
                width={1200}
                height={910}
                variant="paper"
              />
            </div>
          </div>

          <div id="try" className="wrap hiw-section">
            <div className="hiw-head">
              <h2>Try it with your own agent</h2>
              <p>
                The recording used a throwaway vault on its own port. On your computer the gateway is at{" "}
                <span className="mono">127.0.0.1:8790</span>. This is the whole OpenCode setup; any
                agent that speaks the OpenAI API works the same way.
              </p>
            </div>
            <div className="hiw-try">
              <article>
                <h3>
                  <span className="mono">opencode.json</span>
                </h3>
                <pre className="hiw-code">
                  <code>{`{
  "provider": {
    "infinitykeys": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "InfinityKeys",
      "options": {
        "baseURL": "http://127.0.0.1:8790/v1",
        "apiKey": "{env:INFINITYKEYS_KEY}"
      },
      "models": { "auto": {} }
    }
  },
  "model": "infinitykeys/auto"
}`}</code>
                </pre>
              </article>
              <article>
                <h3>Or straight from a terminal</h3>
                <pre className="hiw-code">
                  <code>{`curl -s http://127.0.0.1:8790/v1/chat/completions \\
  -H "Authorization: Bearer $INFINITYKEYS_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"auto","messages":[
        {"role":"user","content":"Hello"}]}' \\
  -D - | grep -i x-infinitykeys`}</code>
                </pre>
                <p className="hiw-note">
                  Copy the universal key from InfinityKeys → Universal Key into{" "}
                  <span className="mono">INFINITYKEYS_KEY</span>. The last line prints which provider
                  answered and how many keys it took.
                </p>
              </article>
            </div>

            <aside className="hiw-limits" aria-labelledby="limits-h">
              <h3 id="limits-h">What this test does not show</h3>
              <ul>
                <li>
                  Free-tier keys only. Paid keys fail over the same way, but they weren’t in this
                  recording.
                </li>
                <li>
                  The first answer says “trained by OpenAI” because it names the model Coarena served
                  by default, not InfinityKeys.
                </li>
                <li>
                  One dead key. Out-of-credit and rate-limited keys follow the rules in the failure
                  table above but weren’t recorded here.
                </li>
              </ul>
            </aside>

            <div className="about-cta-bar hiw-cta">
              <div>
                <h3>Run the same test on your own keys.</h3>
                <p>Get the desktop app, or read the gateway code yourself.</p>
              </div>
              <div className="actions">
                <Link className="button" href="/download">
                  Download
                </Link>
                <a
                  className="button button-quiet"
                  href="https://github.com/jacobcowanr/InfinityKeys/blob/main/src/core/gateway.js"
                  rel="noreferrer"
                >
                  Read gateway.js
                </a>
              </div>
            </div>
          </div>
        </section>
        <Curve color="#ffffff" />
      </main>
      <SiteFooter />
    </>
  );
}
