import Link from "next/link";
import { discordInviteUrl } from "@/lib/site";
import { InfinityMark } from "./infinity-mark";
import { SiteNav, type NavCurrent } from "./site-nav";
import { StarButton } from "./star-button";

export function SiteHeader({ current }: { current?: NavCurrent }) {
  return (
    <header className="site-header">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <div className="wrap header-bar">
        <Link className="brand" href="/">
          <InfinityMark className="brand-mark" title="InfinityKeys" />
          <span>InfinityKeys</span>
        </Link>
        <SiteNav current={current} star={<StarButton variant="nav" />} />
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-bar">
        <p>
          <InfinityMark className="footer-mark" />
          <span>Made by Jacob Cowan. MIT. macOS, Windows &amp; Linux.</span>
        </p>
        <p>
          <a href="https://github.com/jacobcowanr/InfinityKeys" rel="noreferrer">
            Source on GitHub
          </a>
          <span aria-hidden="true"> · </span>
          <Link href="/how-it-works">How it works</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/features">Features</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/vs/infisical">vs Infisical</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/ai-api-gateway">AI API gateway</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/api-key-vault">API key vault</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/local-ai">Local AI</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/whats-new">What’s new</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/security">Security</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/tailscale-setup">Tailscale setup</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/partnerships">Partnerships</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/vault">Web vault</Link>
          <span aria-hidden="true"> · </span>
          <Link href="/download">Download</Link>
          <span aria-hidden="true"> · </span>
          <a href={discordInviteUrl} rel="noreferrer">Join Discord</a>
          <span aria-hidden="true"> · </span>
          <a href="mailto:contact@infinitykeys.app">Contact InfinityKeys</a>
        </p>
      </div>
    </footer>
  );
}
