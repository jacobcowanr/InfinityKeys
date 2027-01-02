// Presets that connect an agent, framework or workflow tool to the local gateway, each with its own revocable unique
// key. This is setup text only: there is one gateway, and every preset uses its normal routes. Like agents.js,
// snippets are built twice: masked for the page, and with the real key only for the clipboard.
import { agentSnippet } from './agents.js';
import { CONNECTION_MODEL } from './connection-check.js';
import { memberRoutes } from './members.js';
import { fetchSameOrigin } from './net.js';

// kind: workflow | framework | coding. route: which gateway route the tool uses. docs: the official page the setup follows.
export const WORKFLOW_TOOLS = [
  { id: 'n8n', name: 'n8n', kind: 'workflow', route: 'openai', docs: 'https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.lmchatcustomendpoint',
    needs: 'n8n on this computer, version 2.50.0, 3.4.0 or newer. Chat Completions.',
    where: 'n8n: a new Custom Model Endpoint credential, then a Custom Endpoint Chat Model node' },
  { id: 'langgraph', name: 'LangChain / LangGraph', kind: 'framework', route: 'openai', docs: 'https://docs.langchain.com/oss/python/integrations/chat/openai',
    needs: 'Python 3.11 or newer, with langgraph and langchain-openai. Chat Completions.',
    where: 'A .env file in your project (keep it out of git), then your Python code' },
  { id: 'crewai', name: 'CrewAI', kind: 'framework', route: 'openai', docs: 'https://docs.crewai.com/en/learn/llm-connections',
    needs: 'Python 3.10 to 3.13, with crewai. Chat Completions.',
    where: 'The .env file in your project (keep it out of git), then your Python code' },
  { id: 'openai-agents', name: 'OpenAI Agents SDK', kind: 'framework', route: 'openai', docs: 'https://openai.github.io/openai-agents-python/models/',
    needs: 'Python 3.10 or newer, with openai-agents. Chat Completions.',
    where: 'A .env file in your project (keep it out of git), then your Python code' },
  { id: 'google-adk', name: 'Google ADK', kind: 'framework', route: 'openai', docs: 'https://adk.dev/agents/models/litellm/',
    needs: 'Python 3.11 or newer, with google-adk and litellm 1.84 or newer. Chat Completions.',
    where: 'The .env file in your agent folder (keep it out of git), then agent.py' },
  { id: 'ms-agent-framework', name: 'Microsoft Agent Framework', kind: 'framework', route: 'openai', docs: 'https://learn.microsoft.com/agent-framework/agents/providers/openai',
    needs: 'Python 3.11 or newer, with agent-framework-openai. Chat Completions.',
    where: 'A .env file in your project (keep it out of git), then your Python code' },
  { id: 'claude-code', name: 'Claude Code', kind: 'coding', route: 'anthropic', docs: 'https://code.claude.com/docs/en/llm-gateway',
    needs: 'Claude Code on this computer. Uses the /anthropic route.', where: 'The terminal you start Claude Code from' },
  { id: 'codex', name: 'Codex CLI', kind: 'coding', route: 'openai', docs: 'https://developers.openai.com/codex/config-advanced',
    needs: 'Codex CLI on this computer. Uses the Responses API.', where: '~/.codex/config.toml, plus the env var in your shell profile' },
  { id: 'gemini-cli', name: 'Gemini CLI', kind: 'coding', route: 'gemini', docs: 'https://geminicli.com/docs/reference/configuration/',
    needs: 'Gemini CLI on this computer, signed in with a Gemini API key. Uses the /gemini route.', where: 'The terminal you start Gemini CLI from' },
  { id: 'hermes', name: 'Hermes Agent', kind: 'coding', route: 'openai', docs: 'https://hermesagent.com/docs/integrations/providers',
    needs: 'Hermes 1.0 or newer on this computer. Chat Completions.', where: '~/.hermes/.env and ~/.hermes/config.yaml' },
  { id: 'opencode', name: 'OpenCode', kind: 'coding', route: 'openai', docs: 'https://opencode.ai/docs/providers/',
    needs: 'OpenCode 1 or 2 on this computer. Chat Completions.', where: '~/.config/opencode/opencode.json' }
];

// The Python examples name the key per tool, so two tools on one machine don't overwrite each other's dedicated key.
const env = (baseUrl, name, key) => `# .env (plain Python: run "set -a; . ./.env; set +a" first)\nINFINITYKEYS_BASE_URL=${baseUrl}/v1\n${name}=${key}`;
const LOCAL_ONLY = 'Run it on this computer: from a container or a hosted service, 127.0.0.1 is not this computer.';
const CODING_NOTES = {
  'claude-code': 'Paste it into one terminal to try it. Unset ANTHROPIC_API_KEY if it is set, or Claude Code may prefer it. "infinitykeys run claude" uses your Universal Key, not this one.',
  codex: 'Merge the provider block into your own config.toml. "infinitykeys run codex" uses your Universal Key, not this one.',
  'gemini-cli': 'Gemini CLI only uses this address when it signs in with a Gemini API key: run /auth and pick that once. "infinitykeys run gemini" uses your Universal Key, not this one.',
  hermes: 'Merge only the infinitykeys provider and its named credential, and keep your other settings. "infinitykeys run hermes" uses your Universal Key, not this one.',
  opencode: 'Merge it into your existing opencode.json. OpenCode 2 also reads this format. "infinitykeys run opencode" uses your Universal Key, not this one.'
};

/** baseUrl like http://127.0.0.1:8790 (no trailing slash). Returns { text, note }. Nothing in a snippet sends a request until you run it. */
export function workflowSnippet(id, { baseUrl, key, model = CONNECTION_MODEL }) {
  const m = JSON.stringify(model);
  switch (id) {
    case 'n8n': return {
      text: `Credential: Custom Model Endpoint\n  Authentication: Bearer Token\n  Base URL:       ${baseUrl}/v1\n  API Key:        ${key}\n\nNode: Custom Endpoint Chat Model\n  Model (By ID):  ${model}\n  API Format:     Chat Completions\n\nOlder n8n: use an "OpenAI" credential (same Base URL and API Key) with the OpenAI Chat Model node, and turn "Use Responses API" off if you see it.`,
      note: 'Needs n8n 2.50.0 or 3.4.0 and newer for this node. n8n keeps the key encrypted in its own credentials. n8n must run where 127.0.0.1 is this computer (use 127.0.0.1, not localhost). n8n in Docker on the default network cannot connect: InfinityKeys refuses host.docker.internal and only answers to 127.0.0.1, localhost or ::1. Docker host networking (Linux, or Docker Desktop 4.34 and newer with it turned on) or an n8n 2.x npm install on this computer should work, but InfinityKeys has not tested either. n8n Cloud cannot reach this computer.' };
    case 'langgraph': return {
      text: `${env(baseUrl, 'INFINITYKEYS_LANGGRAPH_KEY', key)}\n\n# pip install -U langgraph langchain-openai\nimport os\nfrom langchain_openai import ChatOpenAI\nfrom langgraph.graph import StateGraph, MessagesState, START, END\n\nllm = ChatOpenAI(\n    model=${m},\n    base_url=os.environ["INFINITYKEYS_BASE_URL"],\n    api_key=os.environ["INFINITYKEYS_LANGGRAPH_KEY"],\n    use_responses_api=False,\n)\n# LangChain on its own: llm.invoke("Reply with OK")\n\ndef chat(state: MessagesState):\n    return {"messages": [llm.invoke(state["messages"])]}\n\nbuilder = StateGraph(MessagesState)\nbuilder.add_node("chat", chat)\nbuilder.add_edge(START, "chat")\nbuilder.add_edge("chat", END)\ngraph = builder.compile()\n# Sends one request: graph.invoke({"messages": [("user", "Reply with OK")]})`,
      note: `The address and key are passed to ChatOpenAI directly, so any OPENAI_* settings you already have are not used here. ${LOCAL_ONLY}` };
    case 'crewai': return {
      text: `${env(baseUrl, 'INFINITYKEYS_CREWAI_KEY', key)}\n\n# Python\nimport os\nfrom crewai import LLM, Agent\n\nllm = LLM(\n    model=${JSON.stringify(`openai/${model}`)},\n    base_url=os.environ["INFINITYKEYS_BASE_URL"],\n    api_key=os.environ["INFINITYKEYS_CREWAI_KEY"],\n)\n\nagent = Agent(role="Assistant", goal="Help with the task", backstory="A helpful assistant", llm=llm)\n# Sends one request: agent.kickoff("Reply with OK")`,
      note: `Give llm=llm to every agent: an agent without it uses CrewAI's own default model and settings, not InfinityKeys. Memory and knowledge use a separate embedding setup. If your CrewAI version asks for LiteLLM, run: uv add "crewai[litellm]". ${LOCAL_ONLY}` };
    case 'openai-agents': return {
      text: `${env(baseUrl, 'INFINITYKEYS_OPENAI_AGENTS_KEY', key)}\n\n# pip install -U openai-agents\nimport os\nfrom agents import Agent, AsyncOpenAI, OpenAIChatCompletionsModel, Runner, set_tracing_disabled\n\nset_tracing_disabled(True)  # traces go to OpenAI and need an OpenAI key\n\nclient = AsyncOpenAI(\n    base_url=os.environ["INFINITYKEYS_BASE_URL"],\n    api_key=os.environ["INFINITYKEYS_OPENAI_AGENTS_KEY"],\n)\nmodel = OpenAIChatCompletionsModel(model=${m}, openai_client=client)\n\nagent = Agent(name="Assistant", instructions="You are a helpful assistant.", model=model)\n# Sends one request: Runner.run_sync(agent, "Reply with OK").final_output`,
      note: `Give model=model to every agent, handoffs included: an agent without it calls OpenAI directly. Tracing is turned off because it sends your prompts and replies to OpenAI. OpenAI's hosted tools (web search, file search) don't work through InfinityKeys. ${LOCAL_ONLY}` };
    case 'google-adk': return {
      text: `${env(baseUrl, 'INFINITYKEYS_ADK_KEY', key)}\n\n# pip install -U google-adk "litellm>=1.84"\n# agent.py\nimport os\nfrom google.adk.agents import LlmAgent\nfrom google.adk.models.lite_llm import LiteLlm\n\nroot_agent = LlmAgent(\n    name="assistant",\n    model=LiteLlm(\n        model=${JSON.stringify(`openai/${model}`)},\n        api_base=os.environ["INFINITYKEYS_BASE_URL"],\n        api_key=os.environ["INFINITYKEYS_ADK_KEY"],\n    ),\n    instruction="You are a helpful assistant.",\n)\n# Start it with "adk run" or "adk web". It sends a request for each message.`,
      note: `Keep litellm at 1.84 or newer: ADK's documentation warns that versions 1.82.7 and 1.82.8 were compromised. The openai/ prefix tells LiteLLM to use the OpenAI format. Built-in Google tools (Google Search, Vertex AI Search) need a Gemini model called directly. On Windows, set PYTHONUTF8=1. ${LOCAL_ONLY}` };
    case 'ms-agent-framework': return {
      text: `${env(baseUrl, 'INFINITYKEYS_AGENT_FRAMEWORK_KEY', key)}\n\n# pip install -U agent-framework-openai\nimport asyncio, os\nfrom agent_framework import Agent\nfrom agent_framework.openai import OpenAIChatCompletionClient\n\nclient = OpenAIChatCompletionClient(\n    model=${m},\n    base_url=os.environ["INFINITYKEYS_BASE_URL"],\n    api_key=os.environ["INFINITYKEYS_AGENT_FRAMEWORK_KEY"],\n)\nagent = Agent(client=client, name="Assistant", instructions="You are a helpful assistant.")\n# Sends one request: asyncio.run(agent.run("Reply with OK"))`,
      note: `Use OpenAIChatCompletionClient, not OpenAIChatClient (that one uses the Responses API). The address and key are passed directly, so OPENAI_* and AZURE_OPENAI_* settings are not used here. ${LOCAL_ONLY}` };
    default: {
      if (!Object.hasOwn(CODING_NOTES, id)) throw new Error('Unknown workflow tool.');
      return { text: agentSnippet(id, { baseUrl, key, model }).text, note: CODING_NOTES[id] };
    }
  }
}

/** Only an address on this machine that the gateway answers to may ever be sent the key. */
function loopbackOrigin(baseUrl) {
  try {
    const u = new URL(baseUrl);
    const ok = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash;
    return ok ? u.origin : null;
  } catch { return null; }
}

/**
 * Check the gateway with the tool's dedicated key: GET /v1/models only, so no provider is ever called. It does not
 * prove that the tool itself is connected, and it does not count as a use of the key. Returns { status }.
 * Optional, from the main process:
 *   gateway, portBusy  when the gateway is not running, answer stopped / port_in_use without a request
 *   data               vault.read(); adds no_targets, limits_block and none_verified, which /v1/models cannot show
 *   limits, route      what the key may use and the gateway route its tool uses
 *   model              a model ID that must be listed (default "auto")
 */
export async function checkWorkflowConnection({ baseUrl, key, fetchImpl = fetch, gateway, portBusy = false, data, limits = {}, route = 'openai', model = CONNECTION_MODEL }) {
  if (gateway !== undefined && !gateway?.running) return { status: portBusy ? 'port_in_use' : 'stopped' };
  const origin = loopbackOrigin(baseUrl);
  if (!origin) return { status: 'unreachable' };
  if (!key) return { status: 'key_rejected' };
  try {
    const r = await fetchSameOrigin(fetchImpl, `${origin}/v1/models`, {
      signal: AbortSignal.timeout(2000), headers: { Authorization: `Bearer ${key}` }
    });
    // The gateway answers 429 here only to a key it has just refused, after many bad logins.
    if ([401, 403, 429].includes(r.status)) return { status: 'key_rejected' };
    if (!r.ok) return { status: 'unreachable' };
    const result = await r.json();
    if (!Array.isArray(result?.data) || !result.data.some(m => m?.id === model)) return { status: 'model_missing' };
  } catch (e) {
    return { status: e?.cause?.code === 'ECONNREFUSED' ? 'stopped' : 'unreachable' };
  }
  if (!data) return { status: 'ready' };
  const routes = memberRoutes(data, limits, route);
  if (!routes.length) return { status: memberRoutes(data, {}, route).length ? 'limits_block' : 'no_targets' };
  if (!routes.some(k => k.state === 'valid')) return { status: 'none_verified' };
  return { status: 'ready' };
}
