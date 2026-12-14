# Hermes Agent 1.0 compatibility

InfinityKeys 3.13.4 uses a custom OpenAI-compatible endpoint for Hermes.

- The launch environment pairs `OPENAI_BASE_URL` with `OPENAI_API_KEY`. The command uses `hermes chat --provider custom --base-url … -m …`; the key is absent from its arguments. Hermes only sends an OpenAI environment key to an endpoint whose base URL matches. See the [tagged 1.0 runtime resolver](https://github.com/NousResearch/hermes-agent/blob/v1.0.0/hermes_cli/runtime_provider.py).
- The manual configuration uses the `model.provider`, `model.base_url`, `model.api_key` and `model.default` fields. The same resolver reads those fields. For a fresh profile without a model block, the configuration helper also selects its first model to satisfy Hermes’s first-run check. Existing model choices are preserved unless `--default` is requested. The configuration helper creates a named `providers.infinitykeys` entry with Hermes's own `config set` commands, stores the credential privately in the profile's `.env`, and supplies an environment reference to `config set`. See [Hermes credential references](https://github.com/NousResearch/hermes-agent/blob/v1.0.0/hermes_cli/config_secret_refs.py) and [configuration](https://github.com/NousResearch/hermes-agent/blob/v1.0.0/hermes_cli/config.py).
- The [Olympus release notes](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0) describe profile-specific environment keys in Tools & Keys. Desktop UI navigation is not part of the automated CLI check.

`node --test test/agent-clients.integration.mjs` explicitly runs the installed Hermes and OpenCode CLIs against a mock provider through IK. Each uses a new home directory and fixture credentials. Hermes 1.0.3 completed this check on macOS. The check covers a completion, the configuration commands, absence of a key in launch arguments, and IK's connection confirmation.

Live-provider verification is pending. A mock reply does not verify a provider's real account permissions, availability, billing, or credits.
