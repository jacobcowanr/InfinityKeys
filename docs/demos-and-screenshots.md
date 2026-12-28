# Demos and screenshots

[← InfinityKeys](../README.md) · [All guides](index.md)

## Screenshots

Taken from the 3.14.0 app with a throwaway demo vault and fake keys:

| | |
|---|---|
| <img src="screenshots/home.png" alt="Home"><br>**Home**: gateway, fallback order, key health and today's estimated cost | <img src="screenshots/agent-workspace.png" alt="Agent Workspace"><br>**Agent Workspace**: a built-in agent that asks before it reads or changes a file |
| <img src="screenshots/vault.png" alt="Vault"><br>**Vault**: key health at a glance, keys to swap, import, paste, lock | <img src="screenshots/universal-key.png" alt="Universal Key"><br>**Universal Key**: fallback order and suggested routing |
| <img src="screenshots/team-members.png" alt="Team Members"><br>**Team Members**: a key, limits and usage for each agent, workflow and person | <img src="screenshots/connect-agent.png" alt="Connect an agent"><br>**Connect an agent**: under Agent Workspace → Advanced |
| <img src="screenshots/free-providers.png" alt="Free Providers"><br>**Free Providers**: free-tier signup links and one-click insert | <img src="screenshots/agent-review.png" alt="Agent Monitor"><br>**Agent Monitor**: a snapshot with no secrets, reviewed by the agent you choose |
| <img src="screenshots/appearance.png" alt="Appearance settings"><br>**Appearance**: light, dark, your own colors and a colorblind palette |  |

### Now on Windows and Linux (0:45)

https://github.com/user-attachments/assets/51a73109-e0da-4495-97c2-5a6f71c16b9e

<p align="center"><sub>A 0:45 look at an earlier Windows 11 Arm64 build: installer, vault, gateway answering from PowerShell, and Tailscale settings. Linux ships as <code>.AppImage</code> and <code>.deb</code> for x64 and Arm64. <a href="https://infinitykeys.app/download">Get the current installers</a></sub></p>

### Full tour of 3.14.0 (2:56)

[Watch the InfinityKeys 3.14.0 tour on YouTube](https://youtu.be/XWmflGV7_p8), or [download the MP4](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-tour.mp4). It was recorded with a demo vault, fake keys and a small model running on the same Mac.

Earlier: [the 3.13.5 tour (3:05)](https://youtu.be/qgYy3T_0Lcw) and [the 3.13.3 walkthrough (3:09)](https://youtu.be/OEvqp2kealY).

The [72-second OpenCode recording](https://infinitykeys.app/how-it-works#walkthrough) shows the important part: a revoked Groq key fails, the next provider answers, and OpenCode gets an answer without restarting the request or seeing a provider secret. This is one verified example, not a guarantee that every request has a working fallback.

### Proof: one key, a real agent, a dead key (1:12)

https://github.com/user-attachments/assets/8c8f3964-a2ce-4b0d-bd94-8e690dba1e51

<p align="center"><sub>OpenCode receives only an <code>ik-…</code> key while a revoked Groq key sits first in the fallback chain. The 401 never reaches OpenCode: the gateway serves the request from the next live provider, marks the dead key invalid, and skips it on subsequent requests. <a href="https://infinitykeys.app/how-it-works#walkthrough">Step-by-step breakdown on infinitykeys.app</a></sub></p>

### InfinityKeys on a Linux server (1:00)

[![Watch the Linux server demo: InfinityKeys running on Linux](assets/linux-server-demo.jpg)](https://infinitykeys.app/media/infinitykeys-linux-server.mp4)

<p align="center"><sub>InfinityKeys on Linux. The first provider is deliberately offline, so the gateway sends the same request to OpenRouter. Then, in a separate session on that server, DeepSeek Harness builds a neon brick breaker and fixes a bug after one follow-up. The wait is sped up. Narrated. <a href="https://github.com/jacobcowanr/InfinityKeys/raw/main/docs/assets/infinitykeys-linux-server.mp4">Download the MP4</a></sub></p>

### DeepSeek Harness in the terminal (1:07)

[![Watch the DeepSeek Harness demo: a neon brick breaker game built by the agent](assets/deepseek-harness-demo.jpg)](https://infinitykeys.app/media/infinitykeys-deepseek-harness.mp4)

<p align="center"><sub>One command, <code>infinitykeys run dsh</code>, starts DeepSeek Harness through the gateway. Cerebras is out of credits, so OpenRouter answers the same request, and the agent builds a neon brick breaker. The first draft had a bug and took one follow-up; 37 failed requests were rescued along the way. The wait is sped up, and the log panel and counter are drawn from the gateway log. Narrated. <a href="https://github.com/jacobcowanr/InfinityKeys/raw/main/docs/assets/infinitykeys-deepseek-harness.mp4">Download the MP4</a></sub></p>

### Hermes Agent on the universal key (1:51)

[Watch the Hermes Agent demo](https://infinitykeys.app/media/infinitykeys-hermes-universal-key.mp4).

<p align="center"><sub>Real footage of the InfinityKeys app beside Hermes Agent, recorded in a Docker container with a fake demo vault. The universal key is copied in the app and pasted into Hermes, then the app's live activity shows each request Hermes makes: the Groq key is rejected (401) and the same request fails over to a local model on Ollama. Every <code>ik-</code> key is blanked.</sub></p>

```bash
hermes config set model.provider custom
hermes config set model.base_url http://127.0.0.1:8790/v1
hermes config set model.default auto
hermes config set model.api_key "<universal key>"   # copy it under Universal Key in the app
```
