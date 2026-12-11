"use client";

import { useEffect, useRef } from "react";

// Pairs with formGuard() in src/lib/form-guard.ts: an offscreen honeypot
// input bots auto-fill, and a mount timestamp (set via ref, after hydration)
// so the action can reject instant (bot) submissions.
export function GuardFields() {
  const tsRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (tsRef.current) {
      tsRef.current.value = String(Date.now());
    }
  }, []);

  return (
    <div
      aria-hidden="true"
      style={{ position: "absolute", left: "-9999px", top: 0, width: 0, height: 0, overflow: "hidden" }}
    >
      <label htmlFor="guard-website">Leave this field empty</label>
      <input id="guard-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      <input name="ts" type="hidden" ref={tsRef} />
    </div>
  );
}
