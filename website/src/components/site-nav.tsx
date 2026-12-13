"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

export type NavCurrent =
  | "download"
  | "vault"
  | "about"
  | "how"
  | "features"
  | "security"
  | "tailscale"
  | "partnerships"
  | "quickstart"
  | "compare";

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
export function SiteNav({ current, star }: { current?: NavCurrent; star?: ReactNode }) {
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
        {star}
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
