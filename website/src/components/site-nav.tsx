"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type NavCurrent =
  | "download"
  | "vault"
  | "about"
  | "how"
  | "features"
  | "security"
  | "tailscale"
  | "partnerships"
  | "quickstart";

const LINKS: { href: string; label: string; id: NavCurrent }[] = [
  { href: "/quick-start", label: "Quick start", id: "quickstart" },
  { href: "/how-it-works", label: "How it works", id: "how" },
  { href: "/features", label: "Features", id: "features" },
  { href: "/security", label: "Security", id: "security" },
  { href: "/tailscale-setup", label: "Tailscale setup", id: "tailscale" },
  { href: "/partnerships", label: "Partnerships", id: "partnerships" },
  { href: "/about", label: "About", id: "about" },
];

// Desktop shows every link in a row. On phones the links fold behind a Menu button.
export function SiteNav({ current }: { current?: NavCurrent }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      <button
        ref={toggle}
        type="button"
        className="menu-toggle"
        aria-expanded={open}
        aria-controls="site-nav"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`menu-icon${open ? " is-open" : ""}`} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {open ? "Close" : "Menu"}
      </button>
      <nav id="site-nav" aria-label="Site" className={open ? "is-open" : undefined}>
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} aria-current={current === l.id ? "page" : undefined} onClick={close}>
            {l.label}
          </Link>
        ))}
        <a
          className="nav-source"
          href="https://github.com/jacobcowanr/InfinityKeys"
          rel="noreferrer"
          aria-label="Source on GitHub"
          title="Source on GitHub"
          onClick={close}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
          </svg>
          <span className="nav-source-label">Source on GitHub</span>
        </a>
        <Link
          className="button button-nav button-vault"
          href="/vault"
          aria-current={current === "vault" ? "page" : undefined}
          onClick={close}
        >
          Web vault
        </Link>
        <Link
          className="button button-nav button-download"
          href="/download"
          aria-current={current === "download" ? "page" : undefined}
          onClick={close}
        >
          Download
        </Link>
      </nav>
    </>
  );
}
