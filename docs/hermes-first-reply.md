# Connect Hermes Agent to InfinityKeys and get a first reply

[← InfinityKeys](../README.md) · [All guides](index.md)

Hermes gets one local InfinityKeys key. Your provider keys stay in the InfinityKeys vault on your computer.

[Watch the Hermes Agent desktop demo](https://youtu.be/uiR9QhE-2_E). It was recorded with InfinityKeys 3.13.4, a local test provider and fake keys. This guide uses the Hermes command line.

## 1. Install InfinityKeys and add a provider

1. [Download InfinityKeys](https://infinitykeys.app/download) and open it. The standalone GitHub installers are unsigned, so check the checksum and follow the [first-launch notes](platforms-and-builds.md).
2. In **Vault**, click **Add key** and paste a provider key. Leave **Add to universal-key fallback chain** checked.

No key yet? **Free Providers** lists providers with a free tier. You still need an account and key from the provider, and its rate limits apply.

## 2. Test the provider first

Open **Agent Workspace → Advanced → Connect an agent**. Under **Test your provider**, choose your key and a model, then click **Send a test prompt**.

Wait for a line starting with `Reply:`. It names the provider and model that answered. If this step fails, fix the key or model before you touch Hermes. A test on a paid provider may be billed.

## 3. Connect Hermes

Click **Continue to Hermes setup**, then **Copy setup**. The copied text has three parts:

1. **A key line** for Hermes's private `.env` file. Run `hermes config env-path` to find the file.
2. **An `infinitykeys` provider** for `config.yaml`. Run `hermes config path` to find it. If you already have a `providers:` section, add `infinitykeys` inside it. Add the `model:` section only if your file doesn't have one.
3. **A launch command** that looks like this:

```bash
hermes chat --provider infinitykeys -m openrouter/free
```

Your command has the model you tested. Don't paste the whole block into a terminal; the first two parts belong in files. The key works on your computer only, but keep it out of screenshots and issues.

## 4. Get the first reply

Run the launch command and send:

```text
Reply with the single word: ready
```

When Hermes answers, the InfinityKeys setup window changes to **Connected to InfinityKeys**.

## Optional: use free models with failover

The setup above always uses the one provider you tested. To let InfinityKeys try another provider, use a key with the fallback chain instead:

1. Make sure the chain in **Universal Key → Universal key 1** has at least two free models, for example a Groq free-tier key and an OpenRouter key with its model set to `openrouter/free`.
2. In **Unique Keys**, create a key with **Tier** set to **Free: $0 models only**. Copy it now, because it is shown once.
3. Put that key in the `.env` line, and change the provider in `config.yaml` to:

```yaml
providers:
  infinitykeys:
    name: InfinityKeys
    base_url: "http://127.0.0.1:8790/v1"
    api_key: "${HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY}"
    model: "auto"
```

4. Start Hermes with `hermes chat --provider infinitykeys -m auto`.

With model `auto`, this key tries only models InfinityKeys counts as $0. If they all fail, the request fails; it does not move to a paid model. InfinityKeys uses its own price list, so check your provider account's billing rules too.

Failover happens before a reply starts. InfinityKeys can't resume a reply that stops partway through.

## Which provider answered?

In InfinityKeys, open **Universal Key** and scroll to **Live activity**. `served by` names the key that answered. `failover →` means an earlier key failed and shows which one took over.

## If Hermes says it rejected your API key

Hermes may say **custom rejected your API key** when the *provider* key behind InfinityKeys was refused. Don't rerun `hermes setup`. Go back to step 2 and test that provider in InfinityKeys. If the test fails there too, replace the provider key in **Vault**; the Hermes setup can stay as it is.

## This is not the MCP setup

The steps above send Hermes's model requests through InfinityKeys. **Connect via MCP** on the same screen is separate: it gives Hermes tools, such as checking key health, and does not change which model answers.

---

If this got you to a first reply, a [GitHub star](https://github.com/jacobcowanr/InfinityKeys) helps other people find it. If it didn't, [open an issue](https://github.com/jacobcowanr/InfinityKeys/issues) and say which step failed. Leave out your keys.

<sub>Checked December 26, 2026 on macOS with InfinityKeys 3.13.5 source and Hermes Agent 1.0.7, using fake keys and local test providers. Hermes Agent is a third-party project, not affiliated with InfinityKeys.</sub>
