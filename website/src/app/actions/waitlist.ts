"use server";

import { createClient } from "@/lib/supabase/server";
import { formGuard } from "@/lib/form-guard";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function joinWaitlist(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const guard = formGuard(formData);
  if (!guard.ok) {
    return { ok: false, message: guard.message };
  }

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) {
    return { ok: false, message: "Enter a valid email address." };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.from("waitlist").insert({ email });
    if (error) {
      if (error.code === "23505") {
        // Same answer as a new signup, so the form can't be used to check who is on the list.
        return { ok: true, message: "You’re on the list. We’ll write when a signed build is ready." };
      }
      return { ok: false, message: "Could not join the waitlist. Try again in a moment." };
    }
  } catch {
    return { ok: false, message: "Could not join the waitlist. Try again in a moment." };
  }

  return {
    ok: true,
    message: "You’re on the list. We’ll write when a signed build is ready.",
  };
}
