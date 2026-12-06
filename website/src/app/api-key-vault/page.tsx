import { ProductUseCase } from "@/components/product-use-case";
import { publicMetadata } from "@/lib/seo";

export const metadata = publicMetadata("/api-key-vault",
  "Encrypted Local API Key Vault for AI Tools",
  "Store provider keys and other credentials in a local encrypted vault. Scope AI agent access, monitor key health, and make encrypted recovery backups.",
);

export default function VaultPage() {
  return <ProductUseCase
    kicker="Encrypted API key vault"
    title="Give agents access without giving them your provider keys."
    intro="Keep credentials in one encrypted desktop vault instead of copying them into every agent, editor, or project. Use InfinityKeys’ gateway to pass along requests without handing the agent the underlying key."
    proof={{ href: "/security", label: "Read how keys are protected" }}
    heading="Store, scope, and recover your keys"
    steps={[
      { title: "Organize the credentials you use", text: "Store provider API keys, OAuth credentials, and supported cloud credentials. Search the alphabetical provider catalog, check key health, and keep storage-only entries out of chat routing." },
      { title: "Give each agent its own boundary", text: "Use a scoped agent key when a tool only needs specific providers, models, or budgets. Revoke one tool’s access without rotating every provider key." },
      { title: "Know when a key needs attention", text: "Health checks, expiry reminders, audit history, and Agent Monitor help find old or failing keys without putting their raw values in an agent report." },
      { title: "Recover without copying raw keys", text: "Make an encrypted recovery backup and keep its passphrase somewhere safe. Use Touch ID on supported Macs or Windows Hello on Windows 11 to unlock the app, with an app passcode as a fallback." },
    ]}
    limits="An app lock is not the same as encrypting the vault’s data key with your own secret. Use the optional vault passphrase for that protection. The Web Vault is a separate browser vault; it does not automatically sync with the desktop."
    related={[{href:"/quick-start",label:"Add your first key"},{href:"/ai-api-gateway",label:"See how failover works"},{href:"/security#windows-hello",label:"Understand the app lock"}]}
  />;
}
