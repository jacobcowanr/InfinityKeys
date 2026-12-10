export const omarchyReleaseUrl = "https://github.com/jacobcowanr/InfinityKeys/releases/tag/omarchy-v0.3.9";
export const repoUrl = "https://github.com/jacobcowanr/InfinityKeys";
export const discordInviteUrl = "https://discord.gg/B5VYZBbZa";

export function siteUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:43123";
}
