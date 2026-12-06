export const AGENTS = [
  { id: "claude-code", name: "Claude Code", where: "Shell profile (~/.zshrc), or env in ~/.claude/settings.json" },
  { id: "codex", name: "Codex CLI", where: "~/.codex/config.toml, plus the env var in your shell profile" },
  { id: "cursor", name: "Cursor", where: "Cursor → Settings → Models → API Keys" },
  { id: "hermes", name: "Hermes Agent", where: "~/.hermes/config.yaml" },
  { id: "opencode", name: "OpenCode", where: "~/.config/opencode/opencode.json" },
  { id: "aider", name: "Aider", where: "Command line, or ~/.aider.conf.yml" },
  { id: "continue", name: "Continue", where: "~/.continue/config.yaml" },
  { id: "cline", name: "Cline", where: "Cline → Settings → API Provider" },
  { id: "generic", name: "Any chat-API (/v1) client", where: "Environment variables / SDK options" },
] as const;

export function maskKey(key = ""): string {
  return key.length > 12 ? `${key.slice(0, 5)}…${key.slice(-4)}` : "••••";
}

export function agentSnippet(
  id: string,
  { baseUrl, key, model = "auto" }: { baseUrl: string; key: string; model?: string },
): { text: string; note: string } {
  const v1 = `${baseUrl}/v1`;
  const anth = `${baseUrl}/anthropic`;
  switch (id) {
    case "claude-code":
      return {
        text: `export ANTHROPIC_BASE_URL=${anth}\nexport ANTHROPIC_AUTH_TOKEN=${key}\nclaude`,
        note: "Uses the /anthropic route on the desktop app. Unset ANTHROPIC_API_KEY if it is set, or Claude Code may prefer it.",
      };
    case "cursor":
      return {
        text: `OpenAI API Key:          ${key}\nOverride OpenAI Base URL: ${v1}\nModel name to add:       ${model}`,
        note: "Cursor sends custom-endpoint requests from its own servers, so 127.0.0.1 is not reachable. That limit is in the desktop app too.",
      };
    case "hermes":
      return {
        text: `hermes chat --provider custom --base-url ${v1} --api-key ${key} -m ${model}`,
        note: "The Mac app can also write this into ~/.hermes/config.yaml. This website only shows the snippet.",
      };
    default:
      return {
        text: `export OPENAI_BASE_URL=${v1}\nexport OPENAI_API_KEY=${key}`,
        note: "Model auto uses each chain entry's model. The gateway that serves this URL runs in the desktop app.",
      };
  }
}

export const MCP_TOOLS = [
  "list_keys",
  "get_universal_endpoint",
  "get_secret",
  "add_key",
  "check_key",
  "check_all_keys",
  "get_fallback_chain",
  "set_fallback_chain",
  "list_free_providers",
  "health_report",
  "usage_summary",
  "search_audit",
];

export function mcpJsonSnippet(): string {
  return JSON.stringify(
    {
      mcpServers: {
        infinitykeys: {
          command: "/Applications/InfinityKeys.app/Contents/MacOS/InfinityKeys",
          args: ["--mcp"],
          env: { ELECTRON_RUN_AS_NODE: "1" },
        },
      },
    },
    null,
    2,
  );
}
