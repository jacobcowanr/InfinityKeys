# InfinityKeys Privacy Policy

Last updated: 2026-12-27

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
- **Nothing else.** The app contains no advertising or analytics
  trackers. Delegated agent runs launched from InfinityKeys have
  third-party telemetry disabled (for example `DSH_TELEMETRY_DISABLED`).

## Local network features

InfinityKeys can run a local gateway and an optional remote UI on your
local network / private network (for example over Tailscale). Access is
guarded by the app's own passcode and network settings. Only enable
these features on networks you trust, and never expose them directly to
the public internet.

## Data the developer receives

None. The developer does not receive your keys, your vault, your usage,
or telemetry from the app. If you contact the developer for support, you
choose what to share.

## Your control

You can delete keys, revoke scoped agent keys, rotate passphrases, and
remove the vault at any time from inside the app. Uninstalling the app
removes the application; delete the InfinityKeys data folder/backup
files yourself if you want every local copy gone too.

## Changes

If this policy changes, the updated version will be published at this
location with a new "Last updated" date.

## Contact

Questions: open an issue at
https://github.com/jacobcowanr/InfinityKeys/issues
