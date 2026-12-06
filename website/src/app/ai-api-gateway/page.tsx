import { ProductUseCase } from "@/components/product-use-case";
import { publicMetadata } from "@/lib/seo";

export const metadata = publicMetadata("/ai-api-gateway",
  "Local AI API Gateway with Provider Failover",
  "Give AI tools one local API endpoint. Route across compatible providers, fail over when a key stops working, and see which provider answered.",
);

export default function GatewayPage() {
  return <ProductUseCase
    kicker="Local AI API gateway"
    title="When a provider fails, your next key can answer."
    intro="A revoked key or exhausted credits shouldn’t force you to reconfigure your editor. InfinityKeys lets your AI tools use one local endpoint and routes a failed request to the next compatible key in your chain."
    proof={{ href: "/how-it-works#walkthrough", label: "Watch the real failover demo" }}
    heading="From one key to a reliable fallback chain"
    steps={[
      { title: "Connect your tool once", text: "Point your client at the local InfinityKeys gateway. It offers OpenAI-compatible, Anthropic-compatible, and Gemini-compatible routes. The request still needs a provider and model that support the features you use." },
      { title: "Choose which providers may answer", text: "Order your keys or define named model combos. Use context-fit routing to choose a model with room for the request. Guardrails and scoped keys let you set additional boundaries." },
      { title: "Watch the same request recover", text: "In the recorded OpenCode run, the first key is revoked and returns a 401. The next provider answers, without changing the API endpoint in OpenCode." },
      { title: "See what actually handled it", text: "Inspect provider activity and response headers to see which route answered and how many attempts it took. Key health checks make it easier to spot a route that needs attention." },
    ]}
    limits="The gateway starts on your machine. Hosted routes still send requests to the provider you choose and can incur charges. Failover only works when an eligible route is available. For private cross-device access, use a separate network key over Tailscale."
    related={[{href:"/quick-start",label:"Send a test request"},{href:"/api-key-vault",label:"Explore the encrypted vault"},{href:"/tailscale-setup",label:"Connect over Tailscale"}]}
  />;
}
