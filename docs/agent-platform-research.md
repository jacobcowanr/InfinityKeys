# Agent platforms: what connects, and what doesn't

Checked 26 December 2026 against each provider's own documentation. This page is research. Nothing in the second and third tables is supported, tested or endorsed.

InfinityKeys is the inference and routing layer behind an agent: the agent gets one revocable key and the gateway picks the provider. It does not run agents or workflows.

## Connected in the app

Team Members → Connect an agent or workflow. Every preset uses the same local gateway and its own unique key.

| Tool | Gateway route | How it was checked |
|---|---|---|
| LangChain / LangGraph, OpenAI Agents SDK, Microsoft Agent Framework, Google ADK, CrewAI | `/v1/chat/completions` | The copied setup was run and got a reply from a mock provider |
| Claude Code | `/anthropic` | Same |
| Codex CLI | `/v1/responses` | Same |
| Gemini CLI | `/gemini` | Same |
| Hermes, OpenCode | `/v1/chat/completions` | Same |
| n8n | `/v1/chat/completions` | Documentation only. n8n was not installed on the test computer |

To repeat the check: `node --test test/connection-presets.integration.mjs` (its first lines list what to install). It uses fixture keys and a mock provider.

## Planned: a compatible way in is documented

| Platform | What the documentation says | What is missing |
|---|---|---|
| [AWS Bedrock AgentCore](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-models.html) | The harness takes an OpenAI-compatible `apiBase`, with the key held in AgentCore Identity | An HTTPS address AWS can reach. A custom address for classic Bedrock Agents was not confirmed |
| [Microsoft Foundry Agent Service](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/ai-gateway) | An agent can use models behind your own gateway | An address Azure can reach |
| [UiPath](https://docs.uipath.com/test-cloud/automation-cloud/latest/admin-guide/connecting-oss-models-aitl) | AI Trust Layer has an "OpenAI V1 Compliant LLM" connector, on request for enterprise plans | A reachable address. UiPath's own connection test sends a model request, which can cost money |

## Researched: no compatible way confirmed

| Platform | Finding |
|---|---|
| Google Vertex AI Agent Builder | Hosts your own agent code, such as [ADK](https://adk.dev/agents/models/litellm/). A hosted agent calling an outside model address was not confirmed |
| [Salesforce Agentforce](https://github.com/salesforce/einstein-platform) | LLM Open Connector uses a modified chat completions format and sends the key in an `api-key` header. The gateway accepts `Authorization`, `x-api-key` and `x-goog-api-key` only |
| [Microsoft Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/bring-your-own-model-prompts) | Your own model must be an Azure AI Foundry deployment |
| [Vellum](https://docs.vellum.ai/product/prompts/custom-models) | Self-service custom models are Azure OpenAI, fine-tuned OpenAI and Fireworks. Others are by request |
| [Relevance AI](https://relevanceai.com/docs) | You can add provider keys. No custom address was found |
| [Zapier](https://help.zapier.com/hc/en-us/articles/44335174141581) | Your own AI provider can only be Amazon Bedrock, on Enterprise plans |
| Sierra, Decagon | Their technical documentation is not public, so nothing could be confirmed |

## Why none of these can be switched on today

All of them run in the cloud. The gateway answers on this computer, and optionally on a private Tailscale network. Making it public would put every key in the fallback chain behind one internet-facing port, so InfinityKeys doesn't do that, and it runs no hosted relay.

Before any "planned" row becomes a preset, it needs:

1. An address the customer runs and secures (for example a private link or their own API gateway), not a public tunnel from a desktop.
2. A key that is required to have a budget, an expiry and a model list.
3. A full run against that platform with a mock provider, and its own review of what the platform logs.
