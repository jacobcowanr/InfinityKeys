import assert from "node:assert/strict";
import { test } from "vitest";
import { pickPlatformDownloads, type GitHubAsset } from "./downloads";

const url = (name: string) => `https://github.com/jacobcowanr/InfinityKeys/releases/download/v0.3.3/${name}`;
const asset = (name: string, size = 100 * 1024 * 1024, digest?: string): GitHubAsset => ({
  name,
  browser_download_url: url(name),
  size,
  digest,
});

test("sorts macOS, Windows and Linux files and skips blockmaps", () => {
  const picked = pickPlatformDownloads([
    asset("infinitykeys_0.3.3_arm64.deb"),
    asset("InfinityKeys-0.3.3-arm64.dmg"),
    asset("InfinityKeys-0.3.3-arm64-mac.zip"),
    asset("InfinityKeys-0.3.3.AppImage"),
    asset("InfinityKeys.Setup.0.3.3.exe.blockmap"),
    asset("InfinityKeys-0.3.3-arm64-win.zip"),
    asset("InfinityKeys.Setup.0.3.3.exe", 200 * 1024 * 1024, "sha256:" + "A".repeat(64)),
    asset("InfinityKeys-0.3.3-win.zip"),
    asset("infinitykeys_0.3.3_amd64.deb"),
    asset("InfinityKeys-0.3.3-arm64.AppImage"),
  ]);
  assert.deepEqual(
    picked.map((p) => `${p.platform} ${p.label} ${p.arch}`),
    [
      "macOS Disk image (.dmg) Arm64",
      "macOS App archive (.zip) Arm64",
      "Windows Installer (.exe) x64 + Arm64",
      "Windows Portable (.zip) x64",
      "Windows Portable (.zip) Arm64",
      "Linux AppImage x64",
      "Linux AppImage Arm64",
      "Linux Debian/Ubuntu (.deb) x64",
      "Linux Debian/Ubuntu (.deb) Arm64",
    ],
  );
  const exe = picked.find((p) => p.name === "InfinityKeys.Setup.0.3.3.exe")!;
  assert.equal(exe.sha256, "a".repeat(64));
  assert.equal(exe.sizeLabel, "200 MB");
  assert.equal(exe.href, url("InfinityKeys.Setup.0.3.3.exe"));
  assert.equal(picked[0].sha256, null);
});

test("a Mac-only release still yields the Mac download", () => {
  assert.deepEqual(pickPlatformDownloads([asset("InfinityKeys-0.3.3-arm64.dmg")]).map((p) => p.platform), ["macOS"]);
});

test("skips files that are not installers", () => {
  assert.deepEqual(pickPlatformDownloads([asset("InfinityKeys-0.3.3-arm64.dmg.blockmap"), asset("latest-mac.yml")]), []);
});
