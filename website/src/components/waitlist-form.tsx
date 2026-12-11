"use client";

import { useState } from "react";
import { joinWaitlist } from "@/app/actions/waitlist";
import { GuardFields } from "@/components/form-guard-fields";

export function WaitlistForm() {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setMessage(null);
    const result = await joinWaitlist(new FormData(form));
    setPending(false);
    setMessage(result.message);
    if (result.ok) form.reset();
  }

  return (
    <section className="waitlist">
      <h2>Ask for a note when a signed build ships</h2>
      <p className="fine">
        One email, stored in the waitlist. No account, and it is not used for anything else.
      </p>
      <form onSubmit={onSubmit}>
        <GuardFields />
        <label htmlFor="waitlist-email">Email</label>
        <input
          id="waitlist-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          placeholder="you@example.com"
        />
        <button className="button" type="submit" disabled={pending} style={{ width: "fit-content" }}>
          {pending ? "Joining…" : "Join the waitlist"}
        </button>
      </form>
      <p className="form-status" role="status">
        {message}
      </p>
    </section>
  );
}
