import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

import { CATALOG } from "@/lib/catalog";

const auditOrigins = [...new Set(CATALOG.flatMap(({ check }) => {
  if (!check?.url) return [];
  const url = new URL(check.url);
  return url.protocol === "https:" ? [url.origin] : [];
}))].join(" ");

function supabaseConnect(): string {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://xttunmzkwuvpwfxknodd.supabase.co";
  try {
    const url = new URL(raw);
    return `${url.origin} wss://${url.host}`;
  } catch {
    return "https://xttunmzkwuvpwfxknodd.supabase.co wss://xttunmzkwuvpwfxknodd.supabase.co";
  }
}

function contentSecurityPolicy(nonce: string | null): string {
  const isDev = process.env.NODE_ENV === "development";
  const scriptSrc = nonce
    ? `script-src 'self' 'nonce-${nonce}'${isDev ? " 'unsafe-eval'" : ""}`
    : `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`;
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self'",
    "font-src 'self'",
    "worker-src 'self'",
    "frame-src 'self' https://www.youtube-nocookie.com",
    `connect-src 'self' ${supabaseConnect()} ${auditOrigins}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const needsNonce = path === "/vault" || path.startsWith("/vault/") || path.startsWith("/auth/");
  const nonce = needsNonce ? Buffer.from(crypto.randomUUID()).toString("base64") : null;
  const csp = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  if (nonce) requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp);

  try {
    const updated = await updateSession(request, response);
    updated.headers.set("Content-Security-Policy", csp);
    return updated;
  } catch {
    return response;
  }
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|_next/hmr|_next/webpack-hmr|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4|webm|vtt|ico|txt)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
