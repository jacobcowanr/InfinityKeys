# Connect OpenCode to InfinityKeys and get a first reply

[← InfinityKeys](../README.md) · [All guides](index.md)

OpenCode gets one local InfinityKeys key. Your provider keys stay in the InfinityKeys vault on your computer.

[Watch a revoked key fail over in OpenCode](https://infinitykeys.app/how-it-works#walkthrough) (72 seconds).

## 1. Install InfinityKeys and add a provider

1. [Download InfinityKeys](https://infinitykeys.app/download) and open it. The standalone GitHub installers are unsigned, so check the checksum and follow the [first-launch notes](platforms-and-builds.md).
2. In **Vault**, click **Add key** and paste a provider key. Leave **Add to universal-key fallback chain** checked.

No key yet? **Free Providers** lists providers with a free tier. You still need an account and key from the provider, and its rate limits apply.

## 2. Test the provider first

Open **Agent Workspace → Advanced → Connect an agent**. Under **Test your provider**, choose your key and a model, then click **Send a test prompt**.

Wait for a line starting with `Reply:`. It names the provider and model that answered. If this step fails, fix the key or model before you touch OpenCode. A test on a paid provider may be billed.

## 3. Connect OpenCode

1. Under **Connect an agent**, choose **OpenCode**, then click **Copy setup**.
2. Paste it into `~/.config/opencode/opencode.json`. If that file already has settings, merge in the `infinitykeys` provider and the `model` line instead of replacing the file.
3. Restart OpenCode. If it keeps using the old settings, run `opencode reload`.

The copied file contains your InfinityKeys key, so don't commit or share it.

## 4. Get the first reply

```bash
opencode run "Reply with the single word: ready"
```

When OpenCode answers, the InfinityKeys setup window changes to **Connected**.

## Optional: use free models with failover

The setup above always uses the one provider you tested. To let InfinityKeys try another provider, use a key with the fallback chain instead:

1. Make sure the chain in **Universal Key → Universal key 1** has at least two free models, for example a Groq free-tier key and an OpenRouter key with its model set to `openrouter/free`.
2. In **Unique Keys**, create a key with **Tier** set to **Free: $0 models only**. Copy it now, because it is shown once.
3. Put the key in an environment variable named `INFINITYKEYS_KEY`. The [Quick Start](https://infinitykeys.app/quick-start) shows how to do that without saving it in your shell history.
4. Use this in `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "infinitykeys/auto",
  "providers": {
    "infinitykeys": {
      "name": "InfinityKeys",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "http://127.0.0.1:8790/v1",
        "apiKey": "{env:INFINITYKEYS_KEY}"
      },
      "models": { "auto": { "name": "InfinityKeys auto" } }
    }
  }
}
```

5. In the same terminal, run:

```bash
opencode run --standalone "Reply with the single word: ready"
```

`--standalone` matters here: OpenCode normally uses a background service, which may not see a variable you just set.

This is OpenCode's current [custom provider format](https://opencode.ai/docs/providers/). The setup InfinityKeys copies uses the older field names, which OpenCode 2.3.2 still accepts.

With model `auto`, this key tries only models InfinityKeys counts as $0. If they all fail, the request fails; it does not move to a paid model. InfinityKeys uses its own price list, so check your provider account's billing rules too.

Failover happens before a reply starts. InfinityKeys can't resume a reply that stops partway through.

## Which provider answered?

In InfinityKeys, open **Universal Key** and scroll to **Live activity**. `served by` names the key that answered. `failover →` means an earlier key failed and shows which one took over.

One prompt can show up as two requests in Live activity.

## If OpenCode shows a 401

A `401` or `provider.auth` error can mean the *provider* key behind InfinityKeys was refused. Go back to step 2 and test that provider in InfinityKeys. If the test fails there too, replace the provider key in **Vault**; your OpenCode setup can stay as it is.

---

If this got you to a first reply, a [GitHub star](https://github.com/jacobcowanr/InfinityKeys) helps other people find it. If it didn't, [open an issue](https://github.com/jacobcowanr/InfinityKeys/issues) and say which step failed. Leave out your keys.

<sub>Checked December 26, 2026 on macOS with InfinityKeys 3.13.5 source and OpenCode 2.3.2, using fake keys and local test providers. OpenCode is a third-party project, not affiliated with InfinityKeys.</sub>
