# Connect Codex CLI to InfinityKeys and get a first reply

[← InfinityKeys](../README.md) · [All guides](index.md)

Codex gets one local InfinityKeys key. Your provider keys stay in the InfinityKeys vault on your computer. This setup is a separate Codex profile, so your normal `codex` command stays as it is.

## 1. Install InfinityKeys and add a provider

1. [Download InfinityKeys](https://infinitykeys.app/download) and open it. The standalone GitHub installers are unsigned, so check the checksum and follow the [first-launch notes](platforms-and-builds.md).
2. In **Vault**, click **Add key** and paste a provider key. Leave **Add to universal-key fallback chain** checked.

No key yet? **Free Providers** lists providers with a free tier. You still need an account and key from the provider, and its rate limits apply.

## 2. Test the provider first

Open **Agent Workspace → Advanced → Connect an agent**. Under **Test your provider**, choose your key and a model, then click **Send a test prompt**.

Wait for a line starting with `Reply:`. It names the provider and model that answered. If this step fails, fix the key or model before you touch Codex. A test on a paid provider may be billed.

For Codex, this step only checks the provider. The setup below uses your whole fallback chain, not just the provider you tested.

## 3. Connect Codex

1. Create `~/.codex/infinitykeys.config.toml` with this content:

```toml
model = "auto"
model_provider = "infinitykeys"

[model_providers.infinitykeys]
name = "InfinityKeys"
base_url = "http://127.0.0.1:8790/v1"
env_key = "INFINITYKEYS_API_KEY"
wire_api = "responses"
```

2. In InfinityKeys, open **Universal Key** and click **Copy**.
3. Put the key in an environment variable. On macOS or Linux:

```bash
read -rs INFINITYKEYS_API_KEY
export INFINITYKEYS_API_KEY
```

Paste the key after the first line and press Enter. Nothing appears as you paste. On Windows PowerShell:

```powershell
$secret = Read-Host 'Paste your InfinityKeys key' -AsSecureString
$env:INFINITYKEYS_API_KEY = [System.Net.NetworkCredential]::new('', $secret).Password
```

The variable lasts until you close that terminal. The file holds no key.

The app's **Copy setup** button gives you the same settings for `~/.codex/config.toml`, which makes InfinityKeys the default for every Codex session.

## 4. Get the first reply

In the same terminal, inside a project folder that uses Git, run:

```bash
codex exec -p infinitykeys "Reply with the single word: ready"
```

For a normal session, run `codex -p infinitykeys`.

Codex warns that model metadata for `auto` was not found. That is expected: `auto` is an InfinityKeys name, and Codex uses its default settings for it.

## Which provider answered?

In InfinityKeys, open **Universal Key** and scroll to **Live activity**. `served by` names the key that answered. `failover →` means an earlier key failed and shows which one took over.

Failover happens before a reply starts. InfinityKeys can't resume a reply that stops partway through.

## Optional: use free models only

The Universal Key can use paid providers in your chain. To rule them out:

1. Make sure the chain in **Universal Key → Universal key 1** has at least one free model. Add two if you want failover, for example a Groq free-tier key and an OpenRouter key with its model set to `openrouter/free`.
2. In **Unique Keys**, create a key with **Tier** set to **Free: $0 models only**. Copy it now, because it is shown once.
3. Put that key in `INFINITYKEYS_API_KEY` instead. The profile file stays the same.

This key tries only models InfinityKeys counts as $0. If they all fail, the request fails; it does not move to a paid model. InfinityKeys uses its own price list, so check your provider account's billing rules too.

## If it doesn't work

- **Missing environment variable: `INFINITYKEYS_API_KEY`**: the key isn't set in this terminal. Repeat step 3.
- **`Reconnecting...` and then `401 Unauthorized`**: the *provider* keys behind InfinityKeys may have been refused. Go back to step 2 and test the provider. If the test fails there too, replace the provider key in **Vault**; the Codex setup can stay as it is.

## What doesn't carry over

Codex uses OpenAI's Responses API. InfinityKeys sends those requests to OpenAI keys as they are and translates them for other providers. Tools that other providers can't run, such as web search, are left out.

---

If this got you to a first reply, a [GitHub star](https://github.com/jacobcowanr/InfinityKeys) helps other people find it. If it didn't, [open an issue](https://github.com/jacobcowanr/InfinityKeys/issues) and say which step failed. Leave out your keys.

<sub>Checked December 26, 2026 on macOS with InfinityKeys 3.13.5 source and Codex CLI 0.177.3, using fake keys and local test providers. The PowerShell commands were not run. Codex is an OpenAI product; InfinityKeys is not affiliated with OpenAI.</sub>
