import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { Curve } from "@/components/curve";
import { ProductPageHero } from "@/components/product-page-hero";
import { ProcessDiagram } from "@/components/process-diagram";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata = publicMetadata("/security",
  "Security and Data Handling",
  "Learn how InfinityKeys stores API keys, scopes agent access, and separates Windows Hello and Touch ID from vault encryption. See limits and recovery advice.",
);

export default function SecurityPage() {
  return (
    <>
      <SiteHeader current="security" />
      <main id="content" className="page-main">
        <ProductPageHero
          variant="security"
          eyebrow="Security"
          title="Layers of protection. Clear limits."
          description="The gateway uses ik- keys. Provider keys stay in an encrypted vault. Explore the layers around them, and the boundaries each one has."
          sections={[
            { href: "#security-boundaries", label: "Threat boundaries" },
            { href: "#artex", label: "ARTEX test record" },
            { href: "#diagram-security", label: "Five protection layers" },
            { href: "#security-report", label: "Report a problem" },
          ]}
          navigatorId="security-index-h"
        />

        <Curve color="#ffffff" />
        <section className="room-paper page-paper">
          <div className="wrap">
            <h2 id="security-boundaries">Security guarantees and threat boundaries.</h2>
            <div className="honesty">
              <div>
                <h3>On the machine</h3>
                <p>
                  A copied <span className="mono">vault.enc</span> does not open without its data key,
                  kept in the macOS Keychain or a local key file. The renderer, the Tailscale phone dashboard, and network callers don’t get a
                  raw key unless you allow it. The web vault is a different vault: PBKDF2-SHA-256 at
                  600,000 iterations, then AES-256-GCM, a new IV every save. The passphrase is not
                  sent to me or to Supabase. Key handling, gateway isolation, and vault protections were also
                  penetration-tested with ARTEX; the <a href="#artex">test record</a> is below.
                </p>
              </div>
              <div className="honesty-offset">
                <h3>Off the machine, and on it</h3>
                <p>
                  Forget the passphrase and there is no reset. A recovery backup helps only if you
                  made one. The Keychain item or key file is not bound to InfinityKeys. Network mode is off by
                  default; bind to Tailscale for WireGuard-encrypted traffic instead of plain-LAN
                  HTTP. This website is only as trustworthy as the JavaScript it serves: a bad page can see a
                  passphrase while you type it.
                </p>
              </div>
            </div>

            <section id="windows-hello" className="release-guide" aria-labelledby="windows-hello-h">
              <h2 id="windows-hello-h">Windows Hello and vault encryption are separate</h2>
              <p>On Windows 11, Windows Hello can unlock InfinityKeys and approve sensitive actions. InfinityKeys never receives your Windows PIN or biometrics. The app passcode remains a fallback; separate profiles on the same Windows account use their own app passcodes.</p>
              <p>Windows Hello locks the app interface. It does not encrypt the local vault key. To protect the key itself with a secret you provide, set a vault passphrase and create an encrypted recovery backup first.</p>
            </section>
            <aside className="unsigned-note" aria-labelledby="unsigned-h">
              <h3 id="unsigned-h">The desktop builds are not publisher-signed</h3>
              <p>
                The macOS builds are not Developer ID signed or notarized, and the Windows installer is not publisher-signed, so macOS and Windows warn on first launch. Check
                each file’s SHA-256 on the <Link href="/download">download page</Link> against the{" "}
                <a href="https://github.com/jacobcowanr/InfinityKeys/releases/latest" rel="noreferrer">
                  GitHub release
                </a>
                .
              </p>
            </aside>

            <section id="artex" className="artex-record" aria-labelledby="artex-h">
              <h2 id="artex-h">ARTEX test record</h2>
              <p>
                <a href="https://github.com/BaaRai/ARTEX" rel="noreferrer">
                  ARTEX
                </a>{" "}
                is an autonomous security-testing tool. This is what was tested and what is published so
                far.
              </p>
              <dl>
                <dt>Scope</dt>
                <dd>Vault encryption, gateway key isolation, and secret-access controls in the desktop app.</dd>
                <dt>Result</dt>
                <dd>Passed, alongside the app’s automated unit and security test suite.</dd>
                <dt>Tested version and date</dt>
                <dd>Not published yet. They will appear here with the report.</dd>
                <dt>Results report</dt>
                <dd>
                  A redacted summary isn’t published yet. Until it is, treat the badge as my statement,
                  not as an independent audit.
                </dd>
              </dl>
            </section>

            <div className="diagram-paper-wrap">
              <ProcessDiagram
                id="diagram-security"
                tag="Defense in depth"
                title="Five layers between an agent and your raw keys"
                summary="Agents use scoped or universal ik- tokens, secret reads wait for an Allow / Deny dialog on your computer, the vault locks behind an app passcode, Touch ID, or Windows Hello, and vault.enc stays encrypted on disk."
                src="/diagrams/security-layers.svg"
                alt="Diagram: five security layers from top to bottom — 1. Agent ik- keys, 2. Allow or Deny approval dialog, 3. Touch ID or passcode lock, 4. AES-256-GCM encrypted vault.enc, and 5. macOS Keychain or local key file."
                width={1200}
                height={910}
                variant="paper"
              />
            </div>

            <div id="security-report" className="about-cta-bar page-cta">
              <div>
                <h3>Found a problem?</h3>
                <p>The security policy says how to report it privately.</p>
              </div>
              <div className="actions">
                <a
                  className="button"
                  href="https://github.com/jacobcowanr/InfinityKeys/blob/main/SECURITY.md"
                  rel="noreferrer"
                >
                  Read SECURITY.md
                </a>
                <Link className="button button-quiet" href="/how-it-works">
                  See how a request works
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
