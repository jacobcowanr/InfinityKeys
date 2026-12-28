// Larger agent platforms that were looked at but are not connected. Nothing here is supported or endorsed, and none of
// it runs: it only feeds the "Researched" list in Team Members. Findings and sources: docs/agent-platform-research.md.
//   planned     the provider documents a compatible way in, but it needs an address the platform can reach
//   researched  no compatible way was confirmed in the provider's own documentation
// Every one of these is hosted, so it can't reach a gateway that only answers on this computer.
export const PLATFORM_RESEARCH = [
  { id: 'aws-agentcore', name: 'AWS Bedrock AgentCore', status: 'planned', source: 'https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-models.html',
    note: 'Its harness accepts an OpenAI-compatible address. It would need an HTTPS address AWS can reach.' },
  { id: 'ms-foundry', name: 'Microsoft Foundry Agent Service', status: 'planned', source: 'https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/ai-gateway',
    note: 'It can use models behind your own gateway. The gateway has to be reachable from Azure.' },
  { id: 'uipath', name: 'UiPath', status: 'planned', source: 'https://docs.uipath.com/test-cloud/automation-cloud/latest/admin-guide/connecting-oss-models-aitl',
    note: 'AI Trust Layer has a connector for OpenAI-compatible models, on request for enterprise plans.' },
  { id: 'vertex-agent-engine', name: 'Google Vertex AI Agent Builder', status: 'researched', source: 'https://adk.dev/agents/models/litellm/',
    note: 'It hosts your own agent code, such as Google ADK. A hosted agent using an outside model address was not confirmed.' },
  { id: 'agentforce', name: 'Salesforce Agentforce', status: 'researched', source: 'https://github.com/salesforce/einstein-platform',
    note: 'LLM Open Connector uses a changed version of the OpenAI format and an api-key header, which InfinityKeys does not accept today.' },
  { id: 'copilot-studio', name: 'Microsoft Copilot Studio', status: 'researched', source: 'https://learn.microsoft.com/en-us/microsoft-copilot-studio/bring-your-own-model-prompts',
    note: 'Your own model has to be deployed in Azure AI Foundry. A custom address was not confirmed.' },
  { id: 'vellum', name: 'Vellum', status: 'researched', source: 'https://docs.vellum.ai/product/prompts/custom-models',
    note: 'Custom models are Azure OpenAI, fine-tuned OpenAI or Fireworks models. A custom address was not confirmed.' },
  { id: 'relevance-ai', name: 'Relevance AI', status: 'researched', source: 'https://relevanceai.com/docs',
    note: 'You can add your own provider keys. A custom address was not confirmed.' },
  { id: 'zapier', name: 'Zapier', status: 'researched', source: 'https://help.zapier.com/hc/en-us/articles/44335174141581',
    note: 'Your own AI provider can only be Amazon Bedrock, on Enterprise plans.' },
  { id: 'sierra', name: 'Sierra', status: 'researched', source: 'https://sierra.ai',
    note: 'Sierra chooses the models itself. No public documentation for using your own was found.' },
  { id: 'decagon', name: 'Decagon', status: 'researched', source: 'https://decagon.ai',
    note: 'Its documentation needs a customer login, so nothing could be confirmed.' }
];
