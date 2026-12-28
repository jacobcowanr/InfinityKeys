# Connect Claude Code to InfinityKeys and get a first reply

[← InfinityKeys](../README.md) · [All guides](index.md)

Claude Code gets one local InfinityKeys key. Your provider keys stay in the InfinityKeys vault on your computer. This setup lasts for one terminal window, so Claude Code works as before everywhere else.

Requests sent this way use your provider API keys, not a Claude subscription. Paid providers bill you for them.

## 1. Install InfinityKeys and add a provider

1. [Download InfinityKeys](https://infinitykeys.app/download) and open it. The standalone GitHub installers are unsigned, so check the checksum and follow the [first-launch notes](platforms-and-builds.md).
2. In **Vault**, click **Add key** and paste a provider key. Leave **Add to universal-key fallback chain** checked.

It doesn't have to be an Anthropic key. No key yet? **Free Providers** lists providers with a free tier. You still need an account and key from the provider, and its rate limits apply.

## 2. Test the provider first

Open **Agent Workspace → Advanced → Connect an agent**. Under **Test your provider**, choose your key and a model, then click **Send a test prompt**.

Wait for a line starting with `Reply:`. It names the provider and model that answered. If this step fails, fix the key or model before you touch Claude Code. A test on a paid provider may be billed.

This step only checks the provider. The setup below can use any Anthropic key in your vault and your whole fallback chain, not just the provider you tested.

## 3. Connect Claude Code

1. In InfinityKeys, open **Universal Key** and click **Copy**.
2. In a terminal on macOS or Linux, run:

```bash
read -rs ANTHROPIC_AUTH_TOKEN
export ANTHROPIC_AUTH_TOKEN
export ANTHROPIC_BASE_URL=http://127.0.0.1:8790/anthropic
unset ANTHROPIC_API_KEY
```

Run the first line on its own, paste the key and press Enter. Nothing appears as you paste. Then run the other three.

On Windows PowerShell:

```powershell
$secret = Read-Host 'Paste your InfinityKeys key' -AsSecureString
$env:ANTHROPIC_AUTH_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:8790/anthropic'
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
```

To go back, close that terminal. The app's **Copy setup** button gives you the same settings with the key filled in, but pasting that can leave the key in your shell history.

## 4. Get the first reply

In the same terminal, run:

```bash
claude -p "Reply with the single word: ready"
```

For a normal session, go to your project folder and run `claude`.

## Which provider answered?

Don't go by the model name in Claude Code. It asks for a Claude model, but another provider may have answered.

In InfinityKeys, open **Universal Key** and scroll to **Live activity**. `served by` names the key that answered. `failover →` means an earlier key failed and shows which one took over.

With the Universal Key, InfinityKeys tries your Anthropic keys first, even ones that aren't in the chain. Then it tries the rest of the chain in order.

Failover happens before a reply starts. InfinityKeys can't resume a reply that stops partway through.

## Optional: use free models only

To rule out paid providers:

1. Make sure the chain in **Universal Key → Universal key 1** has at least one free model. Add two if you want failover, for example a Groq free-tier key and an OpenRouter key with its model set to `openrouter/free`.
2. In **Unique Keys**, create a key with **Tier** set to **Free: $0 models only**. Copy it now, because it is shown once.
3. Repeat step 3 above with that key.

This key tries only models InfinityKeys counts as $0. If they all fail, the request fails; it does not move to a paid model. InfinityKeys uses its own price list, so check your provider account's billing rules too.

Claude Code sends a lot of text with every request. In our test, a one-line prompt in an empty folder was about 49 KB, before any project files. Some free tiers have per-minute limits too small for that.

## If it doesn't work

- **`401 Use your InfinityKeys universal key or a unique key`**: InfinityKeys didn't recognize the key. Repeat step 3.
- **`401 The provider could not complete the request`**: the *provider* keys behind InfinityKeys were refused. Go back to step 2 and test the provider. If the test fails there too, replace the provider key in **Vault**.
- **Nothing happens for a while**: Claude Code retries failed requests before it shows an error. Press Ctrl+C, then run the prompt again with `CLAUDE_CODE_MAX_RETRIES=1` in front of `claude` to see the error sooner (macOS or Linux).

## What doesn't carry over

Anthropic keys get Claude Code's requests in Anthropic's own format. For other providers, InfinityKeys translates text, images, tool calls and streaming. Extended thinking isn't translated, and token counts are estimates. How well another model handles Claude Code's tools depends on the model.

---

If this got you to a first reply, a [GitHub star](https://github.com/jacobcowanr/InfinityKeys) helps other people find it. If it didn't, [open an issue](https://github.com/jacobcowanr/InfinityKeys/issues) and say which step failed. Leave out your keys.

<sub>Checked December 26, 2026 on macOS with InfinityKeys 3.13.5 source and Claude Code 2.1.337, using fake keys and local test providers. The PowerShell commands were not run. Claude Code is an Anthropic product; InfinityKeys is not affiliated with Anthropic.</sub>
