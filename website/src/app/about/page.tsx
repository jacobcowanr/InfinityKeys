import { publicMetadata } from "@/lib/seo";
import Image from "next/image";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { WaysToUse } from "@/components/ways-to-use";
import { AboutFeedback } from "@/components/about-feedback";

export const metadata = publicMetadata("/about",
  "About InfinityKeys",
  "Why InfinityKeys was built: keep AI provider keys local, reuse one gateway endpoint, and know which provider answered. Open source under the MIT license.",
);

function Curve({ color }: { color: string }) {
  return (
    <svg className="curve" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
      <path
        d="M0 90V46C180 78 340 8 560 22C820 38 980 86 1200 48C1320 28 1388 18 1440 26V90Z"
        fill={color}
      />
    </svg>
  );
}

const CONTACTS = [
  {
    address: "support@infinitykeys.app",
    subject: "InfinityKeys problem",
    use: "Something broken, an install that won’t open, a key that won’t check",
  },
  {
    address: "contact@infinitykeys.app",
    subject: "InfinityKeys question",
    use: "Questions, feedback, or anything else",
  },
];

const QUESTIONS = [
  {
    tag: "Platforms",
    q: "Is there a Windows or Linux build?",
    a: "Yes. The download page has a Windows installer and portable .zip, and Linux AppImage and .deb packages, each for x64 and Arm64, published on GitHub releases next to the macOS (Apple Silicon) build. On Windows and Linux, the vault’s data key is stored in a local 0600 key file with optional passphrase wrapping, and you can also use the web vault in any browser.",
  },
  {
    tag: "macOS Gatekeeper",
    q: "Why does macOS say the app is damaged?",
    a: "Current Mac builds aren’t signed with an Apple Developer certificate yet, so Gatekeeper flags them on first launch. Move InfinityKeys to Applications, open System Settings → Privacy & Security and click Open Anyway, or run the quarantine command listed on the download page.",
  },
  {
    tag: "Security",
    q: "Can you reset a forgotten passphrase?",
    a: "No. Passphrases are never sent to a server, so nobody can reset one for you. In the desktop app, make a Recovery Backup (Settings → Recovery Backup) before you turn the passphrase on. The web vault has no recovery: if you forget its passphrase, its keys are gone, so keep your desktop copy.",
  },
  {
    tag: "Sync",
    q: "Does the web vault sync with the desktop app?",
    a: (
      <>
        Not automatically—they’re separate vaults. To copy keys from the desktop app into the web vault, import an encrypted{" "}
        <span className="mono">.ikexport.json</span> file. Your export password stays in your
        browser, and cloud credentials are left out.
      </>
    ),
  },
  {
    tag: "Open source",
    q: "Is the source public?",
    a: (
      <>
        Yes—the desktop app is public and MIT-licensed at{" "}
        <a href="https://github.com/jacobcowanr/InfinityKeys" rel="noreferrer">
          github.com/jacobcowanr/InfinityKeys
        </a>
        . You can inspect the code or clone the repo and run it locally with{" "}
        <span className="mono">npm ci &amp;&amp; npm start</span>.
      </>
    ),
  },
  {
    tag: "Gateway & Tailscale",
    q: "How do the universal key and Tailscale access work?",
    a: (
      <>
        Local agents on your computer use an <span className="mono">ik-</span> universal key against{" "}
        <span className="mono">127.0.0.1:8790</span>. Turn on built-in Tailscale access to bind the
        gateway to your <span className="mono">100.64.0.0/10</span> address for VMs, a Pi, or the
        QR-paired phone dashboard at <span className="mono">:8790/ui</span>—with a separate network
        access key and masked secrets.
      </>
    ),
  },
];

export default function AboutPage() {
  return (
    <>
      <SiteHeader current="about" />
      <main id="content" className="about-main">
        <section className="room-paper">
          <div className="wrap about-hero">
            <div className="about-hero-copy">
              <h1>Built for builders and small teams, not procurement.</h1>
              <div className="about-story">
                <p>
                  I’m Jacob, and I made InfinityKeys because I kept doing the same bad thing with my
                  API keys—stuffing them into a password manager that wasn’t built for them, or
                  leaving them in an unprotected document anyone who opened it could read.
                </p>
                <p>
                  Everything else I found was built strictly for businesses: high per-seat prices
                  and dashboards designed for a procurement team. So I built a local-first API key
                  manager around how developers actually run keys and agents—with everything in one
                  place, including scoped keys so you can share access with teammates under clear
                  provider, model, and budget limits.
                </p>
              </div>
              <div className="actions">
                <Link className="button" href="/download">
                  Download
                </Link>
                <Link className="button button-quiet" href="/vault">
                  Open the web vault
                </Link>
              </div>
              <WaysToUse />
            </div>

            <div className="about-photo-frame">
              <Image
                src="/media/about-hero.webp"
                alt="3D glowing glass InfinityKeys mark powered by an electric cyan and violet energy loop."
                width={1200}
                height={896}
                sizes="(max-width: 860px) 100vw, 540px"
                priority
              />
            </div>
          </div>
        </section>

        <Curve color="#17143A" />
        <section className="room-ink about-ink">
          <div className="wrap about-ink-grid">
            <div className="about-visual-col">
              <div className="about-mark-card">
                <Image
                  src="/media/usage.webp"
                  alt="InfinityKeys desktop Usage view showing gateway token and cost tracking, usage caps, and response cache controls."
                  width={1016}
                  height={668}
                  sizes="(max-width: 860px) 100vw, 540px"
                />
              </div>
              <dl className="about-stats">
                <div>
                  <dt>Desktop app</dt>
                  <dd>Encrypted vault + local gateway on macOS, Windows and Linux</dd>
                </div>
                <div>
                  <dt>Tailscale</dt>
                  <dd>Built-in tailnet gateway &amp; phone dashboard</dd>
                </div>
                <div>
                  <dt>Web vault</dt>
                  <dd>Browser-encrypted fallback on any OS</dd>
                </div>
              </dl>
            </div>

            <div className="about-principles">
              <h2>One rule: your raw keys stay yours.</h2>
              <p>
                InfinityKeys exists so you can run agents, switch providers, and reach your vault
                across your Tailscale devices without copying secrets onto every machine.
              </p>
              <ol className="ink-beats">
                <li>
                  <strong>Agents see one local key.</strong>
                  Give Claude Code, Codex, OpenCode, or Hermes a single{" "}
                  <span className="mono">ik-</span> token instead of pasting raw provider secrets.
                  Cursor can’t reach a local address, so it uses the MCP server instead.
                </li>
                <li>
                  <strong>Built-in Tailscale for VMs &amp; your phone.</strong>
                  Share your fallback chain across tailnet nodes via MagicDNS or manage vault health
                  from the masked mobile dashboard—while raw keys stay on your computer.
                </li>
                <li>
                  <strong>No enterprise hoops.</strong>
                  No team seats required, no billing gatekeeping, and zero server-side passphrase
                  resets—make a Recovery Backup before you set a passphrase.
                </li>
              </ol>
            </div>
          </div>
        </section>

        <div className="room-mist about-qa">
          <Curve color="#EFEAF8" />
          <div className="wrap">
            <div className="about-qa-head">
              <h2>Frequently asked questions</h2>
              <p>Straight answers on platforms, Tailscale access, macOS Gatekeeper, and backups.</p>
            </div>

            <div className="about-qa-grid">
              {QUESTIONS.map((item) => (
                <article className="about-qa-card" key={item.q}>
                  <span className="about-qa-tag">{item.tag}</span>
                  <h3>{item.q}</h3>
                  <p>{item.a}</p>
                </article>
              ))}
            </div>

            <section id="contact" className="about-contact" aria-labelledby="contact-h">
              <div className="about-contact-copy">
                <h2 id="contact-h">Still stuck? Email me.</h2>
                <p>
                  I read these myself. Tell me your OS and InfinityKeys version, what you did, and the
                  exact error text. Never send an API key, your passphrase, or your vault file.
                </p>
                <p className="about-contact-fine">
                  Security issue? Report it privately through{" "}
                  <a
                    href="https://github.com/jacobcowanr/InfinityKeys/security/advisories/new"
                    rel="noreferrer"
                  >
                    GitHub Security Advisories
                  </a>{" "}
                  instead.
                </p>
              </div>
              <ul className="about-contact-list">
                {CONTACTS.map((c) => (
                  <li key={c.address}>
                    <a href={`mailto:${c.address}?subject=${encodeURIComponent(c.subject)}`}>{c.address}</a>
                    <span>{c.use}</span>
                  </li>
                ))}
              </ul>
            </section>

            <AboutFeedback />

            <div className="about-cta-bar">
              <div>
                <h3>Ready to stop pasting keys into every agent?</h3>
                <p>Grab the desktop build or spin up an encrypted vault right in your browser.</p>
              </div>
              <div className="actions">
                <Link className="button" href="/download">
                  Download
                </Link>
                <Link className="button button-quiet" href="/vault">
                  Open the web vault
                </Link>
              </div>
            </div>
          </div>
        </div>

        <Curve color="#ffffff" />
      </main>
      <SiteFooter />
    </>
  );
}
