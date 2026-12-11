"use server";

import { createClient } from "@/lib/supabase/server";
import { formGuard } from "@/lib/form-guard";

const PRIMARY_USES = new Set([
  "Local AI agents",
  "Peer & team key sharing",
  "Tailscale / VM gateway",
  "Web vault",
  "Just exploring",
]);

const PLATFORMS = new Set(["macOS", "Windows", "Linux", "Web only"]);
const RECOMMEND_CHOICES = new Set(["Yes", "Maybe", "Not yet"]);
const MAX_COMMENT_LENGTH = 2000;

export type FeedbackResult = {
  ok: boolean;
  message: string;
};

export async function submitProductFeedback(formData: FormData): Promise<FeedbackResult> {
  const guard = formGuard(formData);
  if (!guard.ok) {
    return { ok: false, message: guard.message };
  }

  const rawRating = Number(formData.get("rating"));
  if (!Number.isInteger(rawRating) || rawRating < 1 || rawRating > 5) {
    return { ok: false, message: "Pick a star rating from 1 to 5." };
  }

  const primaryUse = String(formData.get("primaryUse") ?? "").trim();
  if (!PRIMARY_USES.has(primaryUse)) {
    return { ok: false, message: "Choose what you mainly use InfinityKeys for." };
  }

  const rawPlatform = String(formData.get("platform") ?? "").trim();
  const platform = rawPlatform ? rawPlatform : null;
  if (platform && !PLATFORMS.has(platform)) {
    return { ok: false, message: "Choose a valid platform option." };
  }

  const wouldRecommend = String(formData.get("wouldRecommend") ?? "").trim();
  if (!RECOMMEND_CHOICES.has(wouldRecommend)) {
    return { ok: false, message: "Let us know if you would recommend InfinityKeys." };
  }

  const rawComment = String(formData.get("comment") ?? "").trim();
  if (rawComment.length > MAX_COMMENT_LENGTH) {
    return {
      ok: false,
      message: `Keep comments under ${MAX_COMMENT_LENGTH} characters.`,
    };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.from("product_feedback").insert({
      rating: rawRating,
      primary_use: primaryUse,
      platform,
      would_recommend: wouldRecommend,
      comment: rawComment || null,
    });

    if (error) {
      return {
        ok: false,
        message: "Could not save your feedback right now. You can email contact@infinitykeys.app.",
      };
    }
  } catch {
    return {
      ok: false,
      message: "Could not save your feedback right now. You can email contact@infinitykeys.app.",
    };
  }

  return {
    ok: true,
    message: "Thanks for the feedback—your rating and notes were saved.",
  };
}
