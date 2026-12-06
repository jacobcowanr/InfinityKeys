// Live smoke test against production. Opt-in: LIVE=1 npx vitest run src/live/smoke.test.mts
// Optional: SIGNUP_EMAIL=<non-owner address> SUPABASE_URL=... SUPABASE_ANON_KEY=... to also test signup delivery.
// Keys come from your shell only; nothing is stored in the project.
import { describe, expect, it } from "vitest";

const BASE = process.env.SITE_URL ?? "https://infinitykeys.app";
const live = process.env.LIVE === "1";
const d = live ? describe : describe.skip;

d("infinitykeys.app live smoke", () => {
  for (const path of ["/", "/download", "/vault", "/about"]) {
    it(`GET ${path} is 200`, async () => {
      const res = await fetch(BASE + path);
      expect(res.status).toBe(200);
    });
  }

  it("auth callback without a code redirects to /vault?auth=error, not 500", async () => {
    const res = await fetch(`${BASE}/auth/callback`, { redirect: "manual" });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/vault?auth=error");
  });

  it("passkey API refuses wrong origin and anonymous callers", async () => {
    const wrong = await fetch(`${BASE}/api/vault/passkey`, {
      method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    });
    expect(wrong.status).toBe(403);
    const anon = await fetch(`${BASE}/api/vault/passkey`, {
      method: "POST", headers: { origin: BASE, "content-type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    });
    expect(anon.status).toBe(401);
  });

  it("passkey API rejects GET", async () => {
    expect((await fetch(`${BASE}/api/vault/passkey`)).status).toBe(405);
  });

  it("download DMG link on /download responds", async () => {
    const html = await (await fetch(`${BASE}/download`)).text();
    const m = html.match(/https:\/\/[^"']+\.dmg/);
    expect(m, "DMG link present").toBeTruthy();
    const head = await fetch(m![0], { method: "HEAD" });
    expect(head.status).toBe(200);
  });

  const { SIGNUP_EMAIL, SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
  (SIGNUP_EMAIL && SUPABASE_URL && SUPABASE_ANON_KEY ? it : it.skip)(
    "signup for a non-owner address returns 200 (Resend out of test mode)", async () => {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY!, "content-type": "application/json" },
        body: JSON.stringify({ email: SIGNUP_EMAIL, password: `Tmp-${crypto.randomUUID()}` }),
      });
      expect(res.status).toBe(200);
    });
});
