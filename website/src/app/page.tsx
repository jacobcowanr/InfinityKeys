import Image from "next/image";
import "@/components/brand-banner.css";
import Link from "next/link";
import { discordInviteUrl } from "@/lib/site";
import { publicMetadata, softwareSchema } from "@/lib/seo";
import { CommercialPlayer } from "@/components/commercial-player";
import { Curve } from "@/components/curve";
import { HeroFailover } from "@/components/hero-failover";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { StarButton } from "@/components/star-button";
import { WaysToUse } from "@/components/ways-to-use";

export const metadata = publicMetadata("/",
  "Local AI API Gateway and Encrypted Key Vault",
  "Use one local API key across AI tools. InfinityKeys keeps provider keys in an encrypted vault and fails over to a compatible provider when a request fails.",
);

const EXPLORE = [
  { href: "/ai-api-gateway", title: "AI API gateway", text: "Route requests through one local endpoint and fail over to another provider without reconfiguring your tools." },
  { href: "/api-key-vault", title: "Encrypted API key vault", text: "Keep credentials in one place, check key health, and give each agent only the access it needs." },
  { href: "/local-ai", title: "Local and offline AI", text: "Use installed Ollama models for private workflows, caption images locally, and see which offline media tools run on your computer." },
  {
    href: "/how-it-works",
    title: "How it works",
    text: "Follow one request through the gateway, message by message, with the recorded test beside it.",
  },
  {
    href: "/features",
    title: "Features",
    text: "Failover, local Ollama models, scoped keys, Tailscale and the desktop vault.",
  },
  {
    href: "/security",
    title: "Security",
    text: "Five defense-in-depth layers, ARTEX penetration testing, and clear threat boundaries.",
  },
];

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareSchema).replace(/</g, "\\u003c") }} />
      <SiteHeader />
      <main id="content" tabIndex={-1}>
        <div className="wrap hero">
          <h1 className="hero-title">
            An AI gateway that keeps requests moving.
          </h1>
          <div className="hero-art">
            <HeroFailover />
          </div>
          <div className="hero-body">
            <p className="lede">
              Point your AI tools at one local API key. If a provider fails, InfinityKeys tries the next compatible key.
              Your provider keys stay in an encrypted vault on your computer.
            </p>
            <div className="actions">
              <Link className="button" href="/download">
                Download InfinityKeys
              </Link>
              <Link className="button walkthrough-button" href="/how-it-works#walkthrough">
                <span className="walkthrough-play" aria-hidden="true" />
                Watch failover happen
              </Link>
              <StarButton />
            </div>
            <p className="discovery-trust">Free app (MIT) · Mac, Windows, and Linux · Provider APIs &amp; GPU servers bill your own accounts</p>
            <p className="release-teaser"><Link href="/whats-new">New in 0.3.11:</Link> Three universal keys, GPU server start and stop, key cards, vault tabs, one Activity section, and the Onyx theme.</p>
            <WaysToUse />
            <Link className="hero-pill" href="/security#artex">
              <span className="hero-pill-dot" aria-hidden="true" />
              Read the security boundaries
            </Link>
            <p className="fine">
              Unsigned builds. The download page has the first-launch notes.
            </p>
          </div>
        </div>

        <Curve color="#DBE5FF" />
        <section id="walkthrough" className="demo-room">
          <div className="wrap demo-section">
          <div className="demo-head">
            <div>
              <h2>See InfinityKeys on Mac, Windows, phone, and web.</h2>
            </div>
            <p>
              Start with the overview: the vault, failover caught on a real recording, and the
              cross-platform downloads. Or pick the Windows &amp; Linux tour, Hermes Agent running
              on the universal key, or the full walkthrough with every theme and the{" "}
              <Link href="/vault">web vault</Link>.
            </p>
          </div>
          <CommercialPlayer />
          </div>
        </section>

        <Curve color="#17143A" />
        <section id="proof" className="room-ink proof-band" aria-labelledby="proof-h">
          <div className="wrap proof-teaser">
            <div className="proof-head">
              <h2 id="proof-h">The universal key at work.</h2>
              <p>
                We gave OpenCode one <span className="mono">ik-</span> key and put a revoked Groq key
                first in its chain. The 401 never reached the agent. The 72-second recording, with
                every step taken apart, is on How it works.
              </p>
              <Link className="button proof-cta" href="/how-it-works#walkthrough">
                Watch the recorded test
              </Link>
            </div>
            <Link
              className="proof-card"
              href="/how-it-works#walkthrough"
              aria-label="Recorded live, How it works: watch the 1 minute 12 second recorded test"
            >
              <Image
                src="/media/proof-poster.webp"
                alt=""
                width={1280}
                height={720}
                sizes="(max-width: 860px) 100vw, 620px"
              />
              <span className="proof-card-play" aria-hidden="true" />
              <span className="proof-card-meta">
                Recorded live · <strong>How it works</strong>
              </span>
            </Link>
          </div>
        </section>

        <div className="room-mist explore-band">
          <Curve color="#EFEAF8" />
          <nav className="wrap explore" aria-labelledby="explore-h">
            <h2 id="explore-h">Find the workflow you need.</h2>
            <ul className="explore-grid">
              {EXPLORE.map((item) => (
                <li key={item.href}>
                  <Link className="explore-card" href={item.href}>
                    <span className="explore-title">{item.title}</span>
                    <span className="explore-text">{item.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <Curve color="#17143A" />
        <section className="room-ink closing-band" aria-labelledby="closing-h">
          <div className="wrap closing-inner">
            <div className={"brand-banner-art"}>
              <Image src="/media/banner-3d.webp" alt="InfinityKeys. One vault. One key. Every AI provider. A cyan and violet glass infinity mark across a star field." width={1376} height={768} sizes="(max-width: 860px) 100vw, 1120px" />
            </div>
            <h2 id="closing-h">Ready to keep your keys local?</h2>
            <p className="hiw-lede" style={{ textAlign: "center", margin: "12px auto 0" }}>
              Run the desktop app on macOS, Windows, or Linux—or use the separate browser-only
              web vault (no desktop sync).
            </p>
            <div className="actions closing-actions">
              <Link className="button" href="/download">
                Download
              </Link>
              <Link className="button button-quiet" href="/vault">
                Open the web vault
              </Link>
              <a className="button button-quiet" href={discordInviteUrl} rel="noreferrer">
                Join Discord
              </a>
              <StarButton />
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
