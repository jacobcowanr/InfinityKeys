import assert from "node:assert/strict";
import { test } from "vitest";
import { passphraseSaltChanged } from "./vault-session";

test("a changed persisted salt requires an unlocked tab to lock", () => {
  assert.equal(passphraseSaltChanged("old-salt", "new-salt"), true);
  assert.equal(passphraseSaltChanged("same-salt", "same-salt"), false);
});
