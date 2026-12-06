import type { MetadataRoute } from "next";
import { publicOrigin, publicPages } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPages.map((path) => ({ url: new URL(path, publicOrigin).href }));
}
