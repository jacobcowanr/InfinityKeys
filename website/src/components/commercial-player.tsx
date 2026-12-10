"use client";

import { useId, useRef, useState } from "react";

const VIDEOS = [
  {
    id: "overview",
    label: "Overview",
    src: "/media/infinitykeys-overview.mp4",
    poster: "/media/overview-poster.webp",
    length: "1:53",
    summary:
      "The encrypted vault, failover caught on a real OpenCode recording, agents and MCP, Tailscale, security, the web vault, and the Windows and Linux downloads.",
    ariaLabel:
      "InfinityKeys overview covering the encrypted vault, automatic failover with a real OpenCode recording, agents and MCP, Tailscale, security, the web vault, and the new Windows and Linux downloads",
  },
  {
    id: "dsh",
    label: "DeepSeek Harness",
    src: "/media/infinitykeys-deepseek-harness.mp4",
    poster: "/media/dsh-poster.jpg",
    length: "1:07",
    summary:
      "One terminal command starts DeepSeek Harness through InfinityKeys. Cerebras is out of credits, OpenRouter answers the same request, and the agent builds a neon brick breaker. The wait is sped up.",
    sound: "Narrated, with captions.",
    ariaLabel:
      "Narrated demo of InfinityKeys and DeepSeek Harness in a terminal: Cerebras is out of credits, OpenRouter answers the same request, and the agent builds a neon brick breaker game",
  },
  {
    id: "linux-server",
    label: "Linux server",
    src: "/media/infinitykeys-linux-server.mp4",
    poster: "/media/linux-server-poster.jpg",
    length: "1:00",
    summary:
      "InfinityKeys running on a Linux server. The first provider is offline, so OpenRouter answers the same request. Then DeepSeek Harness builds a neon brick breaker on that server and fixes a bug. The wait is sped up.",
    sound: "Narrated, with captions.",
    ariaLabel:
      "Narrated demo of InfinityKeys on a Linux server: an offline provider fails over to OpenRouter, then DeepSeek Harness builds and fixes a neon brick breaker game on the same server",
  },
  {
    id: "win-linux",
    label: "Windows & Linux",
    src: "/media/infinitykeys-windows-linux.mp4",
    poster: "/media/commercial-poster.webp",
    length: "0:45",
    summary: "The desktop app on Windows and Linux, alongside macOS.",
    ariaLabel:
      "InfinityKeys announcement video covering desktop support for Windows and Linux alongside macOS",
  },
  {
    id: "hermes",
    label: "Hermes Agent",
    src: "/media/infinitykeys-hermes-universal-key.mp4",
    poster: "/media/hermes-poster.jpg",
    length: "1:51",
    summary:
      "Real footage: the universal key is copied in the app and pasted into Hermes Agent. Hermes answers through the gateway while the app’s live activity shows a dead Groq key failing over to a local model.",
    ariaLabel:
      "Real footage of the InfinityKeys app and Hermes Agent side by side: the universal key is copied in the app, pasted into Hermes, and Hermes answers through the gateway while the app's live activity shows a dead Groq key failing over to a local model",
  },
  {
    id: "walkthrough",
    label: "Full walkthrough",
    src: "/media/infinitykeys-commercial-mobile.mp4",
    poster: "/media/commercial-poster.webp",
    length: "1:54",
    summary:
      "The desktop vault, automatic failover, MCP and per-agent keys, Tailscale, .env paste, Leak Scan, the phone dashboard, all 13 themes, and the web vault.",
    ariaLabel:
      "InfinityKeys product walkthrough covering the desktop vault, automatic failover, MCP and per-agent keys, Tailscale routing, .env paste, Leak Scan, phone dashboard, all 13 themes, and the web vault",
  },
] as const;

export function CommercialPlayer() {
  const [active, setActive] = useState<(typeof VIDEOS)[number]["id"]>("overview");
  const current = VIDEOS.find((v) => v.id === active) ?? VIDEOS[0];
  const baseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % VIDEOS.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + VIDEOS.length) % VIDEOS.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = VIDEOS.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const nextVideo = VIDEOS[nextIndex];
    setActive(nextVideo.id);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="demo-player">
      <div className="demo-stage">
        <div className="window demo-frame">
          <div className="window-chrome">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>InfinityKeys · {current.label}</span>
            <div className="demo-tabs" role="tablist" aria-label="Choose demo video">
              {VIDEOS.map((v, i) => {
                const selected = v.id === current.id;
                return (
                  <button
                    key={v.id}
                    ref={(el) => {
                      tabRefs.current[i] = el;
                    }}
                    id={`${baseId}-tab-${v.id}`}
                    type="button"
                    role="tab"
                    className="demo-tab"
                    aria-selected={selected}
                    aria-controls={`${baseId}-panel`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setActive(v.id)}
                    onKeyDown={(e) => onTabKeyDown(e, i)}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div
            id={`${baseId}-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${current.id}`}
            className="demo-video-wrap"
          >
            <video
              key={current.src}
              className="demo-video"
              controls
              playsInline
              preload="metadata"
              poster={current.poster}
              width={1920}
              height={1080}
              aria-label={current.ariaLabel}
            >
              <source src={current.src} type="video/mp4" />
              <track kind="captions" src={`/media/captions/${current.id}.vtt`} srcLang="en" label="English" />
            </video>
          </div>
        </div>
      </div>
      <p className="demo-summary" aria-live="polite">
        <b>
          {current.label}, {current.length}.
        </b>{" "}
        {current.summary} {"sound" in current ? current.sound : "Music only, no narration."}
      </p>
    </div>
  );
}
