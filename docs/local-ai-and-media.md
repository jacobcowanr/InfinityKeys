# Local AI and media

[← InfinityKeys](../README.md) · [All guides](index.md)

### Local Models (Ollama)

Open **Universal Key → Local Models** in the desktop app. It asks a trusted Ollama installation on `127.0.0.1:11434` which local models are already installed and which advertise vision or function tools. It does not download or start models automatically. For a vision model, **Caption image** lets you choose one local PNG or JPEG (up to 8 MiB and 12 megapixels) and returns a description without uploading it to a hosted provider. The equivalent local CLI is `infinitykeys image-caption photo.png --model qwen3.5:4b-q4_K_M`. Captions can be wrong; do not treat them as objective facts.

For a model with tools, the screen copies a command that pins DSH to that model: `infinitykeys run dsh --local-model qwen3.5:4b-q4_K_M -- --profile headless "Reply hello"`. The optional local mode uses only the selected installed model, never the vault fallback chain, and accepts text and function tools (not attachments). DSH tools and plugins still follow your own DSH permissions and configuration; local inference is not a network sandbox for the rest of DSH. For offline operation, [disable Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-cloud-features). Use the normal `run dsh` command for the usual fallback chain.

### Local text pipelines (opt-in)

A pipeline runs two explicit steps in order, such as extract facts and then rewrite them. It never replaces normal fallback or runs on its own. It only talks to Ollama on `127.0.0.1:11434`; run a trusted [local-only Ollama daemon](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) and install the two tagged GGUF models beforehand. The same installed model can be used for both stages. InfinityKeys rejects known cloud models, never forwards your API keys, and doesn't offer paid fallback. Calls must use the universal key locally or an agent Unique Key explicitly enabled for local workflows, restricted to Ollama and exact tagged models. Existing scoped keys, network keys, browser sessions, and remote clients are not enabled.

Use `infinitykeys pipeline preview plan.json` with only a `stages` array of two objects, each with an exact `model` and `maxTokens` (1–512). Preview reports the two planned calls but sends no inference and doesn't check availability. For a run, add an `instruction` to each stage and add top-level `input` (text, up to 16 KiB) and `confirmLocal: true`. Then use `infinitykeys pipeline run request.json`. The equivalent local API routes are `POST /infinitykeys/pipelines/preview` and `POST /infinitykeys/pipelines/run`. A run verifies both installed models before calling either. Only stage one's result goes to stage two; if a stage fails, hits its output limit, or trips a guardrail, the pipeline stops without retrying. No tools, attachments, streaming, or response caching. Treat request JSON files as sensitive if they contain private input.

**Local fusion** uses the same input format and boundaries, but takes exactly three stages. The first two stages each draft from the original input without seeing each other’s answer. The third stage receives the input and both drafts and returns the synthesis. The calls run in order to limit resource use; a failed, truncated, or blocked draft stops synthesis. Use `infinitykeys fusion preview plan.json` or `infinitykeys fusion run request.json` (HTTP: `POST /infinitykeys/fusion/preview` and `POST /infinitykeys/fusion/run`). It does not broadcast to remote providers.

<a id="local-text-to-speech-macos"></a>

### Local text-to-speech (macOS and Windows)

Run `infinitykeys speech input.txt new-output.wav` with the gateway running. It creates a WAV file using the installed system voice on Windows or Samantha on macOS, and never sends text to a model provider. It refuses to overwrite an existing file or save audio inside a Git work tree. The equivalent API is `POST /infinitykeys/media/speech`, with JSON `{"input":"plain text"}` and the universal key on the local machine. Requests are limited to 1,600 UTF-8 bytes, one render at a time, with no speech markup. The gateway blocks recognized secrets, doesn't log the text or store the audio, and removes its temporary files. This endpoint is not available to network keys, scoped keys, browser pages, or Linux. It does not support voice cloning, transcription, or hosted voices.

### Offline audio transcription (macOS)

Run `infinitykeys transcribe input.wav` (or `input.mp3` / `input.aiff`) with the gateway running. It accepts mono 16-bit PCM WAV, MP3, or 16-bit PCM AIFF up to two minutes and prints an English transcript as JSON. It normalizes the audio to 16 kHz locally. The equivalent API is `POST /infinitykeys/media/transcribe` with raw audio bytes, matching `Content-Type: audio/wav`, `audio/mpeg`, or `audio/aiff`, and the universal key on this computer. No microphone access, cloud fallback, browser sessions, or network/scoped keys. Temporary audio and transcript files are removed, and the gateway does not log their contents.

Install [whisper.cpp](https://formulae.brew.sh/formula/whisper.cpp) via Homebrew and place the [GGML base.en model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.en.bin) at `~/.local/share/infinitykeys-whisper/ggml-base.en.bin`. InfinityKeys verifies SHA-256 `a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002` before loading it. The model can mishear names or invent words in noisy or silent audio; review transcripts before relying on them.

### Offline image text recognition (macOS)

With the desktop gateway running, use `infinitykeys image-text screenshot.png` to extract visible text as JSON. It accepts one still PNG or JPEG, up to 8 MiB, 4,096 pixels per side, and 12 megapixels. The local API is `POST /infinitykeys/media/image-text` with raw image bytes, matching `Content-Type: image/png` or `image/jpeg`, and the universal key from the same computer. The bundled macOS helper uses Apple Vision, with no model download, cloud provider, browser or scoped-key access. The gateway does not save images or recognized text. This is OCR, not general image descriptions or video analysis. Review the output before relying on it, particularly with small text or unusual fonts.

### Offline image labeling (macOS)

With the desktop gateway running, use `infinitykeys image-labels photo.jpg` for up to eight labels and their confidence scores. This is Apple Vision image classification, not a captioning model. Labels can be broad, wrong, or absent; a score is not a guarantee. It accepts the same still PNG/JPEG limits as image text recognition. The local API is `POST /infinitykeys/media/image-labels` with raw image bytes, matching `Content-Type: image/png` or `image/jpeg`, and the universal key from this Mac. It does not send images to a provider or save images or labels.

### Offline video text recognition (macOS)

Use `infinitykeys video-text clip.mp4` (or `clip.mov` / `clip.avi`) to extract visible text from up to six sampled frames. It outputs JSON with millisecond timestamps; add `--plain` for a readable list. It does not interpret scenes, transcribe audio, or guarantee that brief on-screen text will be sampled.

On macOS, the CLI converts short local MP4/MOV files using an existing [Homebrew FFmpeg](https://formulae.brew.sh/formula/ffmpeg) installation and the system sandbox. Files must be 0.5–30 seconds, at most 4K and 48 MiB, with a supported video track (H.264, HEVC, MJPEG, MPEG-4, or AV1). Conversion uses a private temporary directory, blocks network access and external media references, discards audio, and removes the intermediate files afterward. Nothing is installed automatically. The local HTTP endpoint still accepts **only** single-stream, video-only MJPEG AVI using baseline JPEG frames, up to 30 seconds, 60 fps, 1920×1080 (or portrait), and 16 MiB. Send raw AVI bytes to `POST /infinitykeys/media/video-text` with `Content-Type: video/x-msvideo` and the universal key on the same Mac. The gateway sends only JPEG frames to the local Apple Vision helper and does not store or log the video or its text.
