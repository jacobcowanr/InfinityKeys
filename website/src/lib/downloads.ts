export type StorageObject = {
  name: string;
  id: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  metadata?: { size?: number } | null;
};

export type LatestDownload = {
  name: string;
  size: number | null;
  updatedAt: string | null;
  checksumName: string | null;
};

function stamp(object: StorageObject): number {
  const raw = object.updated_at || object.created_at || "";
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Pick the newest build file. Checksum sidecars are not themselves builds. */
export function pickLatestDownload(objects: StorageObject[]): LatestDownload | null {
  const files = objects.filter((object) => object.id && object.name && !object.name.endsWith("/"));
  const checksums = new Set(
    files.filter((file) => file.name.toLowerCase().endsWith(".sha256")).map((file) => file.name),
  );
  const builds = files.filter((file) => !file.name.toLowerCase().endsWith(".sha256"));
  if (builds.length === 0) return null;
  builds.sort((a, b) => stamp(b) - stamp(a));
  const latest = builds[0];
  const sibling = `${latest.name}.sha256`;
  const swapped = latest.name.replace(/\.[^.]+$/, ".sha256");
  const checksumName = checksums.has(sibling) ? sibling : checksums.has(swapped) ? swapped : null;
  return {
    name: latest.name,
    size: typeof latest.metadata?.size === "number" ? latest.metadata.size : null,
    updatedAt: latest.updated_at ?? latest.created_at ?? null,
    checksumName,
  };
}

export function parseSha256(text: string): string | null {
  const match = text.match(/\b[a-fA-F0-9]{64}\b/);
  return match ? match[0].toLowerCase() : null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 10 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** One file attached to a GitHub release, as the releases API returns it. */
export type GitHubAsset = {
  name: string;
  browser_download_url: string;
  size: number;
  digest?: string | null;
};

export type PlatformDownload = {
  platform: "macOS" | "Windows" | "Linux";
  label: string;
  arch: "x64" | "Arm64" | "x64 + Arm64";
  name: string;
  href: string;
  sizeLabel: string;
  sha256: string | null;
};

const KINDS: { platform: PlatformDownload["platform"]; label: string; test: RegExp; order: number }[] = [
  { platform: "macOS", label: "Disk image (.dmg)", test: /\.dmg$/i, order: 0 },
  { platform: "macOS", label: "App archive (.zip)", test: /-mac\.zip$/i, order: 1 },
  { platform: "Windows", label: "Installer (.exe)", test: /setup.*\.exe$/i, order: 2 },
  { platform: "Windows", label: "Portable (.zip)", test: /-win\.zip$/i, order: 3 },
  { platform: "Linux", label: "AppImage", test: /\.appimage$/i, order: 4 },
  { platform: "Linux", label: "Debian/Ubuntu (.deb)", test: /\.deb$/i, order: 5 },
];

/** Installers for every OS from one release, in a fixed order. Blockmaps and update metadata are skipped. */
export function pickPlatformDownloads(assets: GitHubAsset[]): PlatformDownload[] {
  const picked: (PlatformDownload & { order: number })[] = [];
  for (const asset of assets) {
    const kind = KINDS.find((k) => k.test.test(asset.name));
    if (!kind) continue;
    const arm = /arm64|aarch64/i.test(asset.name);
    // The Windows Setup .exe without an arch in its name carries both builds.
    const arch: PlatformDownload["arch"] = kind.label === "Installer (.exe)" && !arm ? "x64 + Arm64" : arm ? "Arm64" : "x64";
    picked.push({
      platform: kind.platform,
      label: kind.label,
      arch,
      name: asset.name,
      href: asset.browser_download_url,
      sizeLabel: formatBytes(asset.size),
      sha256: asset.digest?.startsWith("sha256:") ? parseSha256(asset.digest.slice(7)) : null,
      order: kind.order * 2 + (arm ? 1 : 0),
    });
  }
  picked.sort((a, b) => a.order - b.order);
  return picked.map((p) => ({
    platform: p.platform,
    label: p.label,
    arch: p.arch,
    name: p.name,
    href: p.href,
    sizeLabel: p.sizeLabel,
    sha256: p.sha256,
  }));
}
