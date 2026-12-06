import type { Metadata } from "next";
import { connection } from "next/server";
import { Bricolage_Grotesque, Fraunces, IBM_Plex_Mono, Source_Sans_3 } from "next/font/google";
import { publicOrigin, shareImage } from "@/lib/seo";
import "./globals.css";

const display = Fraunces({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-display",
});

const hero = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  weight: "800",
  variable: "--font-hero",
});

const text = Source_Sans_3({
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "600"],
  variable: "--font-text",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  display: "swap",
  weight: ["400", "500"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  metadataBase: new URL(publicOrigin),
  title: {
    default: "InfinityKeys",
    template: "%s · InfinityKeys",
  },
  description: "A local AI API gateway with automatic provider failover and an encrypted API key vault. Free and open source for Mac, Windows, and Linux.",
  openGraph: {
    title: "InfinityKeys | Local AI API Gateway and Key Vault",
    description: "Use one local key. If a provider fails, route the request to the next compatible provider.",
    images: [shareImage],
  },
  twitter: {
    card: "summary_large_image",
    title: "InfinityKeys | Local AI API Gateway and Key Vault",
    description: "Use one local key. If a provider fails, route the request to the next compatible provider.",
    images: [shareImage.url],
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en" className={`${display.variable} ${hero.variable} ${text.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
