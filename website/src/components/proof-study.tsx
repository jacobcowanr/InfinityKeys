"use client";

import { useRef, useState, type ReactNode } from "react";

type Step = {
  seconds: number;
  time: string;
  title: string;
  doing: ReactNode;
  why: ReactNode;
  expected: ReactNode;
  result: ReactNode;
  underneath: ReactNode;
};

// Times match the captioned 1:12 cut (UniversalKeyProof in the InfinityKeys-Commercial Remotion project).
const STEPS: Step[] = [
  {
    seconds: 4,
    time: "0:04",
    title: "Five keys. One is dead.",
    doing: "Putting a revoked Groq key first in the fallback chain, ahead of four real free-tier keys.",
    why: "To force a real failure on the very first request.",
    expected: "The gateway hits the dead key, gets rejected, and moves down the chain on its own.",
    result: "Chain ready: 1 dead key first, 4 live keys behind it.",
    underneath: (
      <>
        The test ran on a throwaway InfinityKeys vault on its own port, so no everyday vault was
        touched. The Groq key’s secret is made up, so Groq rejects it. The other four are real
        free-tier keys for Coarena, DeepSeek, Groq and OpenRouter. The dead key starts out as
        Unchecked, so the gateway has no reason to skip it.
      </>
    ),
  },
  {
    seconds: 14,
    time: "0:14",
    title: "OpenCode only gets ik-.",
    doing: (
      <>
        Pointing OpenCode at the local gateway with only the <span className="mono">ik-</span> key
        and model <span className="mono">auto</span>.
      </>
    ),
    why: "The agent should never hold a provider key, so it can’t leak one or care which one works.",
    expected: "OpenCode sees a single provider, InfinityKeys, and nothing else.",
    result: "No provider key anywhere in its config.",
    underneath: (
      <>
        OpenCode’s config names one OpenAI-compatible provider. Its base URL is the gateway on the
        Mac and its API key is an environment variable holding the <span className="mono">ik-</span>{" "}
        key. The model <span className="mono">auto</span> tells the gateway to use each chain entry’s
        default model. Nothing in OpenCode knows Groq, Coarena or any other provider exists.
      </>
    ),
  },
  {
    seconds: 23,
    time: "0:23",
    title: "The first question just works.",
    doing: "Asking OpenCode a question. The first key the gateway reaches is the dead one.",
    why: "This is where a normal setup stops with a 401 error.",
    expected: "An answer anyway, with no error reaching the agent.",
    result: "Answered in 1.4 seconds. OpenCode never saw the 401.",
    underneath: (
      <>
        The gateway sends the request to the first key in the chain, the revoked Groq key, and Groq
        answers 401. The gateway doesn’t pass that back. It records the attempt, marks the key
        Invalid and sends the same request to the next key, Coarena, which answers. OpenCode gets one
        normal response. The reply says OpenAI because it names the model Coarena served by default,
        not InfinityKeys.
      </>
    ),
  },
  {
    seconds: 32,
    time: "0:32",
    title: "Dead key. Same request.",
    doing: "Opening the gateway’s Diagnostics for that request.",
    why: "To prove the dead key was really tried, not quietly skipped.",
    expected: "One 401 from Groq, then the same request served by the next key.",
    result: (
      <>
        <span className="mono">failover_served → Coarena</span> after Groq’s 401. Logged without the
        secret.
      </>
    ),
    underneath: (
      <>
        Diagnostics is the gateway’s event log. Each entry keeps the key name, provider and status
        code of every attempt, never the secret. The response OpenCode received also carries{" "}
        <span className="mono">x-infinitykeys-provider</span> and{" "}
        <span className="mono">x-infinitykeys-attempts</span> headers, so a script can see which
        provider answered and how many keys it took.
      </>
    ),
  },
  {
    seconds: 41,
    time: "0:41",
    title: "Flagged for you.",
    doing: "Checking the vault after the failover.",
    why: "A dead key should get flagged, not fail again on every request.",
    expected: "The Groq key marked Invalid, with a way to replace it.",
    result: "Invalid: “Rejected during a gateway request”, plus a link to get a new key.",
    underneath: (
      <>
        A 401 or 403 means the provider rejected the key itself, so the gateway sets the key’s status
        to Invalid with that note. Nothing is deleted. The row offers Swap and a link to the
        provider’s key page, and you decide what happens to it.
      </>
    ),
  },
  {
    seconds: 49,
    time: "0:49",
    title: "No detour this time.",
    doing: "Asking OpenCode a second question.",
    why: "To check the gateway remembers the dead key instead of retrying it.",
    expected: "No stop at Groq. Straight to a working provider.",
    result: "A haiku on the first try, 3.3 seconds.",
    underneath: (
      <>
        Before each request the gateway orders the chain: keys with room first, then keys close to a
        rate limit, then keys cooling down, then keys marked Invalid as a last resort. The dead Groq
        key is now last, so the request goes to Coarena first. If every working key failed, the
        Invalid one would still get a try, and if it worked it would be marked Valid again.
      </>
    ),
  },
  {
    seconds: 58,
    time: "0:58",
    title: "One attempt.",
    doing: "Reading the gateway log for the second request.",
    why: "The log is the evidence: it shows every key that was tried.",
    expected: (
      <>
        <span className="mono">served</span>, not <span className="mono">failover_served</span>,
        and zero failed attempts.
      </>
    ),
    result: (
      <>
        <span className="mono">served Coarena</span> on the first attempt. The chain learned from
        the failure.
      </>
    ),
    underneath: (
      <>
        The second request is logged as <span className="mono">served</span> with an empty attempt
        list: one call, one provider. Nothing was restarted and no setting changed. The order came
        from what the first request learned.
      </>
    ),
  },
];

export function ProofStudy() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState<number>(-1);
  const [progress, setProgress] = useState(0);

  function jumpTo(index: number) {
    const video = videoRef.current;
    if (!video) return;
    setActive(index);
    setProgress(0);
    video.currentTime = STEPS[index].seconds;
    const attempt = video.play();
    if (attempt && typeof attempt.catch === "function") attempt.catch(() => {});
    if (window.matchMedia("(max-width: 960px)").matches) {
      video.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handleTimeUpdate() {
    const video = videoRef.current;
    if (!video) return;
    const t = video.currentTime;
    let current = -1;
    STEPS.forEach((step, i) => {
      if (t >= step.seconds) current = i;
    });
    if (current !== active) setActive(current);
    if (current >= 0) {
      const start = STEPS[current].seconds;
      const end = current + 1 < STEPS.length ? STEPS[current + 1].seconds : video.duration || start + 9;
      setProgress(Math.min(1, Math.max(0, (t - start) / (end - start))));
    }
  }

  const step = active >= 0 ? STEPS[active] : null;

  return (
    <div className="uk-study">
      <div className="uk-player">
        <div className="window demo-frame">
          <div className="window-chrome" aria-hidden="true">
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
            <span>Recorded live</span>
          </div>
          <div className="demo-video-wrap">
            <video
              ref={videoRef}
              className="demo-video"
              controls
              playsInline
              preload="metadata"
              poster="/media/proof-poster.webp"
              width={1920}
              height={1080}
              onTimeUpdate={handleTimeUpdate}
              aria-label="Captioned 72-second recording of the universal key test. A card next to the video explains each step as it plays."
            >
              <source src="/media/universal-key-proof.mp4" type="video/mp4" />
              <track kind="captions" src="/media/captions/proof.vtt" srcLang="en" label="English" />
            </video>
          </div>
        </div>
      </div>

      <div className="uk-stage">
        <nav className="uk-dots" aria-label="Steps in the recording">
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.time}>
                <button
                  type="button"
                  className={i === active ? "uk-dot is-active" : i < active ? "uk-dot is-done" : "uk-dot"}
                  onClick={() => jumpTo(i)}
                  aria-label={`Step ${i + 1}, ${s.title} Play from ${s.time}`}
                  aria-current={i === active ? "step" : undefined}
                >
                  {i + 1}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="uk-card-slot" aria-live="polite">
          {step ? (
            <article key={step.time} className="uk-card">
              <div className="uk-card-bar" aria-hidden="true">
                <span style={{ transform: `scaleX(${progress})` }} />
              </div>
              <p className="uk-card-meta">
                Step {active + 1} of {STEPS.length} · {step.time}
              </p>
              <h3>{step.title}</h3>
              <dl className="uk-check">
                <dt className="is-doing">Doing</dt>
                <dd>{step.doing}</dd>
                <dt className="is-why">Why</dt>
                <dd>{step.why}</dd>
                <dt className="is-expected">Expected</dt>
                <dd>{step.expected}</dd>
                <dt className="is-result">Result</dt>
                <dd className="is-result">{step.result}</dd>
              </dl>
              <p className="uk-under">
                <strong>Underneath.</strong> {step.underneath}
              </p>
            </article>
          ) : (
            <article className="uk-card is-intro">
              <p className="uk-card-meta">{STEPS.length} steps</p>
              <h3>Press play. Each step pops up here as the video reaches it.</h3>
              <p className="uk-intro-text">
                Every card says what was done, why, what should happen and what did, then what the
                gateway was doing underneath. Pick a number to jump to a step.
              </p>
              <button type="button" className="button uk-start" onClick={() => jumpTo(0)}>
                Start at step 1
              </button>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
