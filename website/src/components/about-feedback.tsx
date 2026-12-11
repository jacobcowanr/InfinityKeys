"use client";

import { useState } from "react";
import { submitProductFeedback } from "@/app/actions/feedback";
import { GuardFields } from "@/components/form-guard-fields";

const RATING_LABELS: Record<number, string> = {
  1: "1 / 5 — Rough",
  2: "2 / 5 — Needs work",
  3: "3 / 5 — Good",
  4: "4 / 5 — Solid",
  5: "5 / 5 — Love it",
};

const PRIMARY_USES = [
  "Local AI agents",
  "Peer & team key sharing",
  "Tailscale / VM gateway",
  "Web vault",
  "Just exploring",
] as const;

const PLATFORMS = ["macOS", "Windows", "Linux", "Web only"] as const;
const RECOMMEND_CHOICES = ["Yes", "Maybe", "Not yet"] as const;

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={filled ? "star-filled" : "star-empty"}>
      <path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z" />
    </svg>
  );
}

export function AboutFeedback() {
  const [rating, setRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [primaryUse, setPrimaryUse] = useState<string>(PRIMARY_USES[0]);
  const [platform, setPlatform] = useState<string>("");
  const [wouldRecommend, setWouldRecommend] = useState<string>("Yes");
  const [comment, setComment] = useState<string>("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const activeRating = hoverRating || rating;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rating < 1 || rating > 5) {
      setStatus({ ok: false, message: "Pick a star rating from 1 to 5." });
      return;
    }

    setPending(true);
    setStatus(null);

    const formData = new FormData();
    formData.set("rating", String(rating));
    formData.set("primaryUse", primaryUse);
    formData.set("platform", platform);
    formData.set("wouldRecommend", wouldRecommend);
    formData.set("comment", comment);

    const result = await submitProductFeedback(formData);
    setPending(false);
    setStatus(result);

    if (result.ok) {
      setRating(0);
      setHoverRating(0);
      setPrimaryUse(PRIMARY_USES[0]);
      setPlatform("");
      setWouldRecommend("Yes");
      setComment("");
    }
  }

  return (
    <section id="feedback" className="about-feedback" aria-labelledby="feedback-h">
      <div className="about-feedback-copy">
        <span className="about-qa-tag">Feedback</span>
        <h2 id="feedback-h">Rate InfinityKeys &amp; tell us what to build next.</h2>
        <p>
          Take 20 seconds to rate the product, answer three quick questions, and leave any comments
          about your setup. No account or email required.
        </p>
      </div>

      <form className="about-feedback-card" onSubmit={onSubmit} noValidate>
        <GuardFields />
        <div className="feedback-field">
          <span className="feedback-label" id="rating-label">
            Overall rating <span className="feedback-req">*</span>
          </span>
          <div className="star-row" role="radiogroup" aria-labelledby="rating-label">
            {[1, 2, 3, 4, 5].map((value) => {
              const selected = rating === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${value} ${value === 1 ? "star" : "stars"}`}
                  className={`star-btn${value <= activeRating ? " is-active" : ""}`}
                  onClick={() => setRating(value)}
                  onMouseEnter={() => setHoverRating(value)}
                  onMouseLeave={() => setHoverRating(0)}
                >
                  <StarIcon filled={value <= activeRating} />
                </button>
              );
            })}
            <span className="star-caption">
              {activeRating ? RATING_LABELS[activeRating] : "Select 1–5 stars"}
            </span>
          </div>
        </div>

        <div className="feedback-field">
          <label className="feedback-label" htmlFor="feedback-use">
            What do you mainly use InfinityKeys for?
          </label>
          <select
            id="feedback-use"
            name="primaryUse"
            value={primaryUse}
            onChange={(e) => setPrimaryUse(e.target.value)}
          >
            {PRIMARY_USES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>

        <div className="feedback-split">
          <div className="feedback-field">
            <span className="feedback-label" id="platform-label">
              Platform (optional)
            </span>
            <div className="chip-group" role="radiogroup" aria-labelledby="platform-label">
              {PLATFORMS.map((item) => {
                const active = platform === item;
                return (
                  <button
                    key={item}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`choice-chip${active ? " is-selected" : ""}`}
                    onClick={() => setPlatform(active ? "" : item)}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="feedback-field">
            <span className="feedback-label" id="recommend-label">
              Would you recommend it?
            </span>
            <div className="chip-group" role="radiogroup" aria-labelledby="recommend-label">
              {RECOMMEND_CHOICES.map((choice) => {
                const active = wouldRecommend === choice;
                return (
                  <button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`choice-chip${active ? " is-selected" : ""}`}
                    onClick={() => setWouldRecommend(choice)}
                  >
                    {choice}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="feedback-field">
          <label className="feedback-label" htmlFor="feedback-comment">
            Comments (optional)
          </label>
          <textarea
            id="feedback-comment"
            name="comment"
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="What's working well, what felt rough, or what should we add next?"
          />
        </div>

        <div className="feedback-actions">
          <button className="button" type="submit" disabled={pending}>
            {pending ? "Sending…" : "Submit feedback"}
          </button>
          {status ? (
            <p className={`form-status${status.ok ? " is-ok" : " is-err"}`} role="status">
              {status.message}
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
