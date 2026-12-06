# InfinityKeys

Public site for [InfinityKeys](https://github.com/jacobcowanr/InfinityKeys), the macOS API-key vault. Three pages:

- `/` — what the app is, how failover works, and what the encryption does not protect
- `/download` — the latest Mac build from the public Supabase Storage bucket `downloads`, plus an email waitlist
- `/vault` — a separate zero-knowledge vault. The passphrase never leaves the browser

The Mac app and this web vault do not sync. An encrypted desktop export (`.ikexport.json`) can be imported on `/vault`. Plain exports are refused.

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

The dev server in this repo is usually started on port 43123:

```bash
npm run dev -- --hostname 0.0.0.0 --port 43123
```

Open [http://localhost:43123](http://localhost:43123).

```bash
npm test
npm run build
```

## Environment variables

| Name | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser and server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser and server | Publishable key (`sb_publishable_…`). This is public by design. Never put a secret or service-role key in a `NEXT_PUBLIC_` variable. |
| `NEXT_PUBLIC_SITE_URL` | Server | Canonical origin for Open Graph URLs. Optional on Vercel: `VERCEL_URL` is used when this is unset. Set it when you attach a custom domain. |

The existing project is `https://xttunmzkwuvpwfxknodd.supabase.co`. Copy the publishable key from Supabase → Project Settings → API Keys into `.env.local` and into Vercel. Do not commit `.env.local`.

## Deploy on Vercel

1. Push this repository and import it in Vercel (Framework preset: Next.js). The build command is `npm run build`. The output is the default Next.js output.
2. In the Vercel project, set:
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://xttunmzkwuvpwfxknodd.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the publishable key
   - `NEXT_PUBLIC_SITE_URL` = the production origin, once you know it (`https://your-app.vercel.app` or the custom domain)
3. In Supabase → Authentication → URL configuration:
   - Site URL: the production origin
   - Redirect URLs: `https://<production-origin>/auth/callback` and `http://localhost:43123/auth/callback`
4. Confirm email signups are enabled (Authentication → Providers → Email), including email+password. Password sign-in only works for accounts created with a password. Email sign-in is a 6-digit code, which works in any browser. The message can also include a link, and that link only works in the browser that requested it.
5. Paste the email templates below into Supabase → Authentication → Email Templates. The code is `{{ .Token }}`. Without that tag, the email has no code to type. Redeploy the site after the env vars are saved. `NEXT_PUBLIC_` values are inlined at build time.

### Magic Link template

Subject: `Your InfinityKeys sign-in code`

```html
<h2>Sign in to InfinityKeys</h2>
<p>Enter this code on the sign-in screen:</p>
<p><strong>{{ .Token }}</strong></p>
<p>Or open this link in the same browser where you asked for the email:</p>
<p><a href="{{ .ConfirmationURL }}">Sign in</a></p>
<p>The link does not work in a different browser. The 6-digit code does.</p>
```

### Confirm signup template

Subject: `Confirm your InfinityKeys account`

```html
<h2>Confirm your InfinityKeys account</h2>
<p>Enter this code on the sign-in screen:</p>
<p><strong>{{ .Token }}</strong></p>
<p>Or open this link in the same browser where you created the account:</p>
<p><a href="{{ .ConfirmationURL }}">Confirm</a></p>
```

No service-role key is required.

## Upload a Mac build

The download page lists objects in the public Storage bucket `downloads` and links the newest file that is not a `.sha256` sidecar.

1. Build the Mac app (`npm run dist` in the InfinityKeys repo). The disk image lands in `dist/`.
2. Optional checksum, next to the disk image:

   ```bash
   shasum -a 256 InfinityKeys-1.2.0.dmg | awk '{print $1}' > InfinityKeys-1.2.0.dmg.sha256
   ```

   The site looks for `<filename>.sha256` or the same name with `.sha256` instead of the extension. The file can be the bare 64-character hex digest, or `digest  filename`.
3. In Supabase → Storage → `downloads`, upload the disk image and, if you made one, the `.sha256` file. The newest file by `updated_at` is the one the button serves.

Until the listing policy below exists, the page will say the bucket could not be listed. Public object URLs can still work; listing cannot.

## SQL worth running

Do not change tables from the app. These are optional tightenings. The first one is required for the download page to list builds.

```sql
-- Public read of object names in the downloads bucket.
-- The bucket is already public for direct file URLs. Listing still needs a policy.
create policy "downloads_public_read"
on storage.objects
for select
to anon, authenticated
using (bucket_id = 'downloads');
```

Defense in depth. Row level security already limits what these grants can do: `waitlist` has insert-only policies, and `vaults` is limited to the signed-in user’s row. The grants themselves are broader than that.

```sql
revoke all on table public.waitlist from anon, authenticated;
grant insert on table public.waitlist to anon, authenticated;

revoke all on table public.vaults from anon;
revoke truncate, references, trigger on table public.vaults from authenticated;
```

`UPDATE` on `vaults` already has both `USING` and `WITH CHECK` on `user_id`. No schema change is required for the app.

## Web vault

- Sign in with a password only if the account was created with a password. Otherwise use the 6-digit email code (`verifyOtp` with type `email`). A magic link is included in the same email and only works in the browser that requested it. That account is not the vault key.
- The unlocked vault has the desktop sections that a browser can carry: Keys, Universal Key, Embed an Agent, Usage, Keys Audit, Free Providers, Agent Monitor, and Diagnostics. The universal key, fallback chain, caps, check results, and usage totals are inside the encrypted blob.
- Keys Audit calls each provider’s own check URL from the browser. A failed cross-origin request is marked “Cannot verify from the browser.” Keys are never sent to a Vercel or Supabase route. The local gateway, live failover, MCP process, leak scan, and agent-process monitor still need the Mac app.
- A separate passphrase is stretched with PBKDF2-SHA-256, 600,000 iterations, in the browser. The vault JSON is encrypted with AES-256-GCM and a random 12-byte IV on every save.
- Supabase stores `ciphertext`, `kdf_salt`, `kdf_params`, `version`, and `updated_at`. It never receives the passphrase or the keys.
- A forgotten passphrase cannot be recovered. There is no reset.
- The vault locks after idle time (1, 5, or 15 minutes) and drops the in-memory key. JavaScript cannot promise the operating system has wiped every string copy.
- Open `/vault?demo=1` to preview the unlocked layout with obviously fake keys. Nothing is saved.
- `/vault` sends no analytics and loads no third-party scripts. The content security policy is a per-request nonce (`script-src 'self' 'nonce-…' 'strict-dynamic'`). Styles allow inline style attributes because React and `next/image` set them.
- Desktop import understands the documented encrypted export: `format: "infinitykeys-export"`, scrypt (N from 2^14 through 2^17, r, p) and AES-256-GCM with the header bound as additional data. The Mac app uses N=2^17. Cloud credentials and OAuth tokens in the file are not imported.

PBKDF2 is used instead of Argon2id because it is built into WebCrypto, so `/vault` does not ship a WASM crypto library. Argon2id would be more memory-hard.

### Web vault authentication

Before deploying the web app, apply `supabase/migrations/202612020001_vault_security.sql` to the matching Supabase project. Enable **Confirm email**, email sign-in, and TOTP enrollment and verification in Authentication. Allow the exact site's `/auth/callback` redirect and configure working outbound email. Set server-only `SUPABASE_SECRET_KEY` and `VAULT_ORIGIN` (exact HTTPS origin without a trailing slash, or http://localhost:3000 for local development). Keep the production hostname stable because passkeys are scoped to it.

New and existing profiles prove email ownership before enrolling a passkey. Changing the address requires verifying the new email. The first verified email session enrolls a passkey. A separate signed passkey assertion is required before creating or reading a vault. The database also requires a TOTP-verified session for profiles with a verified authenticator. Security setup supports a single passkey per profile. Loss of that credential locks the vault; use a backed-up passkey. Password and email sign-in cannot replace an enrolled passkey.
