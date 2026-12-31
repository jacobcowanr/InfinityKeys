# Changelog

User-facing changes, newest first.

### Unreleased

- **ChatGPT plan:** Sign in with ChatGPT and chat with its models in Agent Workspace, with no API key. Chats count toward your ChatGPT plan, and the sign-in works only in Agent Workspace.
- **Agent Workspace, Local / Uncensored:** Chat with the models in your `ik:uncensored` list that run on this computer. If they fail you get an error, never a cloud model, and the other choices never use them. Long chats are shortened to what the model can read; the saved chat keeps everything.
- **Provider switches:** Usage shows what it cost when a chat moved to another key or model and the prompt had to be read again without a cache. Keys Audit marks each switched answer. When the cost can't be known it says so and never shows $0.
- **Cached prompt tokens:** They now count at the model's cache price when the provider reports them. Spend caps and key budgets fill more slowly on cached prompts, and slightly faster when Claude stores one. Earlier usage isn't recalculated.
- **Desktop runtime:** Updated Electron to 45.8.3.

### 3.14.0

- **New desktop layout:** The app opens on a new Home page with gateway status, your fallback order, key health, today's cost and recent failovers. The Vault is a list with details beside it, with response times and speed tests. Search finds saved keys by name and runs actions, and there is a new Dark and Light palette.
- **Agent Workspace:** A built-in chat replaces the Agents & MCP page. Add a key and start typing: it uses your Universal Key, streams answers, and shows which model answered, how fast and at what cost. It starts on free models only and asks before it reads or changes a file. Your agent connections are under Advanced and MCP is under Tools & Permissions.
- **Team Members:** One place for agents, workflows and people, each with its own key, limits, usage and speed.
- **Easier fallback setup:** "Set it up for me" proposes an order for you to look over. "Review & test" sends the keys you tick a few short questions and ranks them; paid keys may be charged a small amount. Drag and drop to reorder.
- **Spanish and Canadian French:** For the app window, with a language selector on the lock screen. Some system prompts and messages are still in English, and no native speaker has checked either language.
- **Free and Cheap tier keys are stricter:** Pinning a model in your fallback order no longer makes it free. A Cheap key now judges it by its list price, and a model with no known price is refused. Check any tier key that relied on a pinned model.
- **Free tiers and cost:** Usage, caps, budgets and Cheapest now count a model at its list price unless it is known to be free. Before, every model from a provider with a free tier counted as $0, so a budget couldn't stop paid ones. A model with no known price shows as unpriced, and a key with a budget can't use it. Usage already recorded isn't changed. `ik:free` now uses only models known to be free, also from a list you set yourself. If your free tier covers another model, set its price to 0 under Usage.
- **Model catalog:** Prices, sizes and abilities from Models.dev, OpenRouter, OpenCode, Nous and Hermes, with a copy in the app and a Refresh button. Every model shows its price, and you can search all prices. Usage estimates now use the exact list price when it is known.
- **OpenCode Go:** Requests carry one private conversation ID per chat, which Go requires. If your app sends no ID, Go is skipped and the next key answers.
- **Add Key:** An unknown key now needs a provider choice, and the form shows the address it will use.
- **One Universal Key by default.** You can still add more. Management keys are kept out of fallback orders, combos and routes.
- **Leak Scan:** Scans only the folders you chose, says when it couldn't read something, and shows which imports failed.
- **Fixes:** Resetting custom colors now lasts. Locking the app closes open dialogs, and Enter in a dialog uses the main button. Hanging up on a streamed answer no longer skips a budget. The Tokens tab counts saved tokens, and the Add Key window no longer scrolls sideways.

### 3.13.5 (local candidate)

- **Clipboard clearing works again.** Copied keys stayed on the clipboard instead of clearing after the time set in Settings. They now clear on time, and anything you copy afterwards is left alone. **Paste from clipboard** and the offer to save a key you copied also read the clipboard correctly again.
- **Agents & MCP:** Compare model routing and tool access before choosing a setup.
- **Desktop runtime:** Updated Electron to 45.7.0.
- **Hermes setup:** Continue from a successful provider test, copy one prompt to verify the connection in Hermes, and see when InfinityKeys receives the reply.

### 3.13.4 (local candidate)

- **Setup fixes:** IK key limits and stopped servers now have their own test messages. Saved setups can be disconnected after a restart, and replies can confirm a connection without token usage metadata. Failed fresh Hermes setup removes its newly written credential; manual Hermes setup uses a named credential instead of changing OpenAI variables.

- **Test a provider:** Send an explicit tiny test prompt from Connect an Agent after a key passes validation. See the reply, provider, model and latency. The test uses only the selected key and bypasses cached replies.
- **Confirm agent setup:** OpenCode and Hermes can use a dedicated setup address; IK marks the client Connected after its first successful completion. Setup addresses remain on the selected provider and are saved in the encrypted profile.
- **Hermes credentials:** The launch plan supplies the key through the environment instead of a command-line argument.

### 3.13.3 (local candidate)

- **Navigation:** The sidebar has a dedicated **Security & Diagnostics** entry above Activity. It opens Leak Scan without starting a scan. Sidebar selections reset to the top of the page.
- **Agent and MCP setup:** One A–Z picker per panel, with product logos where available. OpenClaw gets a gateway config, Claude Code and Claude Desktop sit together, and a separate generic row covers compatible local MCP clients.
- **Local Models:** Expand the Ollama inventory inside **Universal Key**. Browsing it does not change your fallback order.
- **Onyx:** The theme now saves and survives relaunch.

### 0.3.13 (2026-12-12)

- **Your vault key is protected by Windows itself.** On Windows the vault's data key is now stored DPAPI-protected (scoped to your Windows user account) inside the vault folder instead of as a plain file, so it can no longer be read straight off the disk and a copied or synced vault file is useless on another machine. Vaults created before this release are upgraded automatically the next time the vault opens — the new storage is verified before the old one is replaced, and if the upgrade can't finish your vault keeps working exactly as before and the app retries later. Windows key protection cannot stop malware running as your user; the vault passphrase remains the strongest at-rest protection, and turning it on, off or changing it works exactly as before.

### 0.3.11 (2026-12-10)

- **One full-width card per key.** Every key in the Vault is a card: the name runs across the screen, the notes, purpose and status sit underneath, and the Check / Show / Copy / Edit / Delete buttons line up at the bottom right. The card's left edge keeps the health-color stripe.
- **Start and stop your GPU servers from DSH.** The MCP server gains **list_servers**, **server_start** and **server_stop**, so DeepSeek Harness (or any MCP agent) can drive the servers behind your uncensored models. Off by default: turn on **Let agents start and stop linked servers** in Agents & MCP; listing is always allowed and every start or stop lands in the audit trail. The agent cannot change the idle auto-stop or save snapshots, and this copy never auto-stops a server on its own.
- **A blue glow when an update is waiting.** While a newer release is on GitHub and not dismissed, the Settings gear in the sidebar carries a glowing blue dot and the **Open downloads** button in Settings → General pulses blue.
- **Vault tabs.** The Vault header now files your keys in tabs with counts: **All keys**, **Regular keys**, **Uncensored keys**, **Web scrapers** (search and scraping providers such as Tavily and Firecrawl), **Tokens**, **Secrets** and **SSH**, then **Providers** and **Leak Scan**. A category with nothing in it keeps a dimmed tab with no count, and the strip wraps on narrow windows.
- **File a key where you want it.** The Add key and Edit forms have a **Category** choice. **Automatic** (the default) files by name, provider and tags as before; picking **Regular keys**, **Uncensored keys**, **Web scrapers**, **Secrets** or **SSH** always wins, and **Automatic** puts it back. Tokens stay classified by the app.
- **Name your universal keys from the picker row, and search the chain picker.** The name field for the selected universal key now sits beside the key 1 / 2 / 3 switch. **Add from saved keys** has a search box that filters by key name, provider and notes, so you can find the keys you want without scrolling through every provider.
- **Uncensored server models are never flagged as not working.** A key whose uncensored model is served by your own rented server (linked server, Thunder address, or RunPod pod key) is skipped by health checks and counts, so a stopped server no longer marks a good key invalid. It still serves requests while its server is running, and is skipped while it is not.
- **Server instance keys are checked at the instance, not the account console.** A model key for your own instance behind a server provider (Vast.ai, RunPod, Thunder Compute and similar) is health-checked at its own base URL, the way the provider intends, instead of against the account API that rejects it. Plain-HTTP instance addresses are never contacted and no longer count as a key that is not working. Account keys themselves (no base URL) are checked exactly as before.
- **Provider sections: model providers and API providers.** The Providers page and the Add-key provider list now group providers into **Model providers** and **API providers** (search, server, media, payment and other account/API services), so an API provider is not mistaken for a model endpoint.
- **MCP snippets for more agents.** Agents & MCP → Connect an agent now also offers copy-ready InfinityKeys MCP setup for Codex CLI, OpenCode, Gemini CLI, Grok Build, DeepSeek Harness (DSH), Antigravity and ZCode / Z.ai, each in that client's own config format, alongside the existing Claude Code, Claude Desktop/Cursor/Windsurf and Hermes snippets. Clients without a native MCP format (Ollama, Obsidian without a plugin, Grok chat, OpenWhispr, OpenMouseBot) are pointed at the generic snippet or the gateway instead of a guessed config. The panel also says plainly that Grok chat and Grok Bot connector forms ask for a public HTTPS MCP URL, which InfinityKeys' local stdio server cannot provide — the supported Grok connection is Grok Build on this computer.

### 0.3.10 (2026-12-10)

- **Three universal keys.** A switch at the top of **Universal Key** moves between keys 1, 2 and 3. Each has its own name, key and fallback chain, and can be copied and rotated on its own. Keys 2 and 3 use only their own chain, and work from this computer only, not over network access.
- **Start and stop your GPU server from InfinityKeys.** Link a Custom or RunPod key to its Thunder Compute or RunPod server with **Link server**, then use **Start** and **Stop** on that key.
- **Idle servers stop by themselves** after 20 minutes without a request (change or turn off per server). Only requests through InfinityKeys count as use, and the app must be open on that profile with your computer awake.
- **Thunder Compute is stopped by deleting the server**, so InfinityKeys does it only when a ready snapshot of the linked name exists. **Save snapshot** keeps your latest changes first.
- **Stopped servers are skipped.** The universal key moves on to the next key in your chain instead of waiting on a server that is off, and a stopped server is not reported as a broken key.

- **Windows looks like the Mac app.** The separate title bar and menu bar are gone: the sidebar runs to the top of the window, and minimize, maximize and close sit on the page. On Windows 11 22H2 and newer, Pro Terminal is see-through as it is on a Mac.
- **Microsoft Store installs update from the Store.** They no longer check GitHub or offer its installer; **Settings → General** opens the Microsoft Store instead.
- **A RunPod start blocked by a full machine makes the same pod on another one.** The key then points at the new pod, and the old pod stays stopped. A pod with saved storage, a pod in a cluster, or a pod with no GPU is not copied. A new pod that costs more is stopped at once and used on the next **Start**.
- **A bright Running badge on a server that is on**, so one that is billing stands out. When a host refuses a start, its reason is shown in full.
- **RunPod server controls for a pod's own model key.** A RunPod entry whose address is the pod's own can be linked to its pod and started and stopped; before, only the RunPod account key could.
- **Stopping a server clears its green Valid mark.** A stopped server is not checked, so its key shows as unchecked until the server is started and checked again.
- **Pick the exact key and model behind `ik:uncensored`.** In **Universal Key → Smart routing**, the `ik:uncensored` alias stays off until you choose a saved OpenAI-compatible key and enter its exact model ID. It never uses the ordinary fallback chain, and it answers model requests only.
- **Additional gateway keys on the Universal Key page.** Make a separate, revocable key for each client on the same gateway address. Each key has its own limits.
- **Moderation labels in model pickers.** Models show **Top provider: moderated**, **Top provider: not moderated** or **Moderation unknown**, separately from price. The labels describe catalog data and do not change routing or guardrails.
- **Choose model** in Smart routing opens or loads the list for the provider you picked.

### 0.3.9 (2026-12-09)

- **RunPod and cheaper server providers.** The catalog now lists RunPod, Vast.ai, Akash, SaladCloud, Thunder Compute, Hyperstack and JarvisLabs under a new **server** category, plus the low-cost chat providers DeepInfra, CoreWeave, AkashML, Prime Intellect and Crusoe. All are paid, so turn off **Free only** to see them. RunPod keys are recognized when pasted.
- **Free, Cheap and Paid agent keys.** A unique key can be limited to a price tier when you create it. **Custom** stays the default.
- **Clearer model choice in Smart routing.** Choosing a provider loads its models, grouped by price with the newest first.
- **Know when a new version is out.** Unsigned Mac builds, Windows and Linux check GitHub for a newer release at most once a day and show a notice. Nothing is downloaded, and **Settings → General** turns it off.
- **Set up a new device from a backup.** A fresh install can restore its vault from an encrypted backup.
- **Guided first connection.** The app checks that the local gateway is ready when you connect a client.
- **Smaller downloads, tighter permissions.** Packages leave out unneeded files, the app window has no browser permissions, and each build is checked for bundled secrets.

### 0.3.8 (2026-12-06)

- **Edit a saved key.** Each row in Keys now has an **Edit** button. Swap a key that failed (invalid, out of credits) for a new one, or load the saved key to fix a typo, without deleting and re-adding it.
- **GitHub tokens are filed under Tokens.** A `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`/`github_pat_` value, or a name like `GITHUB_TOKEN_N8N` or `GH_PAT_CI`, now goes to Tokens instead of API keys, and never joins the fallback chain. To route one to GitHub Models anyway, add it with **This is an API key**.

### 0.3.7 (2026-12-06)

- **Nous Portal (Hermes) keys can join the fallback chain.** They route to `https://inference-api.nousresearch.com/v1` (default model `deepseek/deepseek-v4-flash`). Nous is pay-as-you-go, so every request routed there spends Nous credits. Nous has no free authenticated endpoint, so its keys are not health-checked; the first request through the chain shows whether a key works.
- **OpenCode is easier to find and routes correctly.** The catalog lists it as **OpenCode (Zen)** and sends requests to OpenCode’s documented endpoint, `https://opencode.ai/inference/openai/v1`, with a key check and a default model. OpenCode’s free models work only inside OpenCode, so requests routed there use paid models. It is not a free provider, so turn off **Free only** to see it in the catalog.

### 0.3.6 (2026-12-06)

- Windows Hello covers vault unlock, revealing or copying protected secrets, unencrypted exports, and security changes. The app passcode remains an alternative, and separate profiles still use their own passcodes.
- Windows **Settings → Check for updates** detects newer official installers and opens GitHub for manual download; it never installs an unsigned update.
- Local text-to-speech can render WAV audio with the installed Windows system voice, without a cloud provider.
- Closing the Windows window leaves the gateway running when a system tray icon is present. Use **Quit InfinityKeys** in the tray to exit.

### Unreleased (2026-11-18): public-repo cleanup and quieter surfaces

- **Importer: camelCase description fields in plain-text notes are no longer keys (2026-12-03).** A note line such as `apiKeyLabel=work-laptop`, `tokenName: deploy`, `tokenScopes: repo,workflow` or `githubTokenExpiry: 2027-01-01` was imported as a key. camelCase names are now split into parts the same way as `GITHUB_TOKEN_LABEL`, so these lines are skipped. Real keys under camelCase names (`apiKey`, `openaiKey`, `hostingerApiKey`) and known key shapes still import.
- **MCP: agent imports of cloud credentials are stored correctly (2026-12-03).** When an agent imported text with `import_keys_from_text` (or `import_keys_from_file`) and it held grouped cloud variables (Cloudflare R2, AWS S3 and similar), the MCP server saved them as one bogus API key whose "secret" was every value joined together. They are now saved as one cloud credential, the same as an import in the app. If an agent imported cloud variables before this fix, delete the resulting key (named after the cloud provider, masked value starting `clou…`) and import the credential again.
- **MCP: `add_key` no longer puts keys that can't serve the chain into it (2026-12-03).** With `addToChain`, an agent could add a key with no chat endpoint (a custom key with no base URL, Stripe and similar) to the fallback chain, which `set_fallback_chain` and the app's import already refuse. The key is still saved; the reply says it was not added to the chain and why.
- **MCP: `import_leaked_key` takes one file, not a folder (2026-12-03).** Given a folder instead of a file, it walked everything under that folder before asking for approval, then imported the first new key it found on the given line of any file there. It now refuses anything that is not a file.

- **Six new themes (2026-12-02).** **Settings → Appearance** adds **Cotton Candy**, **Lagoon**, **Matcha**, **Blue Hour**, **Daybreak** and **Graphite**, each with a full-window preview. Every one passes the same WCAG AA text check as the existing themes, applies before the first paint and on the phone dashboard, and keeps the status colors distinct. Graphite's carbon-fiber weave turns to solid charcoal when background effects are off. Screenshots: `docs/themes/`.
- **Show what you typed before saving (2026-12-02).** The app passcode, vault passphrase, export, import, backup and remote-passcode fields in Settings each have a **Show** button. It switches the field to plain text (with spell-check off) and back to **Hide**; the field is hidden again whenever the page redraws, for example after saving.
- **Importer fixes (2026-12-02).**
  - Keys whose provider name merely contains host, model, port or base (`HOSTINGER_API_TOKEN`, `MODELGO_API_KEY`, `PORTKEY_API_KEY`, "Nous Portal API key") are imported again; those words only rule out a field when they are a whole part of the name.
  - Fields that describe a key rather than hold one (`GITHUB_TOKEN_LABEL`, `*_NAME`, `*_DESCRIPTION`, `*_TYPE`, `*_SCOPES`, `*_EXPIRY`, `*_CREATED`) are no longer imported as keys.
  - Discord bot tokens are recognised by their value shape (or a "Discord bot" name) and go to Tokens, whatever the variable is called.
  - Cloudflare R2 keys are imported from CSV and table rows as well as `.env` lines, become their own R2 credential, and no longer pull a general `CLOUDFLARE_API_TOKEN` into it; they only borrow `CLOUDFLARE_ACCOUNT_ID` for the endpoint.
- **Pro Terminal: the logo replaces the block cursor (2026-12-02).** Page titles end in the ∞ InfinityKeys logo, drawn in the theme's own gradient, instead of a block cursor.
- **Pro Terminal: the Settings gear and ⌘K button work again (2026-12-02).** In the Pro Terminal theme, clicking the gear or ⌘K at the bottom of the sidebar did nothing. The theme's sidebar shine turned that strip back into part of the window's drag area, and macOS swallows clicks there. The shine no longer counts as a drag area, and a test checks every sidebar overlay. The ⌘K keyboard shortcut was never affected. The theme screenshot in `docs/themes/` now shows the current look.

- **Security: fixes from a second, independent test (2026-11-27).**
  - The app opens locked whenever a passcode, Touch ID or auto-lock is set up, and a passcode is asked before reveal and copy. While locked the page gets nothing from the vault, agent approvals are denied, and the phone dashboard refuses login and reads. The alert webhook is no longer shown after saving (use **Remove webhook** or type a new one).
  - A unique key's budget now holds under parallel requests: with no `max_tokens` they run one at a time (429 + `Retry-After`). An abandoned stream still counts.
  - Health checks, the check-URL scan and the model list no longer follow a redirect to another host with your key. A provider feed can no longer claim key prefixes. A token filed under an API provider is treated as a token.
  - Unique and network keys reach only chain keys (or their listed providers), and see no key names or provider account headers.
  - Web pages on `localhost`, requests with an empty `Host`, and encoded `..` paths are refused. `/health` details need the universal key. One good request no longer resets the bad-login cool-off. Provider errors never echo a stored key.
  - The old unsigned approval route is gone: **restart your agents** so they load the current MCP server. Turning the cache on or enlarging it, changing expiry or rotation, and scanning folders outside your configured ones now need approval.
  - `.env` exports can't run commands when sourced. The response cache is encrypted. Export and backup folders are created private. You can delete a key's old versions.
  - The packaged app refuses debugger switches and has the `NODE_OPTIONS` and inspect fuses off. The Testing app ignores inherited `INFINITYKEYS_*` variables.

- **Security: tighter limits on unique and network keys, and approvals that can't be faked.**
  - Unique keys and the network access key may now only send chat, completion, response, embedding and Anthropic message requests. Files, fine-tuning, organisation, stored responses, image and audio endpoints and deletes are refused (403); the universal key on this Mac can still use them.
  - Their requests must be a plain JSON object, and the gateway sends exactly what it checked (a multipart body or a byte-order mark could slip a disallowed model through).
  - A unique key with a budget can't use a model with no known price (add the price under Usage).
  - When a provider returns an error, a unique or network key gets the HTTP status and short error code only, never the provider's message or your key names.
  - Revoking a unique key over MCP now needs approval.
  - Approval requests from the MCP server are signed with a key derived from the vault, and "approved" is only believed when signed back; the universal key is no longer sent with them. Restart agents that use the MCP server so they run the new code.
- **Security: a token still stored as an API key can no longer be sent out.** Found by token tests on 2026-11-27: such a key (for example `CLAUDE_CODE_OAUTH_TOKEN` before it was moved to Tokens) was sent upstream through the fallback chain, through the `ik:cheap` / `ik:fast` / `ik:best` aliases even with an empty chain, and through the Anthropic route, and **Add key** could put it in the chain. Token keys are now kept out of the chain (one chained earlier is ignored and dropped on the next write), the chain picker, smart routing, the Anthropic route and the Agent Monitor's key list. The importer and the app also recognise token names with a number or environment suffix (`DISCORD_BOT_TOKEN_2`, `..._TOKEN_PROD`) and camelCase (`botToken`), which were filed as API keys.
- **A Tokens tab, separate from API keys.** Vault now has **Keys | Tokens | Leak Scan**. The Tokens tab holds OAuth access and refresh tokens and bot tokens (the old "OAuth tokens" panel, renamed, now with a Discord bot provider that links to the developer portal). A secret is recognised as a token by name (contains `OAUTH` with TOKEN/ACCESS/REFRESH, or ends in `_TOKEN`, such as `DISCORD_BOT_TOKEN`) or by value (Anthropic `sk-ant-oat…` / `sk-ant-ort…`); `GITHUB_TOKEN` and `HF_TOKEN` stay API keys because those providers accept them as keys and the app can check them. Paste keys and Import files send tokens to the Tokens tab with the right provider. Keys already stored as API keys that are really tokens are flagged on the Keys tab ("2 keys are really tokens") with **Move to Tokens** (one, or all): the secret is copied into a token, taken out of the fallback chain and the API-key entry removed, in one vault write, and nothing is removed unless its token was stored. Tokens are no longer sent to an API-key health check, so they stop showing as Invalid ("Token. Not an API key, so it is not health-checked"), and they are not listed under "Keys to swap".
- **The app now scans for a key's health-check URL.** Keys that said "No health check defined for this provider" are scanned automatically (when added, by **Check**, and once a day by Check all and the hourly check). The scan only ever sends the key to hosts that are vetted: your own base URL for that key, the provider's endpoint from the bundled list, or a short built-in list of services recognised by key name, with each URL taken from the service's own documentation (Vercel AI Gateway, Nous Portal, CometAPI, v0, Browse AI, Devin). Under a base URL it tries `/models`, `/v1/models`, `/me`, `/user`, `/account` and `/status` and keeps the first that answers 2xx. For a known service a 401 also proves the URL, so a rejected key is reported as Invalid instead of Unchecked. The URL found is saved on the key (Edit → Advanced shows it, and saving the key no longer drops its check). A key whose name matches nothing known is not sent anywhere; its message says to add the service's API base URL under Edit → Advanced, and the scan then finds the check itself. Failed scans are not repeated more than once a day; pressing Check always scans again.
- **Errors are red, not pink.** The "invalid" colour (badges, the Vault banner and bar, the left edge of broken rows, Delete and Swap buttons) was a rose pink in the dark and light themes. It is now a true red (`#ec3838` on dark themes (with a darker `#c81e1e` for fills, edges and glows), `#991b1b` on light), with matching red text and tint tokens. Pro Terminal was already red, and Colorblind keeps its orange on purpose. The big numbers in the Vault status tiles are now plain white; the tile's tint and glow carry the state.
- **"Checking…" while a key is being checked.** The key's status badge shows a spinning ring and "Checking…" (and its Check button reads "Checking…") for as long as its health check runs, whoever started it; Check all shows "Checking N…".
- **Rest of the screens polished, and four fixes you asked for.** (1) **Where an OAuth token comes from:** a key named like `CLAUDE_CODE_OAUTH_TOKEN` no longer sends you to the API-keys page. Its row says **Where to get it** and **Add as OAuth token**, which opens the Add token dialog with the provider chosen, a "Where to get it" box (Anthropic: copy `claude setup-token`; Google, GitHub, Microsoft, Slack and Notion: their OAuth-app console) and the name filled in. The dialog shows that box for any provider you pick. (2) **Check** now says what it found (a toast such as "OPENAI_API_KEY: Invalid — Rejected by provider…", or "Checked 6 keys: 4 valid, 2 invalid") and the button can no longer get stuck on "…". (3) **Profile switcher moved into Settings → Profiles** ("Active profile"); the gear sits alone at the bottom left of the sidebar and its tooltip names the active profile when there are several. (4) **Date and time stamps:** the vault stamps each key, OAuth token and cloud credential when it is added, and the Vault, OAuth and cloud lists show "Added Nov 19, 2026, 3:42 PM". Also: setup snippets and code boxes wrap at spaces instead of mid-word, and Diagnostics headings have room above them.
- **UI polish pass.** The Vault status tiles now sit in one even row (four per row with Retired, or when the window is narrower than 1180 px) instead of leaving "Unchecked" alone on a second row. Date fields (Expires, Issued) were unstyled browser boxes and now match the other inputs, in every theme. All inputs and dropdowns share one height, so form rows line up (Unique Keys, Team Members, Keys Audit). Placeholders no longer truncate ("Model (default)" in the chain, shorter Audit search hint), and placeholder text uses the theme's dim colour.
- **A place for OAuth tokens.** New **Vault → OAuth tokens** section: access token, refresh token, expiry (with an "expires in N days" or "expired" badge), scopes and optional client ID and secret, plus an Add/Edit dialog with format hints in each field. They are stored encrypted in the vault like everything else, kept out of the universal key and the fallback chain, and copied to the clipboard only after the unlock check. They are covered by export and import, passphrase backup and restore, the key register (names, scopes and expiry only) and Remove all data. The importer now routes `NAME=value` lines named like `CLAUDE_CODE_OAUTH_TOKEN` (a name with `OAUTH` and `TOKEN`, `ACCESS` or `REFRESH`) and Anthropic `sk-ant-oat…` / `sk-ant-ort…` tokens there instead of into API keys, and no longer imports OAuth client IDs or client secrets as API keys. The Paste keys box now shows each accepted format as ghost text, and its description explains how OAuth tokens are recognised. Agents (MCP) cannot read or import OAuth tokens. Tokens already stored as API keys are not moved automatically.
- **The importer no longer turns identifiers and links into keys.** Pasting a `.env` could add `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_CLOUD_PROJECT_NUMBER` and `VITE_GOOGLE_CLIENT_ID` as Google keys (and put them in the fallback chain), and a sentence like "Keys from https://…" could become a key whose value was the rest of the URL. Two causes: a name-rules refusal was being re-tried by the looser free-text "label" scan (whose id filter missed underscored names such as `PROJECT_ID`), and the link guard looked at the value after the colon of `https:` had already been cut off. A `NAME=value` line with an environment-variable-style name is now judged by the name rules only; values that are paths, bare domains or Google OAuth client ids are refused; and `AI_STUDIO` only points to Google when the name starts with it (so `OXYLABS_AI_STUDIO_API_KEY` is no longer labelled Google). Keys already in a vault are not changed.

- **Gateway hardening after a leak-hunt pass.** (1) The per-source cool-off after repeated bad logins now throttles bad logins only: a request with a valid key is never refused because of it, so a stray script on the same address can no longer lock the owner's agents out for a minute. (2) Requests refused for a wrong `Host` or a web-page `Origin` are counted in `blocked` and audited (one audit line per source and reason every 10 seconds, so a flood cannot push real history out of the file), and every direct approval request and its outcome is audited as an `approval` event. (3) The approve/deny dialog no longer repeats what the caller says as fact: the key shown is the vault's own record, the action comes from a fixed list, and anything the caller wrote is labelled "not verified", stripped of control and direction-override characters, and kept short. (4) Unique keys no longer see your key names in `/v1/models`; the universal key and the network key still do.

- **Failed logins now count as blocked.** Calls with no key, a wrong key, a revoked or expired unique key, a planted honey token, or a source already in the short cool-off each add one to the gateway's `blocked` counter. Before, only requests refused after a successful login (for example a scope or budget limit) were counted. Each failure also writes an audit line with the reason (`no_key`, `bad_key`, `revoked`, `expired`) and the source address, and the cool-off start is audited once. The key that was presented is never recorded, and every refusal still returns the same 401 text as before.
- **Accent color option removed from Appearance.** It changed little next to a full theme. Text size, corner roundness and the background-effects switch stay. A previously saved accent is ignored and dropped the next time appearance is saved.
- **More pop on the Vault page.** A health banner at the top says how the vault stands ("All 8 keys healthy" or "3 of 8 keys need attention") with a proportional status bar and legend. Stat cards glow in their status colour when they have keys and fade back when they read zero, the Keys card gets the theme accent, key rows carry a coloured status stripe, and the Keys-to-swap panel is tinted red. It follows every theme, including Pro Terminal and the light ones.
- **"Agent Keys" is now "Unique Keys".** The page, its headings, its error messages and the register's ACCESS column call each one a unique key: one `ik-` key issued to a single agent. The code and the MCP tools still say `scopedKeys` and `list_scoped_keys`, so nothing you have configured changes.
- **Coarena added to the free-provider directory.** One `coa_…` key reaches 20 models behind an OpenAI-compatible endpoint (`https://coarena.ai/api/v1`), with an Anthropic-compatible one at `https://coarena.ai/api`. Three are $0 on the free tier — GPT-6 Luna, Gemini 3.8 Flash and DeepSeek V4.1 Flash 1017; the rest (Claude, GPT-6.2 Sol, Grok 4.7, Kimi K3.1) answer `payment_required` until credits are added. Pasted `coa_` keys are detected automatically. No health-check probe is registered because its `/models` list answers without a key.
- **Gemini CLI removed, Grok Build added, in the monitor agent list.** The subscription list is now Claude Code, OpenAI Codex CLI, Hermes Agent and Grok Build — the CLIs actually installed and signed in on this Mac. Grok Build takes its prompt from a temporary file (it does not read stdin), written mode 0600 and deleted right after the run, so the snapshot never appears in the process list. A saved choice of `cli:gemini` is rejected the same way any unknown agent is, so pick another agent once.
- **No personal identifiers in the public tree.** The LICENSE holder is InfinityKeys. The package author, repository / bugs / homepage URLs, the old `com.valhalla…` app identifier and the update-feed owner are removed or generic; security-reporting links no longer name an account. A test now guards those files against personal strings.
- **Agent Monitor screenshot removed** from the README and the screenshot generator: it showed which agents are signed in on one Mac.
- **Quieter product surfaces.** One spacing rhythm across pages, roomier panels, larger stat numbers, small uppercase labels, and a three-column feature strip on Agent Monitor (secret-free snapshot, your choice of agent, nothing automatic) in the restrained card style of modern secret managers.

### 0.3.3 (2026-11-18, later the same day): quieter key rows

- **A key row shows the key, not the provider's error.** Health checks still read the provider's reply to decide valid / invalid / out of credits, but that reply is not saved or shown. It often repeated part of the key and a "find your API key" link. The row shows one short sentence ("Key works", "Rejected by provider…"). Keys already checked keep the old sentence in the vault file until the next check; the screen shows the short sentence either way.
- **No extra stamp on the key.** The row shows the name, the masked secret, the status, and only the facts you set: environment, your own tags, purpose, notes, and chain position. The provider name appears once, and only when the key's name does not already start with it. Catalog suffixes such as "(Gemini)" and labels such as "chain-ready" or "OpenAI-compatible" stay off the key. Provider cards still say "chain-ready" when that provider can join the fallback chain.
- **Dark theme is flatter.** Stars, the nebula, and the stat-card glow are off on Dark. The page is a flat near-black surface with a plain wordmark. Light, Dark & Red, Modern Galaxy, Pro Terminal, and Colorblind are unchanged.

### 0.3.3 (2026-11-18): remove all data, OpenAI only for OpenAI

- **Remove all data** (Settings → Danger zone). Clears every API key, cloud credential and the fallback chain from the current profile. It needs Touch ID or your app passcode, and you must type `REMOVE ALL`. A safety copy of the encrypted vault (`vault.enc.bak-pre-removeall-…`, mode 0600) is made first; if it can't be made, nothing is removed. Settings, unique keys and history are kept unless you tick them. Register numbers are never reused.
- **Only real OpenAI keys are labelled OpenAI.** A bare `sk-` prefix is used by many providers (DeepSeek, CometAPI and others), so it no longer makes a key "OpenAI". OpenAI is recognised by `sk-proj-`, `sk-svcacct-`, `sk-admin-` and the legacy `T3BlbkFJ` shape. Other bare `sk-` keys are still found by import, leak scan and the pre-commit hook; they are named from the variable name (`DEEPSEEK_API_KEY` → DeepSeek) or filed as Custom. Keys already saved keep their label: edit one to change it.
- **Delete on every key list.** Each key already had Delete in the Vault table; it's now also on the "Keys to swap" and "Expiry & rotation" rows. It asks first and removes the key from the chain too.
- **Uploaded keys are named from their own label** (`GROQ_API_KEY`, "Work laptop"), not "Provider · label". An unlabelled key of unknown provider is named "Key from <file>".
- **Free cloud storage** (Free Providers, under the providers): 17 services with sign-up links, "Get access keys" links where they exist, and an **Add credential** button that opens the cloud-credential form already set to Cloudflare R2, Backblaze B2 or AWS S3. Object-storage services (R2, B2, S3, Google Cloud, Oracle, IBM, Supabase) are separated from file-sync drives (Drive, OneDrive, MEGA, pCloud, Koofr, Filen, Icedrive, Proton, Box, Dropbox), which issue no API keys. The search box filters it too. The list is `data/storage.json`; amounts are what each provider advertised when it was written, so confirm on the site.
- **Free Providers category filter fixed.** With "Free only" on, the menu offered categories that had no free providers (for example "media"), which always showed 0. It now lists only categories that have matches, with counts, and resets to All if the one you chose empties out.
- **InfinityKeys (Testing).** `scripts/make-testing-app.sh` builds a second app, `/Applications/InfinityKeys (Testing).app`, with its own data folder (`~/.infinitykeys-testing`), Keychain item ("InfinityKeys Vault (Testing)"), gateway port (18790) and Electron state, so it runs beside the main app and can't read or change the main vault. Supported by the env vars `INFINITYKEYS_KEYCHAIN_SERVICE`, `INFINITYKEYS_GATEWAY_PORT` (first-run default) and `INFINITYKEYS_USER_DATA`; MCP snippets written by a second install carry its `INFINITYKEYS_HOME` / Keychain service so agents open the right vault.
- **Empty vault.** The Vault page now says "Your vault is empty", explains that keys are encrypted on this Mac, and offers Import files, Paste keys, Add a key and Browse free providers.
- **"OpenAI-compatible" is gone from the app's wording.** Providers that can join the chain are now tagged "chain-ready", and the MCP `list_free_providers` field `openaiCompatible` is now `chainReady`. Kept on purpose, because other tools read them: `OPENAI_BASE_URL` / `OPENAI_API_KEY` in agent snippets, the `/v1` path, and the real OpenAI provider, pricing and Codex CLI entries.

### 0.3.2 (2026-11-18): vault passphrase

- **Vault passphrase (opt-in)**, from the 2026-11-18 penetration test (finding F-1: any process running as you could read the vault key from the Keychain). **Settings → Security → Vault passphrase** wraps the data key with scrypt + AES-256-GCM, so the Keychain holds only ciphertext and the vault can't be opened without the passphrase. `vault.enc` is not re-encrypted. Turn it on, change it, or turn it off there.
- **Sealed start.** A passphrase-protected profile opens sealed: you type the passphrase once at launch (5 tries per 5 minutes per profile); the gateway, timers, keys and settings stay unreadable until then. Locking the screen afterwards doesn't ask again.
- **CLI and MCP.** The CLI prompts for the passphrase (hidden) or reads `INFINITYKEYS_PASSPHRASE`. The MCP server reads the variable, or its tools report that the vault is sealed. Setting the variable in an agent's config puts the passphrase where that agent can read it; see SECURITY.md.
- **Safer Keychain writes.** The data-key item is now updated in place and read back, and the previous value is restored if anything fails (it used to be deleted and re-added). Existing vaults are unchanged until you turn the passphrase on.
- If you forget the passphrase, only a Recovery Backup can restore your keys. Make one first.

### 0.3.1 (2026-11-18): key register

- **Register details for every key** (Edit → Register): a stable register number (`K-001`…), purpose, environment, the date the provider issued it, a status (active / superseded / revoked) and "replaced by". Search covers them too.
- **Retired keys stay out of the way.** A superseded or revoked key leaves the fallback chain and can't be added back. The gateway, smart routing, health checks, reminders and "Keys to swap" all skip it, and `infinitykeys env` leaves it out. The Vault dims it and shows a Retired count.
- **Export key register** (Settings → Export & Import Keys): a Markdown table of every key, with purpose, environment, how agents reach it, dates, the provider's key page, status, replaced-by and last health. It contains no key values, not even masked ones. It's also available from the new MCP `key_register` tool and `infinitykeys register [file]`. `list_keys` and `infinitykeys list` show the new fields.
- Encrypted and plain exports carry the register fields.
- License holder is now "InfinityKeys".

### 0.3.0 (2026-11-18): profiles

- **Profiles.** One install, several people. Each profile has its own encrypted vault, keys, notes, settings, theme, universal key, unique keys, audit log, Keychain item and lock. Switch from the sidebar or the lock screen; manage profiles in Settings → Profiles (create, rename, delete with confirmation). Switching locks the profile you leave.
- **Upgrade is non-destructive.** The existing data becomes the **Default** profile where it is (`~/.infinitykeys`), with the same Keychain item. Only `profiles.json` is added. New profiles go in `~/.infinitykeys/profiles/<id>/`.
- **Gateway, dashboard, MCP and CLI are profile-aware.** The gateway and phone dashboard serve the active profile; a profile's keys only work while it is active. The CLI and MCP server take `--profile <name or id>` or `INFINITYKEYS_PROFILE`, defaulting to the active profile. New `infinitykeys profiles` command.
- **Lock.** With several profiles the app starts locked (the lock screen is the profile picker), and a profile with a passcode unlocks only with that passcode.
- License holder is now "InfinityKey".

### 0.2.1 (2026-11-18): pre-release security pass

- **MCP agent boundary.** `get_universal_endpoint` no longer returns the universal key. `add_key`, real (non-dry-run) imports, `import_leaked_key`, `set_fallback_chain`, `set_model_routes` and `create_scoped_key` need the same Allow/Deny dialog as `get_secret` (unless Raw secret access is "on"). `import_keys_from_file` is off unless `INFINITYKEYS_MCP_FILE_IMPORT=1`. Approval dialogs are rate-limited (one at a time, 10 per 10 minutes, a 30-second cool-off after a denial).
- **Lock.** While locked, every IPC call except a few reads is refused. Lowering a security setting always asks for Touch ID (or the new app passcode on Macs without Touch ID). The renderer can no longer read the clipboard; Paste from clipboard is scanned in the main process.
- **Remote dashboard.** Never returns the universal key to a remote caller; sessions are bound to the client IP; passcode KDF raised to scrypt N=2^17 (older hashes are upgraded on the next login); read-only while the app is locked.
- **Network.** `/health` counters only on this Mac (from the network it needs a key and says only "ok"). Plain LAN addresses need an explicit opt-in; Tailscale is the default. The settings say the network key can spend every key.
- **Gateway.** Short first-byte timeout (15 s streams, 60 s otherwise) so a hung provider fails over quickly; redirects are never followed.
- **No secrets in argv.** The Keychain item is written through `security -i` on stdin; Hermes gets a key only through its environment.
- **CLI.** `infinitykeys env` needs an explicit path and refuses to write inside a git work tree.
- **Vault.** Nested settings merge one level deep; the lockfile holds the writer's pid and is only taken over when that process is gone; the temp file is fsynced before the rename.
- **Auto-update** is off by default and never runs on an unsigned build.
- **Alert webhook** now actually sends (https only, no secrets, 5-second timeout, one per event per minute).
- **Leak Scan** defaults to `~/Projects` plus folders you add (remembered). Obsidian's iCloud folder only if present and you tick it. Home dotfiles only if you add them.
- **Free providers** from the community freellmapi list are labelled "unverified third party". Agent Monitor says what it sends.
- Added `LICENSE` (MIT), `CHANGELOG.md`, a GitHub Actions test workflow, and a rewritten `SECURITY.md` that states the Keychain limitation plainly.

### 2026-11-17: hardening and app icon

- **App icon.** Added a galaxy-themed icon (midnight-blue and purple nebula, starfield, the gradient infinity mark from the sidebar). The source is `build/icon.svg`, rendered to `build/icon.png` and `build/icon.icns`, and wired into `electron-builder`. The icon also shows in the Dock when you run from source.
- **Gateway hardening.** The gateway now answers only to loopback `Host` names (`127.0.0.1`, `localhost`, `::1`), which blocks DNS-rebinding pages. It rejects requests that carry a web-page `Origin` (including `null`). Oversized bodies get `413` instead of `500`. JSON replies are sent with `Cache-Control: no-store`.
- **No keys over plain http to the internet.** Health checks and the gateway now refuse to send a key to an `http://` URL unless it's this Mac or the local network (localhost, 127.x, 10.x, 172.16–31.x, 192.168.x, `.local`, `::1`). `https` works as before. Blocked keys show a clear message, and the gateway skips them and moves on to the next key in the chain. A malformed custom check URL now shows an error instead of crashing the check.
- **Provider feed can't redirect your keys.** A remote provider feed can still update names, free-tier text and signup links. It can no longer change where a bundled provider's keys are sent (`check`, `openaiBaseUrl`, `anthropic`, `keyPrefixes`, `defaultModel`). New providers from a feed must use https endpoints and can't claim the Anthropic route. Non-https links are dropped. Feed versions are now compared numerically, so `10` counts as newer than `9`.
- **Auto-update fix.** The updater listeners were added again on every check (every 6 hours, plus each manual check), which leaked listeners. They're now registered once, and overlapping checks are skipped.
- **Accessibility.** The sidebar is a labelled navigation landmark, the current section is marked with `aria-current="page"`, and decorative glyphs are hidden from screen readers.
- **Tests.** Added `test/hardening.test.js` with 8 tests covering the items above. `npm test` now runs 35 tests.
- **Not changed: asar stays off.** External programs run files inside the app bundle: agents launch `src/mcp/server.js`, and `osascript` runs `src/core/ocr-vision.jxa.js`. Packing them into an asar archive would break those launches, and the size or speed gain would be small.

### 2026-11-17 (later): eight new features

- **Spend and quota tracking.** Added `src/core/usage.js` and `src/core/pricing.js`, plus `data/pricing.json`. The gateway reads token usage from JSON and SSE responses, estimates cost, and keeps a per-day ledger in `~/.infinitykeys/usage.json`. Daily and monthly caps, for all keys or per key, warn first, then either fall back to free-tier keys or block. Added the **Spend** page and the `usage_summary` tool.
- **Unique keys.** Extra `ik-` keys are stored as SHA-256 hashes in the vault. Each has providers, models, a budget, an expiry, and revoke. The gateway enforces them. Added the **Unique Keys** page and the `create_scoped_key`, `list_scoped_keys` and `revoke_scoped_key` tools.
- **Leak scanner.** Added `src/core/leakscan.js`, which is read-only. It finds key formats and vault-key copies by hash, and can also search git history. Results are masked, and keys can be imported. Added the **Leak Scan** page, the `scan_for_leaks` and `import_leaked_key` tools, and `infinitykeys scan`.
- **Expiry and rotation reminders.** Keys now have `expiresAt`, `rotateEveryDays` and `rotatedAt` fields. Added `src/core/reminders.js`, a Mac notification once per key per day with a link to the key page, a Vault panel, Edit → Rotation, the `key_reminders` and `set_key_rotation` tools, and `infinitykeys reminders`.
- **Smart routing.** Added `src/core/routing.js` with the `ik:free`, `ik:cheap`, `ik:fast` and `ik:best` aliases, each editable. Added `get_model_routes` and `set_model_routes`, and the aliases now appear in `/v1/models`.
- **Response cache.** Added `src/core/cache.js`. The cache is opt-in, has a TTL and a size cap, and is kept per agent. Clients can opt out per request. Added hit-rate stats, plus `cache_stats` and `configure_cache`.
- **Approval gate.** `get_secret` now has off, ask and on modes, with ask as the default. Ask mode reaches the app through a master-key-only gateway endpoint (`/infinitykeys/approval`), which opens a native Allow / Deny dialog that denies after 60 seconds. Vaults that used the old on/off setting keep working.
- **Audit trail.** Added `src/core/audit.js`, an append-only JSONL log with secret redaction and rotation at 5 MB. Added the **Audit** page and `search_audit`.
- **Also:** the monitor can now read usage, reminders and unique keys. Health reports include reminders. Added a dev-only screenshot smoke mode (`INFINITYKEYS_SMOKE_DIR`).
- **Tests:** added `features-core`, `features-gateway` and `features-mcp`, and updated the MCP tests. With the document-import tests, `npm test` now runs 69 tests.

### 2026-11-18 (later): export, Agent Monitor, logo watermark
- Settings → **Export & Import Keys**: encrypted `.ikexport.json` (scrypt + AES-256-GCM) by default, plain JSON or `.env` after an extra confirmation; matching import.
- "Monitor" is now **Agent Monitor**. Leak Scan moved from the side nav into the Vault page as a tab.
- The InfinityKeys logo (an infinity sign made of two keys) is a soft watermark on the Vault screen and recolors with the theme. New app icon.
- Settings sections have bold headings; the LAN/Tailscale panel moved from Universal Key into Settings as **Tailscale Settings**.
- Theme previews are full-window screenshots of each theme (taken with fake demo keys), also in `docs/themes/`.

### 2026-11-18: appearance and monitor agent picker
- Settings → Appearance: System default (light/dark), Dark, Light, Dark & Red, Modern Galaxy (formerly Yellow & White), Pro Terminal and Colorblind themes with live preview cards, plus accent, text size, roundness and effects. Phone dashboard follows the theme.
- The monitor is now a picker: universal key (auto-failover), a saved API key, or a signed-in subscription CLI (Claude Code, Codex, Gemini, Hermes).

### 2026-11-17 (night): chain picker
- The fallback chain (desktop and phone) is built only from saved keys, picked by provider. Smart-routing overrides are picked from providers with saved keys. Stale chain entries are dropped and flagged.
- Out-of-credit/quota detection by response body (OpenAI, Anthropic, OpenRouter, DeepSeek and others) for cross-provider failover, with mocked tests.

### 2026-11-17 (evening): fallback, agents, network, phone UI, cloud credentials
- Paste keys, stronger universal-key fallback (cooldowns from rate-limit headers, pre-first-byte stream failover, no bench on bad requests), load spreading, model picker.
- Connect-an-agent snippets with masked display and main-process copy; host URL autodetect.
- Opt-in LAN/Tailscale network mode with a separate network key, Host/Origin checks, MagicDNS, QR code, and a passcode-protected mobile dashboard at `/ui`.
- Cloud and storage credentials with per-field copy, AWS CLI/rclone/env snippets, importer grouping, masked MCP tools.
- The monitor ran Hermes Agent instead of Claude Code (now superseded by the monitor agent picker).
- Passphrase backup/restore, auto-lock and Touch ID, menu-bar tray, opt-in clipboard watcher, git pre-commit hook, responsive narrow-window layout.
