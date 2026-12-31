# Agent Workspace

[← InfinityKeys](../README.md) · [All guides](index.md)

Add a provider key, open **Agent Workspace** and type. The built-in agent uses your Universal Key, so there is no second account, model list or provider setup. If you have a ChatGPT plan, you can [use its models](#your-chatgpt-plan) without any key.

## Choosing a model

| Choice | What it does |
|---|---|
| Auto | Follows your fallback order |
| Balanced, Best, Fastest, Cheapest | The same routing InfinityKeys uses everywhere else |
| One model | Stays on that model and is never swapped |
| Local / Uncensored | Uses only your [private local models](#local-models). It never falls back to a cloud model |
| A ChatGPT model | Uses your ChatGPT plan. It is never swapped and never part of Auto |

Every model shows its price in US dollars per 1 million tokens: **in** is what the agent reads, **out** is what it writes. **Advanced → Model prices** searches the whole catalog.

| Price shown | Meaning |
|---|---|
| Free | The free-only rule allows it. "Normally" gives its list price |
| $1.25 in · $2.50 out | The provider's list price, or your own price if you set one |
| about $… | Only a similar model's price is known |
| …unless your free tier covers it | The provider has a free tier, but this model isn't known to be in it |
| Price varies | A router that picks a model for you |

Under each answer you see the model and key that really answered, how long it took, the tokens and the estimated cost at the price shown. Your provider's bill is what counts. A price InfinityKeys doesn't know is shown as unknown.

The agent starts on **free models only**. To use paid ones, choose **Tools & Permissions → Allow paid models**. That lets this agent use paid models in your fallback chain; your usage caps still apply.

## Local models

**Local / Uncensored** appears in the model list once your `ik:uncensored` list (**Universal Key → Smart routing**) has a model that runs on this computer.

- **Which models:** Only entries whose address is this computer (`127.0.0.1` or `localhost`). Rented servers, other computers on your network and known cloud relays are left out. InfinityKeys can't tell if another program at a local address passes requests on.
- **If one fails:** The next local model in your order answers. If none can, you get an error. No cloud model is tried, and Auto and the other choices never use this list. Pick one local model to stay on it.
- **Cost:** Nothing, so these work with free models only, with a budget, and without a Universal Key order.
- **Long chats:** When a chat outgrows what the local server says the model can read, the oldest messages aren't sent, and the answer says so. The saved chat keeps them.
- **Engine:** The built-in chat always answers. Other engines' own instructions can fill a small model by themselves.

## Your ChatGPT plan

**Not in 3.14.0.** This arrives in the next release.

Choose **Continue with ChatGPT** in the model list, or under **Tools & Permissions**. Your browser opens OpenAI's own sign-in page; InfinityKeys never sees your password. If you started from the chat, it switches to a ChatGPT model right away; pick another from the list if you like.

This uses a preview feature from OpenAI. Whether your account can use it, and which models it offers, is up to OpenAI.

- **Usage:** Chats with a ChatGPT model count toward your ChatGPT plan. **Manage usage** opens the limits in ChatGPT's settings. InfinityKeys shows no price for these answers, and your InfinityKeys spending caps don't cover them.
- **At the limit:** The answer stops with "Usage limit reached". Nothing switches to a provider key, and a failed provider key never switches to your plan.
- **Where it goes:** The chat goes straight from this computer to OpenAI, not through the local gateway. The files and tools you allow work as they do with any other model.
- **Only here:** Your sign-in works only in Agent Workspace. The Universal Key, unique keys, MCP, the command line and other agents can't use it.
- **Several accounts:** Add them under **Tools & Permissions** and choose **Use this account**. One is used at a time.
- **Sign out:** Choose **Tools & Permissions → Your ChatGPT plan → Sign out**. InfinityKeys deletes the sign-in and tells OpenAI to cancel it. If OpenAI doesn't confirm, InfinityKeys says so, and you can also disconnect it in ChatGPT's settings.
- **New computer:** Backups and exports leave the sign-in out, so sign in again there.

## Files and commands

The agent can't see any file until you open a project folder or attach something.

| Permission | At first | Other choices |
|---|---|---|
| Read project files | Ask every time | Off, allow |
| Change project files | Ask every time | Off, allow |
| Run commands | Off | Ask every time |
| Internet for commands | Off | On |

No setting opens the vault, provider keys, other profiles or InfinityKeys' own files. Commands always ask first.

| Computer | Chat and files | Commands | Separate engines |
|---|---|---|---|
| macOS | Yes | Yes, confined by Seatbelt | Yes, confined by Seatbelt |
| Linux | Yes | Only with bubblewrap installed | No |
| Windows | Yes | No | No |

Where InfinityKeys can't have the operating system enforce a limit, it turns the feature off.

## Its key

The agent has its own local key, listed under **Unique Keys**. The key works only while an answer is being written. Revoking it, locking InfinityKeys, switching profile or quitting stops the agent at once.

Conversations are encrypted on this computer and belong to one profile. The model you choose receives the conversation in order to answer it. Delete one from its header, or all of them under **Advanced**.

## Model catalog

Prices, sizes and abilities come from Models.dev and the public lists of OpenRouter, OpenCode, Nous and Hermes. A copy comes with the app. **Advanced → Model catalog → Refresh** downloads new lists; it never happens by itself, and it sends no key and no prompt.

- The catalog never decides what you can use. **More models** asks the provider with your key.
- Nous shows its list to anyone, so a model there may still need a plan.
- Some free OpenCode models only answer inside OpenCode. InfinityKeys leaves them out.
- OpenRouter's Auto routers can pick a paid model, so they are listed apart from the free ones.
- A listed price of zero never makes a model count as free. Your own price settings always win.

## Other engines

InfinityKeys' own chat is the default engine. Under **Advanced → Agent engine** you can switch to DeepSeek Harness if you have installed it, or add another one. See [Agent engine interface](agent-harness-adapters.md).

Connections for Claude Code, Codex, Hermes and other apps are under **Advanced**. MCP is under **Tools & Permissions**.
