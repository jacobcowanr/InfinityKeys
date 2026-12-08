// One-click "Star on GitHub": the visitor signs in with GitHub through the
// InfinityKeys star app (its only permission is Starring), we star the repo with
// that one-time token, then revoke the token. Nothing is stored.
// Server-only: reads the app's client secret from the environment.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const STAR_OWNER = "jacobcowanr";
export const STAR_REPO = "InfinityKeys";
export const STAR_COOKIE = "ik_star";
export const STARS_TAG = "github-stars";
export const STAR_COOKIE_MAX_AGE = 600; // the visitor has 10 minutes on GitHub's approval page

export type StarConfig = { clientId: string; clientSecret: string };
export type StarResult = "done" | "cancelled" | "error";

/** The star app's credentials, or null when it isn't set up (the button then just links to the repo). */
export function starConfig(env: Record<string, string | undefined> = process.env): StarConfig | null {
  const clientId = env.GITHUB_STAR_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_STAR_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Only a plain same-site path survives, so the return trip can't be used as an open redirect. */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw || raw.length > 200) return "/";
  return /^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?)?$/.test(raw) ? raw : "/";
}

export function withStarResult(path: string, result: StarResult): string {
  return `${safeReturnPath(path)}?star=${result}`;
}

const b64url = (buf: Buffer) => buf.toString("base64url");

/** A fresh CSRF state plus a PKCE verifier/challenge pair. */
export function newStarSession() {
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { state, verifier, challenge };
}

export function encodeStarCookie(v: { state: string; verifier: string; from: string }): string {
  return b64url(Buffer.from(JSON.stringify(v)));
}

export function decodeStarCookie(raw: string | undefined): { state: string; verifier: string; from: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (typeof v?.state !== "string" || typeof v?.verifier !== "string" || typeof v?.from !== "string") return null;
    return { state: v.state, verifier: v.verifier, from: safeReturnPath(v.from) };
  } catch {
    return null;
  }
}

export function sameState(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function authorizeUrl(cfg: StarConfig, redirectUri: string, state: string, challenge: string): string {
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

/** Trade the one-time code for a user access token. Returns null on any failure. */
export async function exchangeCode(cfg: StarConfig, code: string, redirectUri: string, verifier: string): Promise<string | null> {
  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.access_token === "string" && body.access_token ? body.access_token : null;
  } catch {
    return null;
  }
}

const apiHeaders = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

/** Star the repo as the signed-in visitor. GitHub answers 204 (also when it was already starred). */
export async function starRepo(token: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.github.com/user/starred/${STAR_OWNER}/${STAR_REPO}`, {
      method: "PUT",
      headers: { ...apiHeaders, Authorization: `Bearer ${token}`, "Content-Length": "0" },
      cache: "no-store",
    });
    return res.status === 204;
  } catch {
    return false;
  }
}

/** Revoke the token straight away; we never keep it. Best effort. */
export async function revokeToken(cfg: StarConfig, token: string): Promise<void> {
  try {
    await fetch(`https://api.github.com/applications/${encodeURIComponent(cfg.clientId)}/token`, {
      method: "DELETE",
      headers: {
        ...apiHeaders,
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`,
      },
      body: JSON.stringify({ access_token: token }),
      cache: "no-store",
    });
  } catch {
    // The token is short-lived and only allowed to star; a failed revoke isn't worth an error page.
  }
}
