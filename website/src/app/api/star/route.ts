// Step 1 of one-click starring: send the visitor to GitHub's approval page.
// Without the star app configured this is just a link to the repo.
import { NextResponse, type NextRequest } from "next/server";
import { repoUrl } from "@/lib/site";
import {
  STAR_COOKIE,
  STAR_COOKIE_MAX_AGE,
  authorizeUrl,
  encodeStarCookie,
  newStarSession,
  safeReturnPath,
  starConfig,
} from "@/lib/github-star";

export async function GET(request: NextRequest) {
  const cfg = starConfig();
  if (!cfg) return NextResponse.redirect(repoUrl);

  const url = new URL(request.url);
  const from = safeReturnPath(url.searchParams.get("from"));
  const redirectUri = `${url.origin}/api/star/callback`;
  const { state, verifier, challenge } = newStarSession();

  const res = NextResponse.redirect(authorizeUrl(cfg, redirectUri, state, challenge));
  res.headers.set("Cache-Control", "no-store");
  res.cookies.set(STAR_COOKIE, encodeStarCookie({ state, verifier, from }), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/star",
    maxAge: STAR_COOKIE_MAX_AGE,
  });
  return res;
}
