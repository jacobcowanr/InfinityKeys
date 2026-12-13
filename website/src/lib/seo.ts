import type { Metadata } from "next";

export const publicOrigin = "https://infinitykeys.app";
export const shareImage = {
  url: "/media/banner.jpg",
  width: 1280,
  height: 720,
  alt: "InfinityKeys, a local AI API gateway and encrypted API key vault",
};
export const publicPages = [
  "/", "/ai-api-gateway", "/api-key-vault", "/local-ai", "/features",
  "/how-it-works", "/quick-start", "/security", "/download", "/whats-new",
  "/tailscale-setup", "/partnerships", "/about", "/vs/infisical",
] as const;

type PagePath = (typeof publicPages)[number];

export function publicMetadata(path: PagePath, title: string, description: string): Metadata {
  const url = new URL(path, publicOrigin).href;
  const shareTitle = `${title} · InfinityKeys`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website", siteName: "InfinityKeys", url,
      title: shareTitle, description, images: [shareImage],
    },
    twitter: {
      card: "summary_large_image", title: shareTitle, description, images: [shareImage.url],
    },
  };
}

export const softwareSchema = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "InfinityKeys",
  url: publicOrigin,
  downloadUrl: `${publicOrigin}/download`,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "macOS (Apple Silicon), Windows (x64 and ARM64), Linux (x64 and ARM64)",
  description: "An open-source local AI API gateway with automatic provider failover and an encrypted desktop API key vault.",
  license: "https://github.com/jacobcowanr/InfinityKeys/blob/main/LICENSE",
  offers: { "@type": "Offer", price: 0, priceCurrency: "USD", url: `${publicOrigin}/download` },
};
