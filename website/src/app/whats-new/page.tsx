import { publicMetadata } from "@/lib/seo";
import { omarchyReleaseUrl } from "@/lib/site";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

const release = "https://github.com/jacobcowanr/InfinityKeys/releases/tag/v0.3.9";

export const metadata = publicMetadata("/whats-new",
  "What’s New in 0.3.9",
  "See RunPod and cheaper server providers, Free, Cheap and Paid agent keys, new-version notices, vault recovery, and what each InfinityKeys platform supports.",
);

const changes = [
  {
    id: "server-providers",
    title: "RunPod and cheaper server providers",
    body: "The catalog now lists seven GPU server providers: RunPod, Vast.ai, Akash, SaladCloud, Thunder Compute, Hyperstack, and JarvisLabs. It also adds five low-cost chat providers: DeepInfra, CoreWeave, AkashML, Prime Intellect, and Crusoe. All are paid, so turn off Free only to see them.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "price-tiers",
    title: "Keep an agent on free or cheap models",
    body: "When you create a unique key, pick Free, Cheap, or Paid. A Free or Cheap key refuses models outside its tier, using InfinityKeys’ own price list. Custom stays the default and works as before. A tier isn’t a spending limit, so set a budget too if you need one.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "model-choice",
    title: "Choose a Smart routing model by price",
    body: "Choosing a provider loads its models, grouped by price with the newest first. Models with no known price are marked unknown instead of guessed.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "update-notices",
    title: "Know when a new version is out",
    body: "InfinityKeys checks GitHub for a new release at most once a day and shows a notice with a Download button. Nothing downloads by itself, and nothing about you or your vault is sent. You can turn the notice off in Settings.",
    href: "/download",
    link: "Get the latest version",
  },
  {
    id: "recovery",
    title: "Restore your vault on a new computer",
    body: "A fresh install can restore keys, stored credentials, and fallback order from an encrypted backup. You need both the backup file and its passphrase. A web vault login reset can’t decrypt a backup.",
    href: "/security#security-boundaries",
    link: "Read the security boundaries",
  },
  {
    id: "nous",
    title: "Nous Portal keys can join the fallback chain",
    body: "Nous Portal (Hermes) keys route to Nous’s OpenAI-compatible endpoint, with deepseek/deepseek-v4-flash as the default model. Nous bills pay-as-you-go, so every request it serves spends your Nous credits. Nous has no free way to verify a key, so the first request through the chain shows whether it works.",
    href: "/quick-start",
    link: "Make your first gateway request",
  },
  {
    id: "edit-keys",
    title: "Edit a saved key, and keep tokens apart from API keys",
    body: "Each row in Keys has an Edit button: swap a key that failed (invalid, out of credits) for a new one, or load the saved key to fix a typo. GitHub tokens (ghp_, github_pat_ and similar, or names like GITHUB_TOKEN_N8N) now sit under Tokens instead of API keys and never join the fallback chain. To route one to GitHub Models anyway, add it with “This is an API key”.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "opencode",
    title: "OpenCode (Zen) is easier to find",
    body: "The catalog lists it as OpenCode (Zen) and sends requests to OpenCode’s documented endpoint, with a key check and a default model. OpenCode’s free models work only inside OpenCode, so requests routed there use paid models. It isn’t a free provider, so turn off Free only to see it in the catalog.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "windows",
    title: "Windows feels more like the Mac app",
    body: "Windows Hello on Windows 11 replaces Touch ID for vault unlock and sensitive actions, including revealing protected keys or changing security settings. Set an InfinityKeys app passcode first; it stays available as a fallback. Closing the window keeps the gateway running in the tray. Settings can check for an update, but you still install it manually.",
    href: "/download#windows",
    link: "Windows download and setup",
  },
  {
    id: "agents",
    title: "Use one key with more coding agents",
    body: "Hermes Agent, OpenCode, Claude Code, Codex CLI, and Gemini CLI can connect to the local gateway. They use the provider API credentials in your vault, not chat app subscriptions. Model and tool support depend on the selected route.",
    href: "/quick-start",
    link: "Make your first gateway request",
  },
  {
    id: "local-models",
    title: "See what your local Ollama models can do",
    body: "Local Models shows installed Ollama models and indicates which support tools or vision. Caption a PNG or JPEG with an installed vision model without uploading it to a hosted provider. Optional local pipelines and fusion run only when explicitly requested, using installed models without hosted fallback.",
    href: "/quick-start#local-ollama",
    link: "Set up local inference",
  },
  {
    id: "providers",
    title: "Find providers and check free model listings",
    body: "Browse the provider picker A–Z. Store Nous Portal (Hermes) and OpenWhispr credentials in the vault without automatically adding them to chat routing. Preview publicly listed zero-priced OpenRouter and Nous models before choosing a route. Previewing doesn’t enable routing or verify private-account pricing, quotas, or billing. Core desktop screens also offer Spanish.",
    href: "/features#current-release",
    link: "See desktop features",
  },
  {
    id: "gateway",
    title: "More control over routing and prompt size",
    body: "Context-fit combos can pick a model with room for the request. Gateway guardrails can log, redact, or block by category, depending on what you enable. Prompt-budget tools can estimate token pressure and compare candidate edits locally; they don’t silently rewrite live prompts.",
    href: "/security#security-boundaries",
    link: "Read the security boundaries",
  },
  {
    id: "media",
    title: "Process audio and images without a hosted provider",
    body: "Text-to-speech writes WAV files with the installed system voice on Windows or macOS. On macOS, Apple Vision can read text or label still images and sample visible text from short clips. Offline English transcription uses a separately installed Whisper model. None of those Mac-only helpers are advertised as Windows or Linux features.",
    href: "#platforms",
    link: "Compare platform support",
  },
] as const;

const capabilities = [
  ["Vault, gateway, provider catalog, and local Ollama tools", "Yes", "Yes", "Yes"],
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
          <p className="eyebrow">Desktop release · 0.3.9</p>
          <h1>What’s new in InfinityKeys</h1>
          <p className="lede">
            Add RunPod and cheaper server providers, keep agents on free or cheap models, and hear when a new version is out.
            Highlights from 0.3.6 to 0.3.8 are still here.
          </p>
          <div className="actions release-actions">
            <Link href="/download" className="button">Download InfinityKeys</Link>
            <a href={release} className="button button-quiet">GitHub release notes</a>
          </div>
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
                <caption className="sr-only">InfinityKeys 0.3.9 support by desktop platform</caption>
                <thead><tr><th scope="col">Capability</th><th scope="col">macOS</th><th scope="col">Windows</th><th scope="col">Linux</th></tr></thead>
                <tbody>{capabilities.map(([feature, ...platforms]) => (
                  <tr key={feature}><th scope="row">{feature}</th>{platforms.map((value, i) => <td key={i}>{value}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
            <p className="fine"><a href={omarchyReleaseUrl}>Arch Linux and Omarchy</a> also have separate native 0.3.9 packages for x86_64 and ARM64. The Omarchy variant follows your active theme.</p>
            <p className="fine">The browser vault is separate from the desktop vault. The phone dashboard connects to your desktop; it does not run a gateway on your phone.</p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
