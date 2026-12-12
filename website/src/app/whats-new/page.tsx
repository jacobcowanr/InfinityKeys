import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

const release = "https://github.com/jacobcowanr/InfinityKeys/releases/tag/v0.3.11";
const video = "https://www.youtube-nocookie.com/embed/_5QWs4lS8U8";

export const metadata = publicMetadata("/whats-new",
  "What’s New in 0.3.11",
  "Three universal keys, GPU server start and stop, key cards, vault tabs, one Activity section, the Onyx theme, and a live demo of it all.",
);

const changes = [
  {
    id: "three-keys",
    title: "Three universal keys",
    body: "A switch at the top of Universal Key moves between keys 1, 2, and 3. Each has its own name, key, and fallback chain, and can be copied and rotated on its own. Keys 2 and 3 answer only from their own chain, and only from this computer.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "servers",
    title: "Start and stop your GPU server from InfinityKeys",
    body: "Link a Custom or RunPod key to its Thunder Compute or RunPod server, then use Start and Stop on that key. Idle servers stop themselves after 20 quiet minutes. Letting agents do the same is a switch you control, off by default.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "key-cards",
    title: "One full-width card per key",
    body: "The key name runs across the screen, notes, purpose and status sit underneath, and Check, Show, Copy, Edit and Delete line up at the bottom right. The health stripe moved to the card’s left edge.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "vault-tabs",
    title: "Everything files itself",
    body: "The Vault header carries tabs with counts: Regular keys, Uncensored keys, Web scrapers, Tokens, Secrets and SSH, then Providers and Leak Scan. Empty categories stay dimmed with no count, and the strip wraps on narrow windows.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "category",
    title: "File a key where you want it",
    body: "Add key and Edit have a Category choice. Automatic files by name, provider and tags as before; a hand-picked category always wins, and Automatic puts it back. Tokens stay classified by the app.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "activity",
    title: "One Activity section",
    body: "Keys Audit, Agent Monitor and Diagnostics share a single sidebar item with a three-tab bar. Every screen keeps its own heading, filters and loaders, deep links still land on the right tab, and the last-visited tab is remembered.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "providers",
    title: "Providers you use come first",
    body: "The Add key list puts providers that already have keys in your vault at the top of each group, alphabetically, with the unused rest after them. The Providers page groups everything into Model providers and API providers.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "onyx",
    title: "New theme: Onyx",
    body: "Warm charcoal, ivory text, and a brushed-copper accent, with the same WCAG AA contrast check as every other theme. Settings → Appearance picks it; the preview is bundled with the app.",
    href: "/download",
    link: "Get the latest version",
  },
  {
    id: "update-glow",
    title: "A blue glow when an update is waiting",
    body: "While a newer release is on GitHub and not dismissed, the Settings gear carries a glowing blue dot and the Open downloads button in Settings → General pulses blue.",
    href: "/download",
    link: "Get the latest version",
  },
  {
    id: "mcp",
    title: "Connect more agents by copy and paste",
    body: "Agents & MCP now offers copy-ready MCP setup for Codex CLI, OpenCode, Gemini CLI, Grok Build, DeepSeek Harness, Antigravity and ZCode, each in that client’s own config format — and says plainly that Grok chat and Grok Bot connector forms need a public HTTPS MCP URL, which the local server can’t provide.",
    href: "/quick-start",
    link: "Connect an agent",
  },
] as const;

const capabilities = [
  ["Vault, gateway, provider catalog, and local Ollama tools", "Yes", "Yes", "Yes"],
  ["Three universal keys, one per chain", "Yes", "Yes", "Yes"],
  ["GPU server Start / Stop from a key", "Yes", "Yes", "Yes"],
  ["Native app lock", "Touch ID when available", "Windows Hello on Windows 11", "App passcode"],
  ["Local system-voice WAV", "Yes", "Yes", "Not available"],
  ["Offline OCR, image labels, short video text, and Whisper audio transcription", "Yes", "Not available", "Not available"],
  ["Desktop downloads", "Apple Silicon", "x64 and Arm64", "x64 and Arm64"],
];

export default function WhatsNewPage() {
  return (
    <>
      <SiteHeader />
      <main id="content" className="page-main">
        <div className="wrap quick-start release-page">
          <p className="eyebrow">GitHub desktop release · 0.3.11</p>
          <h1>What’s new in InfinityKeys</h1>
          <p className="lede">
            Three universal keys, GPU server start and stop, key cards, vault tabs, one Activity section, and the Onyx theme — shown live in the 90-second demo below.
            GitHub releases and Microsoft Store packages ship on separate schedules. The InfinityKeys app is free (MIT); hosted APIs and linked GPU servers bill your own provider accounts.
            Highlights from 0.3.9 and 0.3.10 are still on <a href="https://github.com/jacobcowanr/InfinityKeys/releases">GitHub</a>.
          </p>
          <div className="actions release-actions">
            <Link href="/download" className="button">Download InfinityKeys</Link>
            <a href={release} className="button button-quiet">GitHub release notes</a>
          </div>
          <section className="release-card" id="video" aria-label="0.3.11 demo video">
            <div className="video-embed">
              <iframe
                src={video}
                title="InfinityKeys 0.3.11 Demo | Three Universal Keys and Live Failover"
                allow="accelerometer; clipboard-write; encrypted-media; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            </div>
          </section>
          <div className="release-grid" aria-label="Highlights">
            {changes.map((change) => (
              <section className="release-card" key={change.id} id={change.id}>
                <h2>{change.title}</h2>
                <p>{change.body}</p>
                <Link href={change.href}>{change.link}</Link>
              </section>
            ))}
          </div>
          <section id="platforms" className="release-platforms" aria-labelledby="platform-heading">
            <h2 id="platform-heading">What runs on your computer?</h2>
            <div className="release-table-scroll" tabIndex={0} role="region" aria-label="Desktop platform comparison">
              <table className="release-table">
                <caption className="sr-only">InfinityKeys 0.3.11 support by desktop platform</caption>
                <thead><tr><th scope="col">Capability</th><th scope="col">macOS</th><th scope="col">Windows</th><th scope="col">Linux</th></tr></thead>
                <tbody>{capabilities.map(([feature, ...platforms]) => (
                  <tr key={feature}><th scope="row">{feature}</th>{platforms.map((value, i) => <td key={i}>{value}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
            <p className="fine">The browser vault is separate from the desktop vault. The phone dashboard connects to your desktop; it does not run a gateway on your phone.</p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
