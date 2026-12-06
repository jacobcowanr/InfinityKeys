import assert from "node:assert/strict";
import { test } from "vitest";
import { formatBytes, parseSha256, pickLatestDownload, type StorageObject } from "./downloads";

const objects: StorageObject[] = [
  {
    name: "InfinityKeys-0.9.dmg",
    id: "old",
    updated_at: "2026-01-01T00:00:00.000Z",
    metadata: { size: 1000 },
  },
  {
    name: "InfinityKeys-1.2.dmg",
    id: "new",
    updated_at: "2026-02-01T00:00:00.000Z",
    metadata: { size: 52_428_800 },
  },
  {
    name: "InfinityKeys-1.2.dmg.sha256",
    id: "sum",
    updated_at: "2026-02-01T00:00:01.000Z",
    metadata: { size: 64 },
  },
  { name: "folder", id: null, updated_at: "2026-03-01T00:00:00.000Z" },
];

test("picks the newest build and its matching checksum, ignoring folders", () => {
  const latest = pickLatestDownload(objects);
  assert.equal(latest?.name, "InfinityKeys-1.2.dmg");
  assert.equal(latest?.checksumName, "InfinityKeys-1.2.dmg.sha256");
  assert.equal(latest?.size, 52_428_800);
});

test("parses a sha256 file that is either a bare hash or hash plus filename", () => {
  assert.equal(parseSha256("abc"), null);
  const hash = "ab".repeat(32);
  assert.equal(parseSha256(`${hash}  InfinityKeys-1.2.dmg\n`), hash);
  assert.equal(parseSha256(hash.toUpperCase()), hash);
});

test("formats byte sizes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2 KB");
  assert.equal(formatBytes(52_428_800), "50 MB");
});
