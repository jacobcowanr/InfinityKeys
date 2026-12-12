import { Suspense } from "react";
import { publicMetadata } from "@/lib/seo";
import { omarchyReleaseUrl } from "@/lib/site";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { WaitlistForm } from "@/components/waitlist-form";
import { pickPlatformDownloads, type GitHubAsset, type PlatformDownload } from "@/lib/downloads";

export const metadata = publicMetadata("/download",
  "Download for Mac, Windows, and Linux",
  "Get the latest InfinityKeys desktop app. Choose your platform, check SHA-256, and set up your local AI gateway and encrypted API key vault.",
);

const REPO = "https://github.com/jacobcowanr/InfinityKeys";

export default function DownloadPage() {
  return (
    <>
      <SiteHeader current="download" />
      <main id="content">
        <div className="wrap download-top">
          <h1>Download InfinityKeys</h1>
          <p className="lede">
            The desktop app holds your vault and runs the gateway your agents call. Pick your system.
            The builds aren’t code-signed yet, so each one has a short first-launch note.
          </p>
          <Suspense fallback={<p className="release">Checking the latest release on GitHub…</p>}>
            <OsDownloads />
          </Suspense>
          <p className="download-next">
            <Link href="/whats-new">What’s new in the GitHub 0.3.11 release?</Link> Compare desktop features and see the latest changes.
          </p>
          <p className="download-next">
            <strong>Release channels &amp; pricing:</strong> GitHub Releases and the Microsoft Store are separate channels with separate packaging and approval schedules, so version numbers can differ. The InfinityKeys app and local gateway are free (MIT); hosted provider APIs and linked GPU servers bill your own provider accounts.
          </p>
          <p className="download-next">
            Installed it? The <Link href="/quick-start">quick start</Link> takes you from your first
            provider key to a working request in four steps.
          </p>
        </div>
        <div className="wrap">
          <WaitlistForm />
        </div>
      </main>
      <SiteFooter />
    </>
  );
}

type GitHubRelease = { tag: string; url: string; published: string | null; downloads: PlatformDownload[] };

// The one release source for every OS: the latest GitHub release gives the version, the files and their SHA-256.
async function loadGitHubRelease(): Promise<GitHubRelease | null> {
  try {
    const response = await fetch("https://api.github.com/repos/jacobcowanr/InfinityKeys/releases/latest", {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "InfinityKeys-Web/2.0", "X-GitHub-Api-Version": "2022-11-28" },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(5000),
    });
    // 404 means the repository has no published release yet.
    if (response.status === 404) return { tag: "", url: `${REPO}/releases`, published: null, downloads: [] };
    if (!response.ok) return null;
    const json = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      published_at?: string;
      assets?: GitHubAsset[];
    };
    // Only link files that live under this repository's releases.
    const assets = (json.assets ?? []).filter((a) => a.browser_download_url?.startsWith(`${REPO}/releases/download/`));
    const url = json.html_url?.startsWith(`${REPO}/releases/`) ? json.html_url : `${REPO}/releases`;
    return { tag: json.tag_name ?? "", url, published: json.published_at ?? null, downloads: pickPlatformDownloads(assets) };
  } catch {
    return null;
  }
}

const OS: { platform: PlatformDownload["platform"]; id: string; name: string; note: string; steps: React.ReactNode[] }[] = [
  {
    platform: "macOS",
    id: "mac",
    name: "macOS",
    note: "Apple Silicon (M1 and later).",
    steps: [
      <>Open the disk image and drag InfinityKeys into Applications.</>,
      <>Open InfinityKeys once from Applications, then dismiss the warning.</>,
      <>
        Go to <strong>System Settings → Privacy &amp; Security</strong> and click{" "}
        <strong>Open Anyway</strong>.
      </>,
      <>
        If macOS still says the app is damaged, run this once in Terminal:{" "}
        <code>xattr -dr com.apple.quarantine /Applications/InfinityKeys.app</code>
      </>,
    ],
  },
  {
    platform: "Windows",
    id: "windows",
    name: "Windows",
    note: "x64 or Arm64. Windows Hello requires Windows 11.",
    steps: [
      <>
        Run the Setup <code>.exe</code>, or extract the portable <code>.zip</code>.
      </>,
      <>
        If SmartScreen warns about the unsigned build, verify its SHA-256 first. Then you can choose <strong>More info → Run anyway</strong>.
      </>,
      <>For Windows Hello, set an app passcode in <strong>Settings → Security</strong>, then turn on Windows Hello. The app passcode remains your fallback.</>,
      <>For future releases, use <strong>Settings → Check for updates</strong>. Downloads install manually.</>,
    ],
  },
  {
    platform: "Linux",
    id: "linux",
    name: "Linux",
    note: "x64 or Arm64.",
    steps: [
      <>
        AppImage: <code>chmod +x InfinityKeys-*.AppImage</code>, then run it.
      </>,
      <>
        Debian or Ubuntu: <code>sudo apt install ./infinitykeys_*.deb</code>
      </>,
    ],
  },
];

async function OsDownloads() {
  const release = await loadGitHubRelease();
  const downloads = release?.downloads ?? [];
  if (!release || downloads.length === 0) {
    return (
      <p className="release">
        {release ? "No installers are published yet." : "GitHub releases could not be read right now."} See{" "}
        <a href={`${REPO}/releases`}>all releases on GitHub</a>.
      </p>
    );
  }
  const version = release.tag.replace(/^v/, "");
  const published = release.published
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(release.published))
    : null;
  const available = OS.filter((os) => downloads.some((d) => d.platform === os.platform));
  return (
    <>
      <nav className="os-jump" aria-label="Choose your system">
        {available.map((os) => (
          <a key={os.id} className="button button-quiet" href={`#${os.id}`}>
            {os.name}
          </a>
        ))}
      </nav>
      <p className="release-line">
        Version <strong>{version || "latest"}</strong>
        {published ? <>, released {published}</> : null}. Every file comes from the{" "}
        <a href={release.url}>{release.tag || "latest"} release on GitHub</a>.
      </p>
      <div className="os-grid">
        {OS.map((os) => {
          const files = downloads.filter((d) => d.platform === os.platform);
          if (files.length === 0) return null;
          const [main, ...rest] = files;
          return (
            <section key={os.id} id={os.id} className="os-card" aria-labelledby={`${os.id}-h`}>
              <h2 id={`${os.id}-h`}>{os.name}</h2>
              <p className="fine">{os.note}</p>
              <a className="button os-main" href={main.href}>
                Download for {os.name === "macOS" ? "Mac" : os.name}
              </a>
              <p className="os-file">
                {main.label}, {main.arch}, {main.sizeLabel}
              </p>
              {rest.length ? (
                <ul className="platform-downloads">
                  {rest.map((d) => (
                    <li key={d.name}>
                      <a href={d.href}>{d.label}</a>
                      <span>
                        {d.arch}, {d.sizeLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <details className="os-sums">
                <summary>SHA-256 checksums</summary>
                <dl>
                  {files.map((d) => (
                    <div key={d.name}>
                      <dt>{d.name}</dt>
                      <dd className="mono">{d.sha256 ?? "Not published for this file."}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              {os.id === "linux" ? (
                <p className="fine"><a href={omarchyReleaseUrl}>Native Arch and Omarchy packages</a>: x86_64 and ARM64, with Omarchy theme following. These are separate from the AppImage and Debian packages.</p>
              ) : null}
              <h3>First launch</h3>
              <ol className="steps-ordered">
                {os.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>
      <p className="fine">
        The builds are not publisher-signed. Download only from the official release and verify the SHA-256 before opening the file.
      </p>
    </>
  );
}
