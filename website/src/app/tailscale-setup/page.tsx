import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import type { ReactNode } from "react";
import { Curve } from "@/components/curve";
import { ProductPageHero } from "@/components/product-page-hero";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata = publicMetadata("/tailscale-setup",
  "Tailscale Setup for the Local AI Gateway",
  "Connect to InfinityKeys from a phone, VM, or another computer over your tailnet. Use a separate network key and keep the gateway private.",
);

type Step = { title: string; where?: string; body: ReactNode; check?: ReactNode };

const STEPS: Step[] = [
  {
    title: "Install Tailscale on your computer and your phone",
    where: "tailscale.com/download · App Store",
    body: (
      <>
        Install Tailscale on both and sign in with the same account, so they join the same tailnet.
        Tailscale is free for personal use. Turn the Tailscale VPN on in the phone app.
      </>
    ),
    check: (
      <>
        The Tailscale app on the phone lists your computer with a <span className="mono">100.x.y.z</span>{" "}
        address.
      </>
    ),
  },
  {
    title: "Turn on network access",
    where: "InfinityKeys → Settings → Tailscale Settings",
    body: (
      <>
        Tick <b>Allow network access</b>. It is off by default, so the gateway only listens on{" "}
        <span className="mono">127.0.0.1</span>. Turning it on asks for your app passcode, or
        Touch ID on a Mac that has it.
      </>
    ),
  },
  {
    title: "Pick your Tailscale address",
    where: "Tailscale Settings → Listen on",
    body: (
      <>
        Tick the address tagged <b>Tailscale</b>. Leave <b>Also allow plain local network (LAN)
        addresses</b> off: LAN traffic is unencrypted, Tailscale traffic is not. If your tailnet uses
        MagicDNS, the name is shown under the list.
      </>
    ),
    check: (
      <>
        No address listed? Start Tailscale on your computer, then reopen Settings → Tailscale Settings.
      </>
    ),
  },
  {
    title: "Set a remote passcode",
    where: "Tailscale Settings → Phone dashboard (Tailscale only)",
    body: (
      <>
        Type a passcode of at least 8 characters and press <b>Save passcode</b>. It is only for the
        phone dashboard, separate from your app passcode. Then tick <b>Serve the phone
        dashboard on Tailscale</b>; the box stays greyed out until a passcode is saved.
      </>
    ),
  },
  {
    title: "Apply, then scan the QR code",
    where: "Tailscale Settings → Apply network settings",
    body: (
      <>
        Press <b>Apply network settings</b>. A QR code appears with the dashboard link,{" "}
        <span className="mono">http://&lt;tailscale-ip&gt;:8790/ui</span>. Point the iPhone camera at
        it and open the link in Safari. <b>Copy link</b> works too, if you’d rather send it to
        yourself.
      </>
    ),
    check: <>The badge next to your address reads <b>listening</b>.</>,
  },
  {
    title: "Sign in on the phone",
    where: "Safari on the phone",
    body: (
      <>
        Enter the remote passcode. You stay signed in for 12 hours, and only from that phone’s
        address. Five wrong passcodes in five minutes and the dashboard makes you wait five minutes.
      </>
    ),
  },
  {
    title: "Add it to the Home Screen",
    where: "Safari → Share → Add to Home Screen",
    body: (
      <>
        It opens like an app from then on, with the theme you picked in the desktop app.
      </>
    ),
  },
];

const CONTENTS = [
  { href: "#set-up", label: "Set it up", note: "Seven steps, about ten minutes" },
  { href: "#phone", label: "What the phone can do", note: "And what it never shows" },
  { href: "#other-machines", label: "Agents on another machine", note: "A VM, a Pi or another computer" },
  { href: "#trouble", label: "If something doesn’t work", note: "Five common problems" },
];

const CAN = [
  "See key health, broken keys and the gateway status",
  "Read the gateway log",
  "Run a health check",
  "Switch fallback-chain entries on or off",
  "Paste keys, then review them before they’re saved",
  "Copy agent setup snippets",
];

const TROUBLE = [
  {
    q: "The page won’t load on the phone.",
    a: "Check that Tailscale is connected on the phone, that your computer is awake with InfinityKeys open, and that the badge in Tailscale Settings reads listening. The dashboard is only served on Tailscale addresses, so the link won’t work from home Wi-Fi without Tailscale.",
  },
  {
    q: "“Could not listen on …” in Tailscale Settings.",
    a: "The text after it is the error your OS gave. Check that Tailscale is running on your computer and that the ticked address is still listed, then press Apply network settings again.",
  },
  {
    q: "“InfinityKeys is locked.”",
    a: "Unlock the desktop app. While it is locked, the phone dashboard shows nothing from the vault and changes nothing.",
  },
  {
    q: "I typed the passcode wrong too many times.",
    a: "Wait five minutes and try again. Forgot it? Set a new one under Phone dashboard in the desktop app.",
  },
  {
    q: "Serve the phone dashboard is greyed out.",
    a: "Save a remote passcode first. The box unlocks once one is set.",
  },
];

export default function TailscaleSetupPage() {
  return (
    <>
      <SiteHeader current="tailscale" />
      <main id="content" className="page-main">
        <ProductPageHero
          variant="tailscale"
          eyebrow="Tailscale setup"
          title="Your gateway, beyond your computer."
          description="Connect your phone and other machines over your tailnet. Provider keys stay on your computer. Seven steps, about ten minutes."
          sections={CONTENTS}
          navigatorId="setup-index-h"
        >
          <ul aria-label="What you need">
            <li>InfinityKeys on macOS, Windows or Linux</li>
            <li>A free Tailscale account</li>
            <li>A phone (this guide uses iPhone and Safari)</li>
          </ul>
        </ProductPageHero>

        <Curve color="#ffffff" />
        <section className="room-paper page-paper">
          <div className="wrap">
            <div id="set-up" className="hiw-head">
              <h2>Set it up</h2>
              <p>Do steps 2 to 5 on your computer. Each step names the exact place in the app.</p>
            </div>
            <ol className="setup-steps">
              {STEPS.map((s, i) => (
                <li key={s.title} className="setup-step">
                  <span className="setup-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div>
                    <h3>{s.title}</h3>
                    {s.where && <p className="setup-where">{s.where}</p>}
                    <p>{s.body}</p>
                    {s.check && <p className="setup-check">{s.check}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <Curve color="#E2ECFB" />
        <section className="feat-band band-sky">
          <div id="phone" className="wrap setup-split">
            <div>
              <h2>What the phone can do</h2>
              <ul className="setup-can">
                {CAN.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
            <div>
              <h2>What it can’t</h2>
              <ul className="setup-cant">
                <li>Show a provider key. Secrets are always masked on the phone.</li>
                <li>Give out the universal key. It only works on your computer.</li>
                <li>
                  Copy the network access key without asking for the remote passcode again.
                </li>
                <li>Work while the desktop app is locked.</li>
              </ul>
            </div>
          </div>
        </section>

        <Curve color="#ffffff" />
        <section className="room-paper page-paper">
          <div className="wrap">
            <div id="other-machines" className="hiw-head">
              <h2>Agents on another machine</h2>
              <p>
                The same switch lets a VM, a Raspberry Pi or another computer on your tailnet use the
                gateway.
              </p>
            </div>
            <div className="hiw-try">
              <article>
                <h3>Point the agent at your computer</h3>
                <pre className="hiw-code">
                  <code>{`base URL  http://<tailscale-ip>:8790/v1
API key   the network access key`}</code>
                </pre>
                <p className="hiw-note">
                  Copy the network access key from Tailscale Settings → Network access key &amp;
                  URLs. The universal key is refused from other machines.
                </p>
              </article>
              <article>
                <h3>Better: a key with a budget</h3>
                <p>
                  The network access key can use every key in your chain with no budget. For a
                  machine you trust less, mint a unique key in <b>Unique Keys</b> with a budget, an
                  expiry and only the providers it needs.
                </p>
              </article>
            </div>

            <div id="trouble" className="hiw-head setup-trouble-head">
              <h2>If something doesn’t work</h2>
            </div>
            <dl className="setup-trouble">
              {TROUBLE.map((t) => (
                <div key={t.q}>
                  <dt>{t.q}</dt>
                  <dd>{t.a}</dd>
                </div>
              ))}
            </dl>

            <div className="about-cta-bar page-cta">
              <div>
                <h3>See what Tailscale access looks like.</h3>
                <p>The diagram on Features shows which keys work from where.</p>
              </div>
              <div className="actions">
                <Link className="button" href="/features#diagram-tailscale">
                  Open the diagram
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
