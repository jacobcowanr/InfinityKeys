import { repoUrl } from "@/lib/site";
import { STARS_TAG, starConfig } from "@/lib/github-star";
import { StarLink } from "./star-link";

// Live star count, fetched on the server (cached an hour, refreshed right after someone stars
// through the site) so no GitHub script runs in the visitor's browser.
async function stars(): Promise<number | null> {
  try {
    const res = await fetch("https://api.github.com/repos/jacobcowanr/InfinityKeys", {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 3600, tags: [STARS_TAG] },
    });
    if (!res.ok) return null;
    const n = (await res.json()).stargazers_count;
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}

export async function StarButton({ quiet = true, variant = "button" }: { quiet?: boolean; variant?: "button" | "nav" }) {
  const n = await stars();
  return <StarLink count={n} oneClick={starConfig() !== null} repoUrl={repoUrl} quiet={quiet} variant={variant} />;
}
