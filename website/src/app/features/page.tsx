import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { Curve } from "@/components/curve";
import { ProductPageHero } from "@/components/product-page-hero";
import {
  FailoverDiagram,
  McpDiagram,
  MonitorDiagram,
  ProvidersDiagram,
  TailscaleDiagram,
  VaultDiagram,
} from "@/components/feature-diagrams";
import { IsoDefs } from "@/components/iso";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { ThemeGallery } from "@/components/theme-gallery";
import { WindowFrame } from "@/components/window-frame";

export const metadata = publicMetadata("/features",
  "AI Gateway and API Key Vault Features",
  "Explore provider failover, model routing, encrypted key storage, scoped agent access, MCP, Tailscale, and local Ollama in InfinityKeys.",
);

const shot = { width: 1440, height: 900 };

const CONTENTS = [
  { href: "#failover", label: "Failover", note: "One request survives a dead or empty key" },
  { href: "#vault", label: "The vault", note: "Encrypted keys, health checks, swap in place" },
  { href: "#monitor", label: "Agent Monitor", note: "Status reports without handing over a secret" },
  { href: "#mcp", label: "MCP server", note: "Asks before an agent gets a raw key" },
  { href: "#themes", label: "Themes", note: "13 looks, including one that follows your OS" },
  { href: "#tailscale", label: "Tailscale access", note: "Your gateway from a phone, VM or Pi" },
  { href: "#free-providers", label: "Free providers", note: "Preview public listings without enabling routing" },
];

export default function FeaturesPage() {
  return (
    <>
      <SiteHeader current="features" />
      <main id="content" className="page-main">
        <IsoDefs />
        <ProductPageHero
          variant="features"
          eyebrow="Inside InfinityKeys"
          title="The pieces behind every request."
          description="An encrypted vault, a gateway that keeps a request alive, and the tools to connect your agents. All in the desktop app."
          sections={CONTENTS}
          navigatorId="feat-index-h"
        >
          <p>Every screenshot uses demo keys marked FAKE.</p>
        </ProductPageHero>

        <nav className="wrap actions discovery-feature-nav" aria-label="Explore feature guides">
          <Link href="/ai-api-gateway" className="button button-quiet">AI API gateway</Link>
          <Link href="/api-key-vault" className="button button-quiet">API key vault</Link>
          <Link href="/local-ai" className="button button-quiet">Local and offline AI</Link>
        </nav>
        <section className="wrap release-guide" id="current-release" aria-labelledby="current-release-h">
          <h2 id="current-release-h">New in 0.3.8</h2>
          <div className="release-grid">
            <div className="release-card"><h3>Nous Portal in the fallback chain</h3><p>Nous Portal (Hermes) keys can now join the chain and serve requests. Nous bills pay-as-you-go, so each request it serves spends your Nous credits.</p><Link href="/whats-new#nous">Read the details</Link></div>
            <div className="release-card"><h3>Edit a saved key</h3><p>Swap a key that failed for a new one, or load the saved key to fix a typo, without deleting and re-adding it.</p><Link href="/whats-new#edit-keys">See what changed</Link></div>
            <div className="release-card"><h3>Windows Hello and the system tray</h3><p>Unlock and approve sensitive actions with Windows Hello. Keep the gateway running when you close the app window.</p><Link href="/security#windows-hello">How the lock works</Link></div>
            <div className="release-card"><h3>Local models and hosted catalogs</h3><p>See which installed Ollama models support tools or vision, and caption images locally. Preview free hosted listings without adding routes.</p><Link href="/quick-start#local-ollama">Explore local models</Link></div>
          </div>
          <p className="release-teaser"><Link href="/whats-new">See the full release guide and platform comparison</Link></p>
        </section>
        <Curve color="#17143A" />
        <section id="failover" className="room-ink page-hero" aria-label="Failover">
          <div className="wrap ink-layout page-hero-body">
            <div>
              <h2>One request that doesn’t die.</h2>
              <p>
                An agent used to die when Groq answered 429, or when a balance hit zero mid-session.
                The gateway on your computer, <span className="mono keep">127.0.0.1:8790</span>, holds the
                request and walks the fallback chain. The agent only has an{" "}
                <span className="mono">ik-</span> key. It never receives the provider key.{" "}
                <Link href="/how-it-works">See it step by step</Link>.
              </p>
            </div>
            <ol className="ink-beats">
              <li>
                <strong>The call uses ik-.</strong>
                Not <span className="mono">sk-</span>, not <span className="mono">gsk_</span>. Those
                stay in the vault file.
              </li>
              <li>
                <strong>The file is useless on its own.</strong>
                <span className="mono">~/.infinitykeys/vault.enc</span> is AES-256-GCM. The data key
                is a Keychain item on macOS and a 0600 key file on Windows and Linux. It is not bound
                to the app. Anything running as you can read
                it, unless you turn on the passphrase.
              </li>
              <li>
                <strong>402, 429, and a dead provider stay in the same request.</strong>
                The empty key is parked. The next one answers. A bad request still tries the chain,
                then returns the last provider’s error if every key fails.
              </li>
            </ol>
          </div>
          <div className="wrap">
            <FailoverDiagram />
          </div>
        </section>

        <div id="vault" className="room-mist feat-first">
          <Curve color="#EFEAF8" />
          <div className="wrap">
            <div className="vault-layout">
              <WindowFrame
                src="/media/vault.webp"
                alt="InfinityKeys desktop vault: eight demo keys, their health checks, the two that need a swap, and the lock, in one window. No real API keys."
                title="Vault"
                width={shot.width}
                height={shot.height}
                sizes="(max-width: 860px) 100vw, 820px"
              />
              <div className="vault-copy">
                <h2>Every key, its health, and the lock, in one window.</h2>
                <p>
                  Check all asks each provider and marks what answered, what is out of credit, and what
                  is rate-limited. A parked key drops out of the chain and the next one answers. Swap
                  opens that provider’s key page and watches the clipboard only while the box is open.
                </p>
              </div>
            </div>
          </div>
          <div className="wrap">
            <VaultDiagram />
          </div>
        </div>

        <Curve color="#FFFFFF" />
        <section id="monitor" className="feat-band band-paper" aria-label="Agent Monitor">
          <div className="wrap monitor-layout">
            <WindowFrame
              src="/media/agent-monitor.webp"
              alt="Agent Monitor ready to review a secret-free snapshot. Demo keys are marked FAKE."
              title="Agent Monitor"
              width={shot.width}
              height={shot.height}
              sizes="(max-width: 860px) 100vw, 760px"
            />
            <div className="monitor-copy">
              <h2>I don’t hand an agent the vault so it can write a status report.</h2>
              <p>
                Monitor sends health, the chain, usage, and reminders. No secret. It can go through
                the universal key, or through Claude Code, Codex, Hermes, or Grok if that CLI is
                already signed in on your computer. I check that the login file exists. I don’t read the
                token.
              </p>
            </div>
          </div>
          <div className="wrap">
            <MonitorDiagram />
          </div>
        </section>

        <Curve color="#E3F3EE" />
        <section id="mcp" className="feat-band band-mint" aria-label="MCP server">
          <div className="wrap mcp-layout">
            <div>
              <h2>The MCP server stays up when the window is closed.</h2>
              <p>
                <span className="mono">get_secret</span> asks on your computer. No answer in 60 seconds is
                a no. Writes — a new key, an import, a chain change — ask too, unless you set the
                mode to on.
              </p>
              <div className="mcp-stage">
                <WindowFrame
                  className="mcp-frame"
                  src="/media/connect-crop.webp"
                  alt="Agents and MCP: ask-every-time approval for raw secrets, and one-command setup for Claude Code, Cursor, and Hermes. The universal key is not shown."
                  title="Agents and MCP"
                  width={1142}
                  height={636}
                  sizes="(max-width: 860px) 100vw, 680px"
                />
                <span className="mcp-chip">
                  <i aria-hidden="true" />
                  get_secret · Ask every time
                </span>
              </div>
            </div>
          </div>
          <div className="wrap">
            <McpDiagram />
          </div>
        </section>

        <Curve color="#FFFFFF" />
        <section id="themes" className="feat-band band-paper" aria-label="Themes">
          <div className="wrap gallery-block">
            <h2>13 themes to choose from, to match your personality.</h2>
            <p className="gallery-intro">
              System follows your OS, so it has no picture of its own: light mode, Light; dark mode,
              Dark. The other twelve are choices. Pick one.
            </p>
            <ThemeGallery />
          </div>
        </section>

        <Curve color="#E2ECFB" />
        <section id="tailscale" className="feat-band band-sky" aria-label="Tailscale access">
          <div className="wrap tailscale-layout">
            <div className="tailscale-copy">
              <span className="tailscale-pill">Built-in Tailscale</span>
              <h2>Your local vault, reachable across your tailnet.</h2>
              <p>
                Turn on opt-in Network &amp; Tailscale access to bind the gateway to your{" "}
                <span className="mono">100.64.0.0/10</span> Tailscale address and MagicDNS name—so
                VMs, a Raspberry Pi, or another machine can share your failover chain without
                copying a single provider key off your computer.
              </p>
              <Link className="button setup-link" href="/tailscale-setup">
                Set up Tailscale, step by step
              </Link>
            </div>
            <div className="tailscale-cards">
              <article className="tailscale-card">
                <span className="tailscale-tag">Remote Gateway</span>
                <h3>Separate network &amp; agent keys</h3>
                <p>
                  Point remote devices at{" "}
                  <span className="mono">http://&lt;tailscale-ip&gt;:8790/v1</span> using a
                  dedicated network access key or a budgeted unique key. The universal key is
                  always refused remotely, and browser origins are blocked.
                </p>
              </article>
              <article className="tailscale-card">
                <span className="tailscale-tag">Phone Dashboard</span>
                <h3>QR-paired mobile control on :8790/ui</h3>
                <p>
                  Open <span className="mono">http://&lt;tailscale-ip&gt;:8790/ui</span> on your
                  phone (Add to Home Screen ready) to check key health, inspect gateway logs, toggle
                  chain entries, or paste new keys. Raw secrets stay masked.
                </p>
              </article>
            </div>
          </div>
          <div className="wrap">
            <TailscaleDiagram />
          </div>
        </section>

        <Curve color="#FCF1DC" />
        <section id="free-providers" className="feat-band band-amber" aria-label="Free providers">
          <div className="wrap providers-layout">
            <div>
              <h2>Free providers, with the doubtful ones labelled.</h2>
              <p>
                Eighty-one were in the list when I last shipped it. Free tiers move. Some entries
                are small resellers, and the app marks those unverified before a prompt goes through
                them. Insert only fills the add-key form. Nothing is saved until you say so.
              </p>
            </div>
            <WindowFrame
              className="bleed"
              src="/media/providers.webp"
              alt="Free providers directory, with a signup link and an Insert button for each provider."
              title="Free providers"
              width={shot.width}
              height={shot.height}
              sizes="(max-width: 860px) 100vw, 920px"
            />
          </div>
          <div className="wrap">
            <ProvidersDiagram />
          </div>

          <div className="wrap">
            <div className="about-cta-bar page-cta">
              <div>
                <h3>Next: what protects the keys.</h3>
                <p>The five defense-in-depth layers around your vault and its documented threat boundaries.</p>
              </div>
              <div className="actions">
                <Link className="button" href="/security">
                  Read Security
                </Link>
                <Link className="button button-quiet" href="/download">
                  Download
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
