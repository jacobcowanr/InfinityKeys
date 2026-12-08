import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { decodeStarCookie, encodeStarCookie, newStarSession, safeReturnPath, sameState, starConfig, withStarResult } from "./github-star";

describe("github star helpers", () => {
  it("is off until both app values are set", () => {
    expect(starConfig({})).toBeNull();
    expect(starConfig({ GITHUB_STAR_CLIENT_ID: "Iv1.acme" })).toBeNull();
    expect(starConfig({ GITHUB_STAR_CLIENT_ID: "Iv1.acme", GITHUB_STAR_CLIENT_SECRET: "s" })).toEqual({ clientId: "Iv1.acme", clientSecret: "s" });
  });

  it("only returns visitors to plain same-site paths", () => {
    for (const ok of ["/", "/features", "/how-it-works/", "/a/b_c-d"]) expect(safeReturnPath(ok)).toBe(ok);
    for (const bad of [null, "", "//evil.example", "https://evil.example", "/\\evil", "/x?y=1", "/x#y", "/../x", "javascript:alert(1)", "/" + "a".repeat(250)]) {
      expect(safeReturnPath(bad)).toBe("/");
    }
    expect(withStarResult("//evil.example", "done")).toBe("/?star=done");
  });

  it("makes a PKCE S256 pair and a round-trippable cookie", () => {
    const { state, verifier, challenge } = newStarSession();
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(state).not.toBe(newStarSession().state);
    expect(decodeStarCookie(encodeStarCookie({ state, verifier, from: "/features" }))).toEqual({ state, verifier, from: "/features" });
    expect(decodeStarCookie(encodeStarCookie({ state, verifier, from: "//evil.example" }))?.from).toBe("/");
    expect(decodeStarCookie("not-json")).toBeNull();
    expect(decodeStarCookie(undefined)).toBeNull();
  });

  it("compares state exactly", () => {
    expect(sameState("abc", "abc")).toBe(true);
    expect(sameState("abc", "abd")).toBe(false);
    expect(sameState("abc", "abcd")).toBe(false);
    expect(sameState("abc", null)).toBe(false);
  });
});
