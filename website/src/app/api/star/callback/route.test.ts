import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const revalidateTag = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag: (...a: unknown[]) => revalidateTag(...a) }));

import { GET as start } from "../route";
import { GET as callback } from "./route";

const ORIGIN = "https://site.example";
const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
let starStatus = 204;
let tokenBody: Record<string, unknown> = { access_token: "ghu_fakefakefake" };

beforeEach(() => {
  calls.length = 0;
  starStatus = 204;
  tokenBody = { access_token: "ghu_fakefakefake" };
  revalidateTag.mockClear();
  process.env.GITHUB_STAR_CLIENT_ID = "Iv1.acmeclient";
  process.env.GITHUB_STAR_CLIENT_SECRET = "acme-test-secret";
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body as string });
    if (url.endsWith("/login/oauth/access_token")) return new Response(JSON.stringify(tokenBody), { status: 200 });
    if (url.includes("/user/starred/")) return new Response(null, { status: starStatus });
    if (url.includes("/applications/")) return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GITHUB_STAR_CLIENT_ID;
  delete process.env.GITHUB_STAR_CLIENT_SECRET;
});

async function begin(from = "/features") {
  const res = await start(new NextRequest(`${ORIGIN}/api/star?from=${encodeURIComponent(from)}`));
  const loc = new URL(res.headers.get("location")!);
  const cookie = res.cookies.get("ik_star")!;
  return { res, loc, state: loc.searchParams.get("state")!, cookie: `ik_star=${cookie.value}`, cookieOpts: cookie };
}
const back = (query: string, cookie?: string) =>
  callback(new NextRequest(`${ORIGIN}/api/star/callback?${query}`, cookie ? { headers: { cookie } } : undefined));

it("without the app configured, the button goes straight to the repo", async () => {
  delete process.env.GITHUB_STAR_CLIENT_ID;
  const res = await start(new NextRequest(`${ORIGIN}/api/star`));
  expect(res.headers.get("location")).toBe("https://github.com/jacobcowanr/InfinityKeys");
  expect(res.cookies.get("ik_star")).toBeUndefined();
});

it("start sends the visitor to GitHub with state, PKCE and a locked-down cookie", async () => {
  const { loc, state, cookieOpts } = await begin();
  expect(loc.origin + loc.pathname).toBe("https://github.com/login/oauth/authorize");
  expect(loc.searchParams.get("client_id")).toBe("Iv1.acmeclient");
  expect(loc.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/star/callback`);
  expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
  expect(state.length).toBeGreaterThan(20);
  expect(cookieOpts.httpOnly).toBe(true);
  expect(cookieOpts.secure).toBe(true);
  expect(cookieOpts.sameSite).toBe("lax");
  expect(cookieOpts.path).toBe("/api/star");
  expect(loc.toString()).not.toContain("acme-test-secret");
});

it("a good round trip stars the repo, revokes the token and returns to the page", async () => {
  const { state, cookie } = await begin("/features");
  const res = await back(`code=abc123&state=${state}`, cookie);
  expect(res.headers.get("location")).toBe(`${ORIGIN}/features?star=done`);
  expect(res.cookies.get("ik_star")?.value).toBe("");
  const [exchange, star, revoke] = calls;
  expect(JSON.parse(exchange.body!)).toMatchObject({ client_id: "Iv1.acmeclient", code: "abc123", redirect_uri: `${ORIGIN}/api/star/callback` });
  expect(JSON.parse(exchange.body!).code_verifier).toBeTruthy();
  expect(star.method).toBe("PUT");
  expect(star.url).toBe("https://api.github.com/user/starred/jacobcowanr/InfinityKeys");
  expect(star.headers.Authorization).toBe("Bearer ghu_fakefakefake");
  expect(revoke.method).toBe("DELETE");
  expect(revoke.url).toBe("https://api.github.com/applications/Iv1.acmeclient/token");
  expect(JSON.parse(revoke.body!)).toEqual({ access_token: "ghu_fakefakefake" });
  expect(revalidateTag).toHaveBeenCalledWith("github-stars", { expire: 0 });
});

it("rejects a missing or wrong state without calling GitHub", async () => {
  const { cookie } = await begin();
  expect((await back("code=abc&state=forged", cookie)).headers.get("location")).toBe(`${ORIGIN}/features?star=error`);
  expect((await back("code=abc&state=anything")).headers.get("location")).toBe(`${ORIGIN}/?star=error`);
  expect(calls).toHaveLength(0);
});

it("a visitor who cancels on GitHub comes back with no star", async () => {
  const { state, cookie } = await begin("/");
  const res = await back(`error=access_denied&state=${state}`, cookie);
  expect(res.headers.get("location")).toBe(`${ORIGIN}/?star=cancelled`);
  expect(calls).toHaveLength(0);
});

it("a refused star still revokes the token and reports an error", async () => {
  starStatus = 403;
  const { state, cookie } = await begin("/");
  const res = await back(`code=abc&state=${state}`, cookie);
  expect(res.headers.get("location")).toBe(`${ORIGIN}/?star=error`);
  expect(calls.map((c) => c.method)).toEqual(["POST", "PUT", "DELETE"]);
  expect(revalidateTag).not.toHaveBeenCalled();
});

it("a failed code exchange stops before starring", async () => {
  tokenBody = { error: "bad_verification_code" };
  const { state, cookie } = await begin("/");
  expect((await back(`code=abc&state=${state}`, cookie)).headers.get("location")).toBe(`${ORIGIN}/?star=error`);
  expect(calls).toHaveLength(1);
});
