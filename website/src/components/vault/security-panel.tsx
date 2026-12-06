"use client";

import { useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { createClient } from "@/lib/supabase/client";

export type SecurityStep = "email" | "register" | "authenticate" | "totp";

async function ceremony(body: object) {
  const result = await fetch("/api/vault/passkey", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await result.json();
  if (!result.ok) throw new Error(data.error);
  return data;
}

export function SecurityPanel({ step, email, reload }: { step: SecurityStep; email: string; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const label = { email: "Verify your email", register: "Set up your passkey",
    authenticate: "Verify your passkey", totp: "Enter your authenticator code" }[step];
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const auth = createClient().auth;
    try {
      if (step === "email" && !sent) {
        const { error } = await auth.signInWithOtp({ email, options: {
          shouldCreateUser: false, emailRedirectTo: window.location.origin + "/auth/callback" } });
        if (error) throw error;
        setSent(true);
        setMessage("Check your inbox. Open the link in this browser or enter the code below.");
        return;
      }
      if (step === "email") {
        const { error } = await auth.verifyOtp({ email, token: code, type: "email" });
        if (error) throw error;
      } else if (step === "totp") {
        const { data, error } = await auth.mfa.listFactors();
        if (error || !data.totp.length) throw new Error("Authenticator unavailable");
        const result = await auth.mfa.challengeAndVerify({ factorId: data.totp[0].id, code });
        if (result.error) throw result.error;
      } else {
        const { state, options } = await ceremony({ action: "start" });
        const response = state === "register" ? await startRegistration({ optionsJSON: options })
          : await startAuthentication({ optionsJSON: options });
        await ceremony({ action: "finish", response });
      }
      reload();
    } catch {
      setMessage("Verification did not finish. Check your sign-in method and try again.");
    } finally { setBusy(false); }
  }
  return <form className="gate stack-form" onSubmit={submit}>
    <h1>{label}</h1><p>{email}</p>
    {(step === "totp" || sent) && <label>Six-digit code
      <input autoComplete="one-time-code" inputMode="numeric" required pattern="[0-9]{6}" value={code}
        onChange={event => setCode(event.target.value)} /></label>}
    <button className="button" disabled={busy}>{step === "email" && !sent ? "Email me a verification link" : label}</button>
    <p role="status">{message}</p>
  </form>;
}

export function AuthenticatorSetup() {
  const [setup, setSetup] = useState<{ id: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const mfa = createClient().auth.mfa;
    try {
      if (setup) {
        const { error } = await mfa.challengeAndVerify({ factorId: setup.id, code });
        if (error) throw error;
        setSetup(null);
        setCode("");
        setMessage("Authenticator codes enabled.");
      } else {
        const { data, error } = await mfa.listFactors();
        if (error) throw error;
        if (data.totp.length) { setMessage("Authenticator codes are already enabled."); return; }
        for (const factor of data.all.filter(f => f.factor_type === "totp" && f.status === "unverified")) {
          const { error } = await mfa.unenroll({ factorId: factor.id });
          if (error) throw error;
        }
        const result = await mfa.enroll({ factorType: "totp", issuer: "InfinityKeys" });
        if (result.error) throw result.error;
        setSetup({ id: result.data.id, secret: result.data.totp.secret });
      }
    } catch { setMessage("Setup did not finish. Try again."); }
    finally { setBusy(false); }
  }
  return <details className="gate"><summary>Optional authenticator app</summary>
    <form className="stack-form" onSubmit={submit}>
      {setup && <><p>Enter this setup key in your authenticator app.</p><code>{setup.secret}</code>
        <label>Six-digit code<input required pattern="[0-9]{6}" autoComplete="one-time-code" inputMode="numeric"
          value={code} onChange={event => setCode(event.target.value)} /></label></>}
      <button disabled={busy} className="button">{setup ? "Verify and enable" : "Set up authenticator"}</button>
      <p role="status">{message}</p>
    </form></details>;
}
