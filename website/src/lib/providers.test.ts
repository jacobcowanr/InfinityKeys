import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ProviderOptions } from "../components/vault/provider-field";
import { filterProviders, OTHER_PROVIDER, PROVIDERS } from "./providers";

const REQUIRED = [
  "Anthropic (Claude)",
  "OpenAI",
  "Google AI Studio (Gemini)",
  "xAI (Grok)",
  "Mistral",
  "Groq",
  "Cohere",
  "Perplexity",
  "DeepSeek",
  "OpenRouter",
  "Together AI",
  "Fireworks AI",
  "Hugging Face Router",
  "Replicate",
  "ElevenLabs",
  "GitHub (Models + API)",
  "Vercel",
  "Supabase",
  "Stripe",
  "AWS",
  "Cloudflare (Workers AI / API token)",
  OTHER_PROVIDER,
];

describe("provider list", () => {
  test("includes every provider the desktop app is expected to offer", () => {
    for (const name of REQUIRED) {
      expect(PROVIDERS).toContain(name);
    }
  });

  test("an empty search renders every provider", () => {
    const visible = filterProviders("");
    expect(visible).toEqual([...PROVIDERS]);
    const html = renderToStaticMarkup(createElement(ProviderOptions, { names: visible }));
    const options = html.match(/role="option"/g) ?? [];
    expect(options).toHaveLength(PROVIDERS.length);
    for (const name of PROVIDERS) {
      expect(html).toContain(name);
    }
  });

  test("search finds Claude inside the Anthropic name", () => {
    expect(filterProviders("claude")).toContain("Anthropic (Claude)");
    expect(filterProviders("grok")).toContain("xAI (Grok)");
  });
});
