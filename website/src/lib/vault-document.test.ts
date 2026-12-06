import assert from "node:assert/strict";
import { test } from "vitest";
import { demoDocument } from "./demo-vault";
import { healthIssues } from "./diagnostics";
import { normalizeDocument } from "./vault-document";

test("a deleted key is dropped from the fallback chain", () => {
  const doc = demoDocument();
  const chain = doc.chain ?? [];
  assert.ok(chain.length >= 2, "demo vault should have a chain");
  const gone = chain[0].keyId;
  const after = normalizeDocument({ ...doc, entries: doc.entries.filter((entry) => entry.id !== gone) });
  assert.deepEqual(
    after.chain?.map((item) => item.keyId),
    chain.slice(1).map((item) => item.keyId),
  );
});

test("Diagnostics does not count a chain entry with no key as usable", () => {
  const doc = demoDocument();
  const chain = doc.chain ?? [];
  const keep = chain[0].keyId;
  // Every other chain entry points at a key that no longer exists.
  const raw = { ...doc, entries: doc.entries.filter((entry) => entry.id === keep) };
  assert.ok(healthIssues(raw).some((issue) => issue.includes("deleted key")));
  assert.ok(healthIssues(raw).some((issue) => issue.includes("fewer than 2 usable keys")));
});
