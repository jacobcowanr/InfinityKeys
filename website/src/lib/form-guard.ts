export const FORM_MIN_SECONDS = 3;

export type FormGuardResult =
  | { ok: true }
  | { ok: false; message: string };

// Honeypot + timing check shared by the public forms. A hidden field bots
// auto-fill, plus a client-set timestamp that fails instant submissions.
// Both get the same generic answer as a failed insert, so the guard is not
// distinguishable from a server error.
export function formGuard(formData: FormData): FormGuardResult {
  const honeypot = String(formData.get("website") ?? "").trim();
  if (honeypot !== "") {
    return { ok: false, message: "Could not submit right now. Try again in a moment." };
  }

  const started = Number(formData.get("ts"));
  if (!Number.isFinite(started) || started <= 0 || Date.now() - started < FORM_MIN_SECONDS * 1000) {
    return { ok: false, message: "Could not submit right now. Try again in a moment." };
  }

  return { ok: true };
}
