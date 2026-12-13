import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { StarButton } from "@/components/star-button";
import { publicMetadata } from "@/lib/seo";
import { repoUrl } from "@/lib/site";

const title = "InfinityKeys vs Infisical";
const description =
  "InfinityKeys vs Infisical: a free local AI gateway and encrypted vault. An Infisical alternative when provider keys should stay on your computer.";

export const metadata = {
  ...publicMetadata("/vs/infisical", title, description),
  keywords: [
    "Infisical alternative",
    "InfinityKeys vs Infisical",
    "local AI gateway",
    "encrypted API key vault",
    "open source secrets manager",
  ],
};

const RELEASE = "https://github.com/jacobcowanr/InfinityKeys/releases/tag/v3.13.3";

const SHIPPED = [
  {
    title: "Encrypted vault",
    text: "Provider keys, tokens, and cloud credentials sit in an AES-256-GCM vault on the computer. The data key uses the macOS Keychain, Windows DPAPI for that Windows user (release 3.13.3), or an owner-only file on Linux. An optional passphrase wraps it. Encrypted backups and exports travel with you.",
  },
  {
    title: "Local AI gateway",
    text: "Agents talk to a gateway on your machine. InfinityKeys fills in the real provider key for that request. If a route rejects the call, hits a rate limit, or runs out of credit, the next compatible key in the chain can answer the same request. Three universal keys each have their own chain.",
  },
  {
    title: "Unique Keys",
    text: "Each agent or teammate can get its own revocable ik- key. InfinityKeys stores only a SHA-256 hash and enforces provider and model limits, an expiry, and a budget. Free, Cheap, and Paid tiers keep a key inside a price band. Custom is the default.",
  },
  {
    title: "Usage and spend caps",
    text: "The gateway records tokens, including streamed replies, and estimates USD from its price list. Daily and monthly caps can warn, then switch to free-tier keys or block. A unique key can carry its own budget.",
  },
  {
    title: "Guardrails",
    text: "Outgoing request text can be checked for secrets, personal information, and common prompt-injection patterns. Modes are off, log, redact, or block. Defaults log secret and injection counts and leave personal-info checks off. These checks are heuristics. They do not scan images or attachments, and they are not a guarantee.",
  },
  {
    title: "Leak scan",
    text: "A read-only scan looks through folders you choose and recent git history for known key formats and for copies of vault keys. Results are masked. A git pre-commit hook can run the same check before a commit.",
  },
  {
    title: "Desktop apps",
    text: "Release 3.13.3 publishes macOS (Apple Silicon), Windows (x64 and Arm64), and Linux (x64 and Arm64) builds. Touch ID, Windows Hello, and a Linux app passcode lock the window. The gateway can keep running in the Windows tray after the window closes.",
  },
  {
    title: "MCP access approval",
    text: "A local MCP server lets agents list keys, check health, and manage routing. Reading a raw secret defaults to Ask: the desktop app shows Allow or Deny and treats silence as a no after 60 seconds. Writes ask too, unless you turn that mode on.",
  },
  {
    title: "Also in the app",
    text: "Profiles, an append-only audit log, smart-routing aliases, named model combos, an opt-in encrypted response cache, a Tailscale phone dashboard, local Ollama (including image captions), and a secret-free Agent Monitor. A separate browser vault encrypts in the browser and does not sync with the desktop vault.",
  },
];

const ROWS: { feature: string; infinity: string; infisical: string }[] = [
  {
    feature: "What it is",
    infinity: "A local encrypted vault and AI gateway for the person running agents on their own computer.",
    infisical: "An identity security platform for secrets, certificates, privileged access, and AI agent access, built for teams and companies.",
  },
  {
    feature: "Price",
    infinity: "The desktop app is free and MIT-licensed. No subscription. Provider bills and rented GPU servers are still yours.",
    infisical: "Secrets Management: $0 for up to 5 identities; Pro $20 per identity per month on annual billing ($23 on monthly); Advanced $40 annual ($46 monthly); Enterprise is custom. Agent Vault Pro is $11 per 10,000 requests, with the first 5,000 requests each month included. The feature table on the same page lists $1 per additional 10,000 requests.",
  },
  {
    feature: "Account",
    infinity: "The desktop app needs no account and no cloud signup. The optional web vault is a separate sign-in and does not sync on its own.",
    infisical: "Infisical Cloud uses an account. Self-hosting is documented (Docker, Compose, Kubernetes, a Linux package, AWS, and GCP). The pricing page says self-hosted pricing differs from Cloud and lists self-hosting on Enterprise.",
  },
  {
    feature: "Where secrets live",
    infinity: "On that computer, in an encrypted vault. The gateway injects a provider key only when it forwards a request.",
    infisical: "In Infisical Cloud, or on infrastructure you run. Projects, folders, and environments hold the values. Secret sync can push them to GitHub, Vercel, AWS, Kubernetes, and other destinations.",
  },
  {
    feature: "AI agents and provider keys",
    infinity: "The agent holds an ik- key. The local gateway swaps in the real provider key. You can still reveal a raw secret after an approval.",
    infisical: "Agent Vault gives an agent a time-limited session. A proxy attaches the credential on the way out, so the documented goal is that the agent never holds it. It covers HTTP APIs, CLIs, MCP servers, and, in the setup guides, databases and SSH.",
  },
  {
    feature: "Model failover",
    infinity: "One request can try the next compatible provider or an installed Ollama model when a route fails, if that route is in the chain. Smart-routing aliases and named combos pick the order.",
    infisical: "The Agent Vault docs describe credential brokering and request rules. They do not describe a local multi-provider model router.",
  },
  {
    feature: "Limits you can revoke",
    infinity: "Unique Keys: provider and model allowlists, price tiers, expiry, and a dollar budget. Revoke one key without rotating every provider.",
    infisical: "Access bundles, method and path rules, MCP tool filtering, and sessions that expire or can be revoked. Org plans add roles, SSO, and, on Enterprise, SCIM and approval workflows.",
  },
  {
    feature: "Usage and spend",
    infinity: "Token counts and estimated USD, with daily and monthly caps that can fall back to free-tier keys or block.",
    infisical: "Agent Vault meters proxy requests (5,000 included per month on the published Pro card, then a per-10,000 price). That is request metering, not a token-price cap inside a local model router.",
  },
  {
    feature: "Guardrails",
    infinity: "Heuristic checks on outgoing text for secrets, personal information, and prompt injection. Log, redact, or block. Counts are logged, not the matched text.",
    infisical: "Agent Vault can refuse requests that miss its method, path, or MCP tool rules, and it keeps session logs. The docs read for this page do not describe a prompt-injection scan of model prompts.",
  },
  {
    feature: "Leak scan",
    infinity: "Folders you choose and recent git history, on the machine, plus a pre-commit hook. Results stay masked.",
    infisical: "infisical scan covers a git history or a directory, with a pre-commit hook. Connected GitHub, GitLab, and Bitbucket repositories can be scanned too. The pricing page lists a free scanning allowance and treats broader secret scanning as an Enterprise add-on.",
  },
  {
    feature: "Desktop app",
    infinity: "Native apps for macOS, Windows, and Linux in release 3.13.3. Earlier Arch / Omarchy packages were published separately.",
    infisical: "The documented interfaces are the web app, CLI, SDKs, Kubernetes operator, and agent. This comparison did not find a desktop GUI in the current docs.",
  },
  {
    feature: "Team and CI/CD secrets",
    infinity: "Team Members are extra ik- keys for this computer’s gateway, with the same limits as agent keys. There is no org directory, SSO, or CI secret sync.",
    infisical: "This is the core product: shared projects, environments, machine identities, secret sync into CI and infrastructure, rotation, versioning, and audit logs.",
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: "Is InfinityKeys an Infisical alternative?",
    a: "For a local AI gateway and an encrypted vault on your own computer, yes. For company secrets across environments, CI/CD sync, SSO, certificates, and privileged access, Infisical is the product built for that job. The two overlap where an agent needs a credential, and they solve it differently.",
  },
  {
    q: "Do I need an account to use InfinityKeys?",
    a: "The desktop app does not. Install it, unlock the vault, and point agents at the local gateway. The web vault at infinitykeys.app/vault is a separate browser vault with its own sign-in. It does not automatically sync with the desktop vault. Infisical Cloud uses an account. Infisical also documents self-hosting, and its pricing page says that self-hosted pricing is different from Cloud.",
  },
  {
    q: "Is InfinityKeys only an approval prompt for MCP secrets?",
    a: "MCP approval is one control. The shipped product is the encrypted vault, the local gateway and failover, three universal keys, Unique Keys with budgets, usage caps, guardrails, leak scan, desktop apps for macOS, Windows, and Linux, and the audit log. Release 3.13.3 is the current published desktop build.",
  },
  {
    q: "Can an agent still see a raw provider key?",
    a: "In InfinityKeys, only if you allow it. get_secret defaults to Ask, and a missed prompt is a denial. The usual path is the gateway, which injects the provider key itself. Infisical Agent Vault is designed so a proxy attaches the credential and the agent does not hold it.",
  },
  {
    q: "Which one is free and open source?",
    a: "The InfinityKeys desktop app is free under the MIT license. Infisical publishes a $0 Secrets Management plan for up to 5 identities, then paid Pro, Advanced, and Enterprise tiers. Infisical’s GitHub LICENSE applies the MIT Expat license to the repository outside the ee/ directory. Content under ee/ uses the license in ee/LICENSE.",
  },
  {
    q: "Where is Infisical stronger?",
    a: "Shared team secrets, machine identities for CI and production, secret sync, rotation, dynamic secrets, RBAC and SSO, certificates, privileged access, and org-wide audit retention. InfinityKeys does not try to be that system. If several people and pipelines must share one source of secrets, start with Infisical.",
  },
];

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: { "@type": "Answer", text: item.a },
  })),
};

const SOURCES = [
  { href: "https://infisical.com/", label: "Infisical home" },
  { href: "https://infisical.com/docs/documentation/getting-started/introduction", label: "What is Infisical?" },
  { href: "https://infisical.com/pricing", label: "Infisical pricing" },
  { href: "https://infisical.com/docs/documentation/platform/secrets-mgmt/overview", label: "Secrets management" },
  { href: "https://infisical.com/docs/documentation/platform/agent-vault/overview", label: "Agent Vault" },
  { href: "https://infisical.com/docs/documentation/platform/secret-scanning/overview", label: "Secret scanning" },
  { href: "https://infisical.com/docs/self-hosting/overview", label: "Self-hosting Infisical" },
  { href: "https://github.com/Infisical/infisical/blob/main/LICENSE", label: "Infisical LICENSE" },
  { href: RELEASE, label: "InfinityKeys 3.13.3 release" },
  { href: repoUrl, label: "InfinityKeys source" },
];

export default function InfisicalComparisonPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, "\\u003c") }}
      />
      <SiteHeader current="compare" />
      <main id="content" className="compare-page">
        <section className="room-paper">
          <div className="wrap compare-hero">
            <p className="compare-eyebrow">Infisical alternative</p>
            <h1>InfinityKeys vs Infisical</h1>
            <p className="lede">
              InfinityKeys is a free, open-source desktop platform: an encrypted vault on your computer,
              a local AI gateway that swaps in real provider keys, and scoped keys you can cap and revoke.
              Infisical is a team and company platform for shared secrets, certificates, privileged access,
              and brokered credentials for AI agents.
            </p>
            <div className="actions">
              <Link className="button" href="/download">Download InfinityKeys</Link>
              <StarButton quiet={false} />
              <a className="button button-quiet" href={repoUrl} rel="noreferrer">View the source</a>
            </div>
            <p className="discovery-trust">
              Desktop details match <a href={RELEASE} rel="noreferrer">InfinityKeys 3.13.3</a>.
              Infisical details match the official pages linked below, read on 13 December 2026.
              Prices change. The pricing page is the authority.
            </p>
          </div>
        </section>

        <section className="wrap compare-section" aria-labelledby="ships-h">
          <h2 id="ships-h">What ships in InfinityKeys</h2>
          <p className="lede">
            The current desktop release is a vault, a gateway, and the controls around both.
            MCP approval is one of those controls. <Link href="/features">The features tour</Link> and{" "}
            <Link href="/how-it-works">how a request moves</Link> go further.
          </p>
          <ul className="explore-grid">
            {SHIPPED.map((item) => (
              <li key={item.title}>
                <article className="explore-card compare-card">
                  <h3 className="explore-title">{item.title}</h3>
                  <p className="explore-text">{item.text}</p>
                </article>
              </li>
            ))}
          </ul>
        </section>

        <section className="wrap compare-section" aria-labelledby="table-h">
          <h2 id="table-h">Feature comparison</h2>
          <p className="lede">
            Same row, two products. Each Infisical cell comes from the docs and pricing page linked at the bottom.
          </p>
          <div className="compare-scroll">
            <table className="compare-table">
              <caption className="compare-caption">InfinityKeys 3.13.3 compared with Infisical’s published platform</caption>
              <thead>
                <tr>
                  <th scope="col"> </th>
                  <th scope="col">InfinityKeys</th>
                  <th scope="col">Infisical</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.feature}>
                    <th scope="row">{row.feature}</th>
                    <td>{row.infinity}</td>
                    <td>{row.infisical}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="wrap compare-section" aria-labelledby="who-h">
          <h2 id="who-h">Who each is for</h2>
          <div className="honesty">
            <article>
              <h3>InfinityKeys</h3>
              <p>
                A developer, or a few people sharing one computer’s gateway, who want provider keys out of
                agent configs. You keep an encrypted vault locally, route OpenAI-compatible, Anthropic, and
                Gemini clients through one gateway, cap spend, and revoke a single agent key.
              </p>
              <p>
                It fits when the computer in front of you is the trust boundary, and when a second provider
                or a local Ollama model should be able to finish a request the first provider dropped.
              </p>
            </article>
            <article>
              <h3>Infisical</h3>
              <p>
                A team or company that needs one place for secrets across developers, CI, and production.
                Infisical’s own description is an all-in-one platform for secrets, certificates, privileged
                access, and AI agent access, on Infisical Cloud or on infrastructure you host.
              </p>
              <p>
                It fits when offboarding a person, syncing a secret into GitHub Actions or Kubernetes, or
                proving who read a value matters more than a local model-failover gateway.
              </p>
            </article>
          </div>
        </section>

        <section className="wrap compare-section" aria-labelledby="focus-h">
          <h2 id="focus-h">Different focus</h2>
          <div className="honesty">
            <article>
              <h3>Where InfinityKeys has the edge</h3>
              <p>
                The desktop app is free, MIT-licensed, and local-first. There is no account to create and
                no cloud required to unlock the vault or run the gateway. Native apps cover macOS, Windows,
                and Linux. The gateway is built to isolate provider keys from agents and to fail over across
                the providers you already pay.
              </p>
            </article>
            <article>
              <h3>Where Infisical is stronger</h3>
              <p>
                Team, enterprise, and CI/CD secrets. Shared projects and environments, machine identities,
                secret sync, rotation, dynamic secrets, RBAC, SSO, SCIM on Enterprise, certificate
                management, privileged access, and audit retention sized for an organization. Agent Vault
                is their broker for agents that must call APIs and MCP servers without holding the credential.
              </p>
            </article>
          </div>
          <p className="compare-note">
            Planned work is left out of this page. Anything still marked as a development build in the
            InfinityKeys source, including the opt-in <span className="mono">ik:uncensored</span> route,
            is not listed above.
          </p>
        </section>

        <section className="wrap compare-section" aria-labelledby="faq-h">
          <h2 id="faq-h">FAQ</h2>
          <div className="faq">
            {FAQ.map((item) => (
              <article key={item.q}>
                <h3>{item.q}</h3>
                <p>{item.a}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="wrap compare-section page-cta" aria-labelledby="cta-h">
          <h2 id="cta-h">Download it and star the repo</h2>
          <p className="lede">
            Get the current desktop build, then star InfinityKeys on GitHub if you want the project to
            stay easy to find.
          </p>
          <div className="actions">
            <Link className="button" href="/download">Download InfinityKeys</Link>
            <StarButton quiet={false} />
            <Link className="button button-quiet" href="/security">Read the security boundaries</Link>
          </div>
        </section>

        <section className="wrap compare-section compare-sources" aria-labelledby="sources-h">
          <h2 id="sources-h">Sources</h2>
          <ul>
            {SOURCES.map((source) => (
              <li key={source.href}>
                <a href={source.href} rel="noreferrer">{source.label}</a>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
