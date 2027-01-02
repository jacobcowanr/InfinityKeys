# InfinityKeys Privacy Policy

Last updated: 2026-12-31

InfinityKeys is a local, encrypted API key vault that runs on your own
computer. This policy describes what the app does with your data.

## What stays on your device

- Your API keys, saved credentials, and vault settings are stored locally
  in an encrypted vault on your device. They are not uploaded to the
  InfinityKeys developer or to any InfinityKeys server — there is no
  InfinityKeys cloud service holding your vault.
- Backups and exports you create are files on your own device or in
  storage locations you choose.

## What the app sends, and when

InfinityKeys only talks to third parties at your direction, plus one version check you can turn off:

- **Provider health checks and requests.** When you check a key, use the
  gateway/universal key, or ask an agent to use a key, the app sends the
  relevant API key and your request to the provider you configured for
  that key (for example OpenAI, Anthropic, Groq, or a local/self-hosted
  endpoint you set up). This is how the keys you stored are used.
- **Servers you link.** For a key you link to a rented GPU server, the app
  calls that host's API (`api.thundercompute.com` or `api.runpod.io`) with the
  account key you chose, to show the server's state and to start, stop or
  snapshot it. It checks while the app is open, and only for linked servers.
- **Agent Workspace.** Your message, the conversation so far, and any file you
  attach or let the agent read go to the provider that answers. Conversations
  are stored encrypted on your device.
- **Model catalog.** Only when you choose Refresh, the app downloads public
  model lists from Models.dev, OpenRouter, OpenCode, Nous Research and Hermes
  Agent. No keys or vault data are sent.
- **New-version check.** Once a day the app asks GitHub's public releases
  page for the latest InfinityKeys version number, so it can tell you when a
  newer one is out. No keys, vault data or usage are sent; GitHub sees an
  ordinary request from your computer. Turn it off in Settings → General
  ("Tell me when a new version is out"). A copy installed from the Microsoft
  Store never makes this check; the Store updates it.
- **Remote connections** (in versions after 3.14.0). Off until you connect a
  service such as Composio. See [Remote connections](#remote-connections).
- **Nothing else.** The app contains no advertising or analytics
  trackers. Delegated agent runs launched from InfinityKeys have
  third-party telemetry disabled (for example `DSH_TELEMETRY_DISABLED`).

## Remote connections

You can let an agent on another service see your key health and usage. This goes
through a relay the InfinityKeys developer runs on Cloudflare. The app doesn't
contact the relay until you open a connection request, and stays connected only
while a connection is switched on.

**Your keys never go through it.** No tool can return a key's value. Names you choose do go through it: if you type part of a saved secret into a name or environment, InfinityKeys hides any secret of 8 characters or more, every 12 characters in a row of one (punctuation included), and a shorter whole secret when it stands alone as a word. Shorter pieces can still be shown.

**What passes through.** When the service you connected calls a tool, the relay
passes on the question and the app's answer. Depending on the tool, an answer holds:

- key names and IDs, providers, environments, health, and dates for expiry or replacement
- the order of your fallback chains, and their models
- requests, tokens and estimated cost
- whether the local gateway responds, and your spending cap's state

The relay can read these while it passes them on. It doesn't store or log them.

**Where it goes next.** To the service you connected, and to the AI model your agent
uses. Their privacy policies apply from there, and they may keep what they receive.

**What the relay stores**

| About | Stored | Until |
|---|---|---|
| Your profile | Its public key and an ID made from it, the app's version, when it was last online, and why it went offline | You remove the last connection, or the app hasn't been online for 60 days |
| Each connection | The service's name and web address, its access level, how many calls it made this minute and today, and how long they took | You remove it |
| Each sign-in | Scrambled copies (hashes) of its tokens, the connection it belongs to, its access and its dates | You remove the connection, or 60 days without use |
| A connection request | Who is asking, where your browser goes next, and hashes of a browser cookie and a one-time code | It is used, or 10 minutes |
| Your network | How many new profiles connected from it today, under a scrambled form (hash) of its IP address and the date | The day ends, in UTC time |
| The service's own registration | Its name, its web addresses and any contact details it gives | Up to 120 days without use |

The relay's own log lines hold only a code, a tool name and a time.

**Deleting it.** Choose **Remove** next to a connection. The app refuses its calls at
once, and tells the relay to delete the record as soon as it can reach it. Removing
the last connection deletes your profile's record too. Cloudflare can restore deleted
profile, connection and network records for up to 30 days.

**Cloudflare** hosts the relay, so it handles your computer's IP address and the
service's. The relay uses these addresses to limit how often someone can call it. It
doesn't save the addresses themselves, only the daily count above. See
[Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).

## Local network features

InfinityKeys can run a local gateway and an optional remote UI on your
local network / private network (for example over Tailscale). Access is
guarded by the app's own passcode and network settings. Only enable
these features on networks you trust, and never expose them directly to
the public internet.

## Data the developer receives

The developer never receives your keys, your vault or telemetry from the app.

If you use remote connections, the developer's relay stores the records listed
above, and key names, health and usage pass through it without being stored. If you
don't, the developer receives nothing from the app.

If you contact the developer for support, you
choose what to share.

## Your control

You can delete keys, revoke scoped agent keys, remove remote connections,
rotate passphrases, and remove the vault at any time from inside the app. Uninstalling the app
removes the application; delete the InfinityKeys data folder/backup
files yourself if you want every local copy gone too.

## Changes

If this policy changes, the updated version will be published at this
location with a new "Last updated" date.

## Contact

Questions: open an issue at
https://github.com/jacobcowanr/InfinityKeys/issues
