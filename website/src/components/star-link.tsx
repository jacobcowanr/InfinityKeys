"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

type Result = "done" | "cancelled" | "error" | null;

// The ?star= result from the GitHub round trip, read once per page load and shared by every
// star button on the page (the header one and the page ones).
let initial: Result | undefined;
function readResult(): Result {
  if (initial === undefined) {
    const r = new URLSearchParams(window.location.search).get("star");
    initial = r === "done" || r === "cancelled" || r === "error" ? r : null;
  }
  return initial;
}
const noSubscribe = () => () => {};

export function StarLink({ count, oneClick, repoUrl, quiet, variant }: {
  count: number | null;
  oneClick: boolean;
  repoUrl: string;
  quiet: boolean;
  variant: "button" | "nav";
}) {
  const pathname = usePathname() || "/";
  const result = useSyncExternalStore(noSubscribe, readResult, () => null);

  // Drop ?star= from the address bar so a reload or a shared link doesn't repeat the message.
  useEffect(() => {
    if (!result) return;
    const u = new URL(window.location.href);
    if (!u.searchParams.has("star")) return;
    u.searchParams.delete("star");
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  }, [result]);

  const failed = result === "error";
  const done = result === "done";
  // After a round trip (starred, cancelled or failed) the button is a plain link to the repo again.
  const href = oneClick && !result ? `/api/star?from=${encodeURIComponent(pathname)}` : repoUrl;
  const nav = variant === "nav";
  const label = done ? (nav ? "Starred" : "Starred, thank you") : failed && !nav ? "Star on GitHub instead" : nav ? "Star" : "Star on GitHub";
  const className = variant === "nav"
    ? "nav-star"
    : quiet ? "button button-quiet star-button" : "button star-button";
  const aria = done
    ? "You starred InfinityKeys on GitHub. Thank you"
    : count === null ? "Star InfinityKeys on GitHub" : `Star InfinityKeys on GitHub (${count} stars so far)`;

  return (
    <a className={className} href={href} rel="noreferrer" aria-label={aria}
       title={oneClick && !result ? "Sign in with GitHub to star InfinityKeys" : "Star InfinityKeys on GitHub"}>
      <svg className="star-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path fill="currentColor" d="M8 .6l2.2 4.8 5.2.6-3.9 3.5 1.1 5.2L8 12.1l-4.6 2.6 1.1-5.2L.6 6l5.2-.6z" />
      </svg>
      <span className="star-label">{label}</span>
      {count !== null && <span className="star-count">{count.toLocaleString("en-US")}</span>}
    </a>
  );
}
