// Step 2 of one-click starring: GitHub sends the visitor back here. Check the
// state, trade the code for a token, star the repo, revoke the token, go back.
import { NextResponse, type NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import {
  STAR_COOKIE,
  STARS_TAG,
  decodeStarCookie,
  exchangeCode,
  revokeToken,
  sameState,
  starConfig,
  starRepo,
  withStarResult,
  type StarResult,
} from "@/lib/github-star";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const saved = decodeStarCookie(request.cookies.get(STAR_COOKIE)?.value);
  const back = (result: StarResult) => {
    const res = NextResponse.redirect(new URL(withStarResult(saved?.from ?? "/", result), url.origin));
    res.headers.set("Cache-Control", "no-store");
    res.cookies.set(STAR_COOKIE, "", { path: "/api/star", maxAge: 0 });
    return res;
  };

  const cfg = starConfig();
  if (!cfg || !saved || !sameState(saved.state, url.searchParams.get("state"))) return back("error");
  if (url.searchParams.get("error")) return back("cancelled"); // the visitor chose Cancel on GitHub
  const code = url.searchParams.get("code");
  if (!code) return back("error");

  const token = await exchangeCode(cfg, code, `${url.origin}/api/star/callback`, saved.verifier);
  if (!token) return back("error");
  const starred = await starRepo(token);
  await revokeToken(cfg, token);
  if (!starred) return back("error");

  revalidateTag(STARS_TAG, { expire: 0 }); // the next page load shows the new count
  return back("done");
}
