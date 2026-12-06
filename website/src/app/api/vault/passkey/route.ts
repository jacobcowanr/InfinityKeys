import { createClient as createAdmin } from "@supabase/supabase-js";
import {
  generateRegistrationOptions, generateAuthenticationOptions,
  verifyRegistrationResponse, verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { createClient } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/supabase/env";

const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const origin = process.env.VAULT_ORIGIN;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const env = supabaseEnv();
  if (!origin || !secret || !env) return fail("Passkey verification is unavailable.", 503);
  if (request.headers.get("origin") !== origin) return fail("Unexpected origin.", 403);

  try {
    const rpID = new URL(origin).hostname;
    const client = await createClient();
    const { data } = await client.auth.getClaims();
    const claims = data?.claims;
    if (!claims?.sub || !claims.session_id || !claims.email) return fail("Sign in again.", 401);
    const userId = claims.sub;
    const sessionId = claims.session_id;
    const { data: state, error } = await client.rpc("vault_access_state");
    if (error || (state !== "register" && state !== "authenticate")) {
      return fail("Check your sign-in and email verification.", 403);
    }
    const admin = createAdmin(env.url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: key, error: keyError } = await admin.from("vault_passkeys")
      .select("credential_id,public_key,counter").eq("user_id", userId).maybeSingle();
    if (keyError || Boolean(key) !== (state === "authenticate")) return fail("Retry verification.", 409);
    const body = await request.json();
    if (body.action === "start") {
      const options = key
        ? await generateAuthenticationOptions({ rpID, userVerification: "required",
            allowCredentials: [{ id: key.credential_id }] })
        : await generateRegistrationOptions({ rpID, rpName: "InfinityKeys", userName: claims.email,
            userID: new TextEncoder().encode(userId),
            authenticatorSelection: { residentKey: "required", userVerification: "required" } });
      const { error } = await admin.from("vault_challenges").upsert({
        user_id: userId, session_id: sessionId, challenge: options.challenge,
        expires_at: new Date(Date.now() + 300000).toISOString(),
      });
      if (error) return fail("Could not start verification.", 503);
      return Response.json({ state, options });
    }
    if (body.action !== "finish") return fail("Unknown operation.", 400);
    // DELETE RETURNING consumes the challenge exactly once, including on a failed response.
    const { data: pending } = await admin.from("vault_challenges").delete()
      .eq("user_id", userId).eq("session_id", sessionId).gt("expires_at", new Date().toISOString())
      .select("challenge").maybeSingle();
    if (!pending) return fail("Start verification again.", 409);
    const expected = { expectedOrigin: origin, expectedRPID: rpID,
      expectedChallenge: pending.challenge, requireUserVerification: true };
    if (!key) {
      const result = await verifyRegistrationResponse({ ...expected, response: body.response });
      if (!result.verified || !result.registrationInfo) return fail("Passkey setup failed.", 403);
      const { credential } = result.registrationInfo;
      const { error } = await admin.from("vault_passkeys").insert({ user_id: userId,
        verified_email: claims.email, credential_id: credential.id, public_key: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter });
      if (error) return fail("Check your registered passkey and retry.", 409);
      // Require a separate assertion with the newly registered credential.
      return Response.json({ verified: false });
    }
    if (body.response?.id !== key.credential_id) return fail("Use this account’s passkey.", 403);
    const result = await verifyAuthenticationResponse({ ...expected, response: body.response,
      credential: { id: key.credential_id, publicKey: new Uint8Array(Buffer.from(key.public_key, "base64url")),
        counter: key.counter } });
    if (!result.verified) return fail("Passkey verification failed.", 403);
    const updated = await admin.from("vault_passkeys").update({ counter: result.authenticationInfo.newCounter, verified_email: claims.email })
      .eq("user_id", userId).eq("counter", key.counter).select("user_id").single();
    if (updated.error) return fail("Retry passkey verification.", 409);
    const proof = await admin.from("vault_verified_sessions").upsert({
      user_id: userId, session_id: sessionId, email: claims.email,
    });
    if (proof.error) return fail("Sign in and try again.", 409);
    return Response.json({ verified: true });
  } catch {
    return fail("Passkey verification did not finish. Try again.", 400);
  }
}
