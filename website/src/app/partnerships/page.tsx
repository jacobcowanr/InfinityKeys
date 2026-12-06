import { publicMetadata } from "@/lib/seo";
import Link from "next/link";
import { Curve } from "@/components/curve";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata = publicMetadata("/partnerships",
  "Developer Partnerships",
  "Explore developer partnerships and integrations for InfinityKeys, the open-source AI API gateway and local key vault.",
);

export default function PartnershipsPage() {
  return (
    <>
      <SiteHeader current="partnerships" />
      <main id="content" className="page-main" tabIndex={-1}>
        <section className="room-ink page-hero">
          <div className="wrap">
            <span className="tailscale-pill">Real Omarchy 4 capture · Omarchy Partnership</span>
            <h1>InfinityKeys, built natively for Omarchy.</h1>
            <p className="hiw-lede">
              A dedicated Omarchy integration living on the{" "}
              <a
                href="https://github.com/jacobcowanr/InfinityKeys/tree/omarchy"
                rel="noreferrer"
              >
                <span className="mono">omarchy</span> branch
              </a>
              —with live <span className="mono">colors.toml</span> theme sync, automatic Hyprland{" "}
              <span className="mono">no_screen_share</span> protection, and native Arch{" "}
              <span className="mono">pacman</span> packaging.
            </p>
            <div className="actions" style={{ marginTop: "24px" }}>
              <a
                className="button"
                href="https://github.com/jacobcowanr/InfinityKeys/tree/omarchy"
                rel="noreferrer"
              >
                View omarchy branch on GitHub
              </a>
              <Link className="button button-quiet" href="/download">
                Download desktop app
              </Link>
            </div>
          </div>
        </section>

        <Curve color="#DBE5FF" />
        <section className="demo-room" aria-labelledby="omarchy-demo-h">
          <div className="wrap demo-section">
            <div className="demo-head">
              <div>
                <h2 id="omarchy-demo-h">Omarchy + InfinityKeys + Hermes Agent Demo</h2>
              </div>
              <p>
                A 2:02 capture on a real Omarchy 4 machine (<span className="mono">aarch64</span>
                ): the Arch package built and installed with{" "}
                <span className="mono">pacman</span>, the app following the live desktop theme,
                Hyprland blacking it out of screen shares, and Hermes Agent calling the gateway with
                one <span className="mono">ik-</span> key—failing over from a dead provider key to a
                local model without the agent noticing.
              </p>
            </div>
            <div className="demo-player">
              <div className="demo-stage">
                <div className="window demo-frame">
                  <div className="window-chrome">
                    <span className="dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>InfinityKeys · Omarchy 4 · Hermes Agent · Live Demo</span>
                  </div>
                  <div className="demo-video-wrap">
                    <video
                      className="demo-video"
                      controls
                      playsInline
                      preload="metadata"
                      poster="/media/omarchy-real-theme-switch.jpg"
                      width={1920}
                      height={1080}
                      aria-label="InfinityKeys two-minute demo running natively on Omarchy 4, with pacman install, live theme switching, screen-share protection, and Hermes Agent failover"
                    >
                      <source src="/media/infinitykeys-omarchy-real-vm.mp4" type="video/mp4" />
                    </video>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <Curve color="#FFFFFF" />
        <section className="room-paper page-paper">
          <div className="wrap">
            <h2>
              What’s in the <span className="mono">omarchy</span> branch
            </h2>
            <div className="honesty">
              <div>
                <h3>Live colors.toml theme sync</h3>
                <p>
                  Reads the active theme from Omarchy 4.x (
                  <span className="mono">~/.local/state/omarchy/current/theme/</span>) and 3.x (
                  <span className="mono">~/.config/omarchy/current/theme/</span>), maps palette
                  tokens with WCAG AA contrast guarantees, and updates live as you switch themes.
                </p>
              </div>
              <div className="honesty-offset">
                <h3>Hyprland screen-share protection</h3>
                <p>
                  Automatically configures an idempotent{" "}
                  <span className="mono">no_screen_share</span> window rule in{" "}
                  <span className="mono">~/.config/hypr/hyprland.lua</span> (4.x) or{" "}
                  <span className="mono">hyprland.conf</span> (3.x)—matching Omarchy’s own
                  protection for 1Password and Bitwarden.
                </p>
              </div>
              <div>
                <h3>Native Arch pacman package</h3>
                <p>
                  Configured with <span className="mono">desktopName: infinitykeys</span> and
                  explicit Arch dependencies, built with{" "}
                  <span className="mono">makepkg</span> and installed with{" "}
                  <span className="mono">pacman</span> on real Omarchy 4 (
                  <span className="mono">aarch64</span>), with <strong>368/368</strong> tests
                  passing.
                </p>
              </div>
              <div className="honesty-offset">
                <h3>Plug-and-play for Omarchy builds</h3>
                <p>
                  Maintained on its own{" "}
                  <a
                    href="https://github.com/jacobcowanr/InfinityKeys/tree/omarchy"
                    rel="noreferrer"
                  >
                    <span className="mono">omarchy</span> GitHub branch
                  </a>{" "}
                  so it stays clean, self-contained, and ready for Omacom / Omarchy integration.
                </p>
              </div>
            </div>

            <div className="about-cta-bar page-cta">
              <div>
                <h3>Explore the Omarchy branch</h3>
                <p>
                  Inspect the source, CI checks, and Arch package configuration directly on GitHub.
                </p>
              </div>
              <div className="actions">
                <a
                  className="button"
                  href="https://github.com/jacobcowanr/InfinityKeys/tree/omarchy"
                  rel="noreferrer"
                >
                  Open omarchy branch
                </a>
                <a className="button button-quiet" href="https://omarchy.org" rel="noreferrer">
                  Visit omarchy.org
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
