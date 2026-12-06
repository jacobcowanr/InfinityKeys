import { repoUrl } from "@/lib/site";

// Live star count, fetched on the server (cached an hour) so no GitHub script runs in the visitor's browser.
async function stars(): Promise<number | null> {
  try {
    const res = await fetch("https://api.github.com/repos/jacobcowanr/InfinityKeys", {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 3600 },
    });
    if (!res.ok) return null;
    const n = (await res.json()).stargazers_count;
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}

export async function StarButton({ quiet = true }: { quiet?: boolean }) {
  const n = await stars();
  return (
    <a className={quiet ? "button button-quiet star-button" : "button star-button"} href={repoUrl} rel="noreferrer"
       aria-label={n === null ? "Star InfinityKeys on GitHub" : `Star InfinityKeys on GitHub (${n} stars so far)`}>
      <svg className="star-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path fill="currentColor" d="M8 .6l2.2 4.8 5.2.6-3.9 3.5 1.1 5.2L8 12.1l-4.6 2.6 1.1-5.2L.6 6l5.2-.6z" />
      </svg>
      <span>Star on GitHub</span>
      {n !== null && <span className="star-count">{n.toLocaleString("en-US")}</span>}
    </a>
  );
}
