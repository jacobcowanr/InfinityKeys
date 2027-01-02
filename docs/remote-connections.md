# Remote connections

[← InfinityKeys](../README.md) · [All guides](index.md)

Let an agent on another service, such as Composio, see your key health and usage. The service never gets your keys.

> [!NOTE]
> Remote connections come after version 3.14.0. They aren't in the current download.

An agent on the same computer doesn't need this. Use the [local MCP server](agents-mcp-cli.md#mcp-server), which has more tools.

## Before you start

- InfinityKeys must be open and unlocked on your computer, with the profile you want to connect.
- The address to connect to is `https://mcp.infinitykeys.app/mcp`.
- Key names, health and usage pass through the InfinityKeys relay to the service you connect. [What the relay stores](../PRIVACY.md#remote-connections)

## Connect from Composio

Composio calls this a Custom MCP. Create the toolkit once:

```python
result = await composio.custom_toolkits.create(
    name="InfinityKeys",
    mcp_url="https://mcp.infinitykeys.app/mcp",
    auth_schemes=[{
        "mode": "DCR_OAUTH",
        "discovery_url": "https://mcp.infinitykeys.app/.well-known/oauth-authorization-server",
    }],
    user_id="all",
)
```

`"all"` shares the toolkit with every user in your Composio project. Each user still connects their own InfinityKeys and sees only that. Then connect an account in Composio and [approve it](#approve-the-connection). More in [Composio's guide](https://docs.composio.dev/docs/extending-sessions/custom-mcp).

## Connect from Claude

1. In Claude, open **Connectors**, choose **Add**, then **Add custom connector**.
2. Enter `https://mcp.infinitykeys.app/mcp`.
3. Choose **Connect**, then [approve it](#approve-the-connection).

On Team and Enterprise plans, an owner adds the connector first. More in [Claude's guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

## Approve the connection

1. Your browser opens a page that says who is asking. Check the address, then choose **Open InfinityKeys**.
2. In InfinityKeys, check the address again and choose what it may do.
3. Choose **Connect**. The browser continues by itself.

A request lasts 10 minutes. Approve only a request you just started. If someone sent you a link or asks for a code, choose **Cancel**.

- **InfinityKeys didn't open?** On the page, open **Didn't open?** and copy the code. In InfinityKeys, go to **Agent Workspace → Tools & Permissions → Remote connections**, choose **Enter a request code** and type it.
- **The browser didn't continue?** InfinityKeys shows a finish code. Type it only into the page where you started.

## What each access level allows

| | View only | View and ask |
|---|---|---|
| See key names, health, usage and reminders | Yes | Yes |
| See fallback chains and check the local gateway | Yes | Yes |
| Look up providers with a free tier | Yes | Yes |
| Start a check of all keys, at most every 5 minutes | No | Yes |
| Ask to change a fallback chain | No | Yes. You choose **Allow** in InfinityKeys each time |
| Read a key's value | Never | Never |

To change the level, remove the connection and connect again.

## Pause or remove a connection

In **Agent Workspace → Tools & Permissions → Remote connections**:

- **Answer connected apps:** turn this off to stop every connection at once. They stay in the list.
- **Answer view-only calls while locked:** off by default, so a locked app answers nothing. It turns off again when you remove the last connection.
- **Remove:** ends one connection at once. To use it again, connect again.

## What the messages mean

| Message | What to do |
|---|---|
| InfinityKeys isn't reachable | Open InfinityKeys on the computer you linked, and check its internet connection |
| InfinityKeys is locked | Unlock it, or allow view-only calls while locked |
| Open with a different profile | Switch to the profile you linked |
| Remote connections are turned off | Turn on **Answer connected apps** |
| This connection was removed | Connect again |
| This connection is View only | Remove it, then connect again with **View and ask** |
| Too many calls | Wait a few minutes. The limits are 60 calls a minute and 1,000 a day for each connection, and one check of all keys every 5 minutes |
| InfinityKeys took too long to answer | Try again. The relay waits 20 seconds |
| The answer is too large to send | Ask for less, for example one provider in `list_keys` |
| That request isn't valid | Check the tool's inputs. A new chain needs active keys that can chat, each used once |
| This version of InfinityKeys doesn't have that tool | Update InfinityKeys |
| InfinityKeys couldn't finish that | Try again |

In InfinityKeys, **No longer linked** means the relay has forgotten the connection, for example after 60 days without InfinityKeys being online. Remove it, then connect again.

If every message looks right but the service still fails, call `connection_status` first. It says whether InfinityKeys is reachable or locked, and what the connection may do.
