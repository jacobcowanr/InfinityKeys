"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { SecurityPanel, AuthenticatorSetup, type SecurityStep } from "./security-panel";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { InfinityMark } from "@/components/infinity-mark";
import { decryptDesktopExport, toVaultEntries } from "@/lib/crypto/desktop-export";
import {
  DEFAULT_KDF,
  MIN_PASSPHRASE_LENGTH,
  deriveAesKey,
  openVault,
  openWithKey,
  sealVault,
  sealWithKey,
  type KdfParams,
  type VaultDocument,
  type VaultEntry,
} from "@/lib/crypto/vault";
import { bytesToBase64 } from "@/lib/crypto/bytes";
import { ProviderField } from "@/components/vault/provider-field";
import {
  AuditSection,
  DiagnosticsSection,
  EmbedSection,
  MonitorSection,
  ProvidersSection,
  StatusBadge,
  UniversalSection,
  UsageSection,
  VaultNav,
  type VaultSection,
} from "@/components/vault/vault-sections";
import { auditEntries } from "@/lib/audit/check";
import { applyDemoAudit, demoDocument, freshDocument, mintUniversalKey } from "@/lib/demo-vault";
import { createClient } from "@/lib/supabase/client";
import { supabaseEnv } from "@/lib/supabase/env";
import { normalizeDocument } from "@/lib/vault-document";
import { passphraseSaltChanged } from "@/lib/vault-session";

const IDLE_CHOICES = [1, 5, 15] as const;

export const SIGN_IN_LINK_FAILED =
  "That sign-in link did not work. Open the link in the same browser you requested it from, or use the 6-digit code.";

type VaultRecord = {
  ciphertext: string;
  kdf_salt: string;
  kdf_params: KdfParams;
  version: number;
  updated_at: string;
};

type Phase =
  | { name: "loading" }
  | { name: "signed-out"; notice?: string }
  | { name: "security"; step: SecurityStep; email: string }
  | { name: "create"; email: string }
  | { name: "locked"; email: string; record: VaultRecord }
  | { name: "unlocked"; email: string; demo?: boolean }
  | { name: "error"; message: string };

type Draft = { id?: string; provider: string; label: string; secret: string; notes: string };

const CONFLICT = "vault-conflict";

function saveMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message === CONFLICT
    ? "This vault was changed in another tab or device, so your change was not saved. The latest copy has been loaded. Please make your change again."
    : fallback;
}

function maskSecret(value: string): string {
  if (value.length <= 8) return "••••••••";
  return `${value.slice(0, 4)}••••••••`;
}

function wipeDocument(document: VaultDocument): VaultDocument {
  for (const entry of document.entries) {
    entry.secret = "";
    entry.notes = "";
    entry.label = "";
  }
  document.universalKey = "";
  return freshDocument("");
}

export function VaultApp({ demo }: { demo: boolean }) {
  const env = supabaseEnv();
  const [phase, setPhase] = useState<Phase>(
    demo ? { name: "unlocked", email: "Preview", demo: true } : { name: "loading" },
  );
  const [document, setDocument] = useState<VaultDocument>(() => (demo ? demoDocument() : freshDocument("")));
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const documentRef = useRef(document);
  const entries = document.entries;
  useEffect(() => {
    documentRef.current = document;
  }, [document]);
  const [section, setSection] = useState<VaultSection>("keys");
  const setEntries = (next: VaultEntry[] | ((current: VaultEntry[]) => VaultEntry[])) => {
    setDocument((current) => {
      const resolved = typeof next === "function" ? next(current.entries) : next;
      return normalizeDocument({ ...current, entries: resolved });
    });
  };
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [idleMinutes, setIdleMinutes] = useState<(typeof IDLE_CHOICES)[number]>(5);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<CryptoKey | null>(null);
  const saltRef = useRef<Uint8Array | null>(null);
  const paramsRef = useRef<KdfParams>(DEFAULT_KDF);
  const recordRef = useRef<VaultRecord | null>(null);
  const userRef = useRef<string | null>(null);

  const lock = useCallback(() => {
    setDocument((current) => wipeDocument(current));
    keyRef.current = null;
    saltRef.current = null;
    setRevealed(null);
    setCopied(null);
    setPendingDelete(null);
    setDraft(null);
    setPhase((current) => {
      if (current.name === "unlocked" && current.demo) return { name: "signed-out" };
      const record = recordRef.current;
      if (current.name === "unlocked" && record) {
        return { name: "locked", email: current.email, record };
      }
      if (current.name === "locked") return current;
      return { name: "signed-out" };
    });
  }, []);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem("ik-vault-theme");
    // localStorage is only available after mount; setting it during render would mismatch the server HTML.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (storedTheme === "dark" || storedTheme === "light") setTheme(storedTheme);
    const storedIdle = Number(window.localStorage.getItem("ik-vault-idle"));
    if (storedIdle === 1 || storedIdle === 5 || storedIdle === 15) setIdleMinutes(storedIdle);
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth") === "error") {
      setPhase({ name: "signed-out", notice: SIGN_IN_LINK_FAILED });
      window.history.replaceState(null, "", "/vault");
    }
  }, []);

  const [securityRevision, setSecurityRevision] = useState(0);
  const [keyRevision, setKeyRevision] = useState(0);
  const supabaseUrl = env?.url ?? "";
  useEffect(() => {
    if (demo) return;
    if (!supabaseUrl) return;
    const supabase = createClient();
    let ignore = false;

    let generation = 0;
    async function load(user: User, current: number) {
      const { data: step, error: stateError } = await supabase.rpc("vault_access_state");
      if (ignore || generation !== current) return;
      if (stateError || !["ready", "email", "register", "authenticate", "totp"].includes(step)) {
        setPhase({ name: "error", message: "Vault security is unavailable. Try again later." });
        return;
      }
      if (step !== "ready") {
        setPhase({ name: "security", step, email: user.email ?? "" });
        return;
      }
      userRef.current = user.id;
      const { data, error } = await supabase
        .from("vaults")
        .select("ciphertext,kdf_salt,kdf_params,version,updated_at")
        .eq("user_id", user.id)
        .maybeSingle();
      if (ignore || generation !== current) return;
      if (error) {
        setPhase({ name: "error", message: "Could not reach the vault. Nothing was decrypted." });
        return;
      }
      const email = user.email ?? "Signed in";
      if (!data) {
        recordRef.current = null;
        setPhase({ name: "create", email });
        return;
      }
      const record: VaultRecord = {
        ciphertext: data.ciphertext,
        kdf_salt: data.kdf_salt,
        kdf_params: data.kdf_params as KdfParams,
        version: data.version,
        updated_at: data.updated_at,
      };
      recordRef.current = record;
      setSyncedAt(record.updated_at);
      setPhase({ name: "locked", email, record });
    }

    // Defer Supabase calls out of the auth callback. Calling them inline deadlocks
    // the auth lock and leaves the page on "Checking the session…".
    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      const current = ++generation;
      window.setTimeout(() => {
        if (ignore || generation !== current) return;
        setDocument(doc => wipeDocument(doc));
        keyRef.current = null;
        saltRef.current = null;
        recordRef.current = null;
        userRef.current = null;
        setDraft(null);
        setRevealed(null);
        setBanner(null);
        setPhase({ name: "loading" });
        if (event === "SIGNED_OUT") {
          setDocument((current) => wipeDocument(current));
          keyRef.current = null;
          saltRef.current = null;
          recordRef.current = null;
          userRef.current = null;
          setPhase({ name: "signed-out" });
          return;
        }
        if (session?.user) {
          void load(session.user, current).catch(() => {
            if (!ignore && current === generation) setPhase({ name: "error", message: "Could not verify this session." });
          });
          return;
        }
        setPhase((current) => (current.name === "loading" ? { name: "signed-out" } : current));
      }, 0);
    });

    return () => {
      ignore = true;
      subscription.subscription.unsubscribe();
    };
  }, [demo, supabaseUrl, securityRevision]);

  useEffect(() => {
    if (phase.name !== "unlocked" || phase.demo) return;
    let timer = window.setTimeout(() => lock(), idleMinutes * 60_000);
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lock(), idleMinutes * 60_000);
    };
    let last = 0;
    const onMove = () => {
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      bump();
    };
    window.addEventListener("pointerdown", bump);
    window.addEventListener("keydown", bump);
    window.addEventListener("touchstart", bump);
    window.addEventListener("mousemove", onMove);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("touchstart", bump);
      window.removeEventListener("mousemove", onMove);
    };
  }, [phase, idleMinutes, lock]);

  // A passphrase change creates a new salt. Recheck the stored record while the
  // vault is open so another tab or device cannot leave this tab unlocked on
  // the old key indefinitely.
  useEffect(() => {
    if (phase.name !== "unlocked" || phase.demo) return;
    const key = keyRef.current;
    const salt = saltRef.current;
    const userId = userRef.current;
    if (!key || !salt || !userId) return;
    const expectedSalt = bytesToBase64(salt);
    const email = phase.email;
    let active = true;
    let checking = false;

    async function checkPassphraseVersion() {
      if (checking) return;
      checking = true;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const { data, error } = await createClient()
          .from("vaults")
          .select("ciphertext,kdf_salt,kdf_params,version,updated_at")
          .eq("user_id", userId)
          .abortSignal(controller.signal)
          .maybeSingle();
        if (!active || keyRef.current !== key || userRef.current !== userId) return;
        if (error || !data) {
          lockForUnverifiedPassphrase();
          return;
        }
        if (!passphraseSaltChanged(expectedSalt, data.kdf_salt)) return;
        const record: VaultRecord = {
          ciphertext: data.ciphertext,
          kdf_salt: data.kdf_salt,
          kdf_params: data.kdf_params as KdfParams,
          version: data.version,
          updated_at: data.updated_at,
        };
        recordRef.current = record;
        setSyncedAt(record.updated_at);
        keyRef.current = null;
        saltRef.current = null;
        setDocument((current) => wipeDocument(current));
        setRevealed(null);
        setCopied(null);
        setPendingDelete(null);
        setDraft(null);
        setPhase({ name: "locked", email, record });
        setBanner("The vault passphrase changed elsewhere. Unlock it again with the new passphrase.");
      } catch {
        lockForUnverifiedPassphrase();
      } finally {
        window.clearTimeout(timeout);
        checking = false;
      }
    }

    function lockForUnverifiedPassphrase() {
      if (!active || keyRef.current !== key || userRef.current !== userId) return;
      keyRef.current = null;
      saltRef.current = null;
      setDocument((current) => wipeDocument(current));
      setRevealed(null);
      setCopied(null);
      setPendingDelete(null);
      setDraft(null);
      setPhase({ name: "error", message: "Could not verify the vault is current. Reload the vault before unlocking." });
    }

    const interval = window.setInterval(() => void checkPassphraseVersion(), 15_000);
    window.addEventListener("focus", checkPassphraseVersion);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", checkPassphraseVersion);
    };
  }, [phase, keyRevision]);

  async function persist(nextDocument: VaultDocument, key: CryptoKey, salt: Uint8Array, params: KdfParams) {
    const userId = userRef.current;
    if (!userId) throw new Error("signed-out");
    const ciphertext = await sealWithKey(normalizeDocument(nextDocument), key);
    const updatedAt = new Date().toISOString();
    const record: VaultRecord = {
      ciphertext,
      kdf_salt: bytesToBase64(salt),
      kdf_params: params,
      version: 1,
      updated_at: updatedAt,
    };
    const base = recordRef.current?.updated_at;
    if (!base) throw new Error(CONFLICT);
    const supabase = createClient();
    // Compare-and-swap: only write if the stored copy is still the one this tab loaded.
    const { data, error } = await supabase
      .from("vaults")
      .update({
        ciphertext,
        kdf_salt: record.kdf_salt,
        kdf_params: params,
        version: 1,
        updated_at: updatedAt,
      })
      .eq("user_id", userId)
      .eq("updated_at", base)
      .select("updated_at");
    if (error) throw new Error("save-failed");
    if (!data || data.length === 0) throw new Error(CONFLICT);
    record.updated_at = data[0].updated_at ?? updatedAt;
    recordRef.current = record;
    setSyncedAt(record.updated_at);
  }

  // After a conflict, load the newer copy another device saved so the user can retry without signing in again.
  async function pullLatest(key: CryptoKey, salt: Uint8Array) {
    try {
      const userId = userRef.current;
      if (!userId) return;
      const { data } = await createClient()
        .from("vaults")
        .select("ciphertext,kdf_salt,kdf_params,version,updated_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (!data || data.kdf_salt !== bytesToBase64(salt)) return; // passphrase changed elsewhere: needs a fresh unlock
      const latest = await openWithKey(data.ciphertext, key);
      recordRef.current = {
        ciphertext: data.ciphertext,
        kdf_salt: data.kdf_salt,
        kdf_params: data.kdf_params as KdfParams,
        version: data.version,
        updated_at: data.updated_at,
      };
      setDocument(normalizeDocument(latest));
      setSyncedAt(data.updated_at);
    } catch {
      /* keep the stale view; the banner still tells the user to reload */
    }
  }

  async function saveDocument(nextDocument: VaultDocument) {
    const key = keyRef.current;
    const salt = saltRef.current;
    const normalized = normalizeDocument(nextDocument);
    if (!key || !salt) throw new Error("locked");
    try {
      await persist(normalized, key, salt, paramsRef.current);
    } catch (error) {
      if (error instanceof Error && error.message === CONFLICT) await pullLatest(key, salt);
      throw error;
    }
    setDocument(normalized);
  }

  async function saveEntries(nextEntries: VaultEntry[]) {
    await saveDocument({ ...documentRef.current, entries: nextEntries });
  }

  async function signOut() {
    setDocument((current) => wipeDocument(current));
    keyRef.current = null;
    saltRef.current = null;
    recordRef.current = null;
    setRevealed(null);
    if (!env) return;
    await createClient().auth.signOut();
    setPhase({ name: "signed-out" });
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    window.localStorage.setItem("ik-vault-theme", next);
  }

  return (
    <div className="vault-app" data-theme={theme}>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="vault-bar">
        <Link className="brand" href="/">
          <InfinityMark className="brand-mark" title="InfinityKeys" />
          <span>Web vault</span>
        </Link>
        <div className="vault-tools">
          {phase.name === "unlocked" || phase.name === "locked" || phase.name === "create" ? (
            <span className="who">{phase.email}</span>
          ) : null}
          <button
            className="ghost"
            type="button"
            onClick={toggleTheme}
            aria-pressed={theme === "dark"}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          {phase.name === "unlocked" && !phase.demo ? (
            <>
              <label className="who" htmlFor="idle">
                Lock after
              </label>
              <select
                id="idle"
                value={idleMinutes}
                onChange={(event) => {
                  const value = Number(event.target.value) as (typeof IDLE_CHOICES)[number];
                  setIdleMinutes(value);
                  window.localStorage.setItem("ik-vault-idle", String(value));
                }}
              >
                {IDLE_CHOICES.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} min
                  </option>
                ))}
              </select>
              <button className="ghost" type="button" onClick={lock}>
                Lock
              </button>
            </>
          ) : null}
          {phase.name !== "signed-out" && phase.name !== "loading" && !(phase.name === "unlocked" && phase.demo) ? (
            <button className="ghost" type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          ) : null}
        </div>
      </header>
      <main className="vault-body" id="content" tabIndex={-1}>
        {phase.name === "unlocked" && !phase.demo && <AuthenticatorSetup />}
        {!env && !demo ? (
          <p className="gate">This vault is missing its Supabase configuration.</p>
        ) : phase.name === "loading" ? (
          <p className="gate">Checking the session…</p>
        ) : phase.name === "error" ? (
          <div className="gate">
            <p>{phase.message}</p>
            <button className="ghost" type="button" onClick={() => window.location.reload()}>Reload vault</button>
          </div>
        ) : phase.name === "signed-out" ? (
          <AuthPanel notice={phase.notice} />
        ) : phase.name === "security" ? (
          <SecurityPanel key={phase.email + phase.step} step={phase.step} email={phase.email} reload={() => setSecurityRevision(n => n + 1)} />
        ) : phase.name === "create" ? (
          <CreatePanel
            busy={busy}
            onCreate={async (passphrase) => {
              setBusy(true);
              setBanner(null);
              try {
                const created = freshDocument(mintUniversalKey());
                const sealed = await sealVault(created, passphrase);
                const supabase = createClient();
                const userId = userRef.current;
                if (!userId) throw new Error("signed-out");
                const { data: inserted, error } = await supabase
                  .from("vaults")
                  .insert({
                    user_id: userId,
                    ciphertext: sealed.ciphertext,
                    kdf_salt: sealed.kdf_salt,
                    kdf_params: sealed.kdf_params,
                    version: sealed.version,
                  })
                  .select("updated_at")
                  .single();
                if (error || !inserted?.updated_at) throw new Error("save-failed");
                recordRef.current = {
                  ciphertext: sealed.ciphertext,
                  kdf_salt: sealed.kdf_salt,
                  kdf_params: sealed.kdf_params,
                  version: sealed.version,
                  updated_at: inserted.updated_at,
                };
                const opened = await openVault(sealed, passphrase);
                keyRef.current = opened.key;
                saltRef.current = opened.salt;
                paramsRef.current = sealed.kdf_params;
                setDocument(normalizeDocument(opened.document));
                setPhase({ name: "unlocked", email: phase.email });
              } catch {
                setBanner("The vault was not created. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : phase.name === "locked" ? (
          <UnlockPanel
            busy={busy}
            onUnlock={async (passphrase) => {
              setBusy(true);
              setBanner(null);
              try {
                const opened = await openVault(phase.record, passphrase);
                keyRef.current = opened.key;
                saltRef.current = opened.salt;
                paramsRef.current = phase.record.kdf_params;
                setDocument(normalizeDocument(opened.document));
                setPhase({ name: "unlocked", email: phase.email });
              } catch {
                setBanner("That passphrase did not open the vault.");
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : (
          <Unlocked
            document={document}
            section={section}
            onSection={setSection}
            supabaseUrl={env?.url ?? null}
            syncedAt={syncedAt}
            onDocument={(next) => {
              if (phase.demo) {
                setDocument(normalizeDocument(next));
                return;
              }
              return saveDocument(next).catch((e) => setBanner(saveMessage(e, "The change was not saved.")));
            }}
            onAudit={async () => {
              if (phase.demo) {
                setDocument((current) => applyDemoAudit(current, "all"));
                return;
              }
              setBusy(true);
              try {
                await saveDocument(await auditEntries(documentRef.current, "all"));
              } catch {
                setBanner("The audit did not finish. No key left this browser.");
              } finally {
                setBusy(false);
              }
            }}
            entries={entries}
            demo={Boolean(phase.demo)}
            revealed={revealed}
            copied={copied}
            pendingDelete={pendingDelete}
            banner={banner}
            busy={busy}
            onReveal={(id) => setRevealed((current) => (current === id ? null : id))}
            onCopy={async (id, secret) => {
              try {
                await navigator.clipboard.writeText(secret);
                setCopied(id);
                window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 1600);
              } catch {
                setCopied(`failed:${id}`);
                window.setTimeout(() => setCopied((current) => (current === `failed:${id}` ? null : current)), 1600);
              }
            }}
            onAskDelete={setPendingDelete}
            onDelete={async (id) => {
              if (phase.demo) {
                setEntries((current) => current.filter((entry) => entry.id !== id));
                setPendingDelete(null);
                return;
              }
              setBusy(true);
              try {
                await saveEntries(entries.filter((entry) => entry.id !== id));
                setPendingDelete(null);
                if (revealed === id) setRevealed(null);
              } catch (error) {
                setBanner(saveMessage(error, "The key was not deleted. The vault on the server is unchanged."));
              } finally {
                setBusy(false);
              }
            }}
            onEdit={setDraft}
            onImport={async (fileText, password) => {
              if (phase.demo) {
                setBanner("Import is off in the demo. Sign in to keep a vault.");
                return;
              }
              setBusy(true);
              setBanner(null);
              try {
                const imported = await decryptDesktopExport(fileText, password);
                const have = new Set(entries.map((entry) => entry.secret));
                const fresh = toVaultEntries(imported.keys).filter((entry) => !have.has(entry.secret));
                await saveEntries([...entries, ...fresh]);
                const skipped = imported.keys.length - fresh.length;
                const creds =
                  imported.skippedCredentials > 0
                    ? " Cloud credentials in the file were not imported."
                    : "";
                setBanner(`Added ${fresh.length}. Skipped ${skipped} already stored.${creds}`);
              } catch (error) {
                const message = error instanceof Error ? error.message : "";
                setBanner(message || "The export could not be read.");
              } finally {
                setBusy(false);
              }
            }}
            onChangePassphrase={async (next) => {
              if (phase.demo) return;
              setBusy(true);
              setBanner(null);
              try {
                const currentDocument = documentRef.current;
                const salt = crypto.getRandomValues(new Uint8Array(16));
                const key = await deriveAesKey(next, salt, DEFAULT_KDF);
                await persist(currentDocument, key, salt, DEFAULT_KDF);
                keyRef.current = key;
                saltRef.current = salt;
                paramsRef.current = DEFAULT_KDF;
                setDocument(normalizeDocument(currentDocument));
                setKeyRevision((current) => current + 1);
                setBanner("Passphrase updated. The previous one no longer opens this vault.");
              } catch (error) {
                setBanner(saveMessage(error, "The passphrase was not changed."));
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
        {phase.name !== "unlocked" && banner ? (
          <p className="warning" role="status">
            {banner}
          </p>
        ) : null}
        {draft ? (
          <EntryDialog
            draft={draft}
            busy={busy}
            notice={banner}
            onClose={() => setDraft(null)}
            onSave={async (next) => {
              const now = new Date().toISOString();
              const entry: VaultEntry = {
                id: next.id ?? crypto.randomUUID(),
                provider: next.provider.trim(),
                label: next.label.trim(),
                secret: next.secret,
                notes: next.notes.trim(),
                createdAt: entries.find((item) => item.id === next.id)?.createdAt ?? now,
                updatedAt: now,
              };
              const exists = documentRef.current.entries.some((item) => item.id === entry.id);
              const nextEntries = exists
                ? documentRef.current.entries.map((item) => (item.id === entry.id ? entry : item))
                : [entry, ...documentRef.current.entries];
              const base = { ...documentRef.current, entries: nextEntries };
              if (phase.name === "unlocked" && phase.demo) {
                setDocument(applyDemoAudit(base, [entry.id]));
                setDraft(null);
                return;
              }
              setBusy(true);
              setBanner(null);
              try {
                await saveDocument(await auditEntries(base, [entry.id]));
                setDraft(null);
              } catch (error) {
                setBanner(saveMessage(error, "The key was not saved. Nothing new was stored."));
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : null}
      </main>
    </div>
  );
}

function AuthPanel({ notice }: { notice?: string }) {
  const [mode, setMode] = useState<"sign-in" | "create">("sign-in");
  const [message, setMessage] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);
  // start → (create only) verification email sent → 6-digit code sent
  const [step, setStep] = useState<"start" | "verify-sent" | "code-sent">("start");
  const [code, setCode] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);

  function emailAddress() {
    return emailRef.current?.value.trim() ?? "";
  }

  function switchMode() {
    setMode(mode === "create" ? "sign-in" : "create");
    setStep("start");
    setCode("");
    setMessage(null);
  }

  async function sendVerification() {
    const email = emailAddress();
    setBusy(true);
    setMessage(null);
    const { error } = await createClient().auth.signInWithOtp({
      email, options: { emailRedirectTo: `${window.location.origin}/auth/callback`, shouldCreateUser: true },
    });
    setBusy(false);
    if (error) {
      setMessage("Could not send the verification email. Check the address and try again.");
      return;
    }
    setStep("verify-sent");
    setMessage("Step 1 sent. Open the verification email and confirm your address in this browser. Then come back and press Email me a 6-digit code.");
  }

  async function sendCode() {
    const email = emailAddress();
    if (!email) {
      setMessage("Enter an email address first.");
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    setBusy(false);
    if (error) {
      setMessage("Could not send the code. Try again in a moment.");
      return;
    }
    setStep("code-sent");
    setMessage("Check your email for a 6-digit code and type it below.");
  }

  async function verifyCode() {
    const email = emailAddress();
    const token = code.replace(/\D/g, "");
    if (!email || token.length !== 6) {
      setMessage("Enter the 6-digit code from the email.");
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await createClient().auth.verifyOtp({ email, token, type: "email" });
    setBusy(false);
    if (error) setMessage("That code did not work. Request a new one.");
  }

  async function onPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = emailAddress();
    if (!email) {
      setMessage("Enter your email above first.");
      return;
    }
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setBusy(true);
    setMessage(null);
    const { error } = await createClient().auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setMessage("That email and password did not sign in. Password sign-in only works for accounts created with a password.");
  }

  // One clear next action at each point.
  const showCode = step === "code-sent";
  async function onPrimary(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (showCode) return verifyCode();
    if (mode === "create" && step === "start") return sendVerification();
    return sendCode();
  }
  const primaryLabel = showCode
    ? mode === "create" ? "Create account" : "Sign in"
    : mode === "create" && step === "start" ? "Send verification email" : "Email me a 6-digit code";

  return (
    <div className="gate">
      <h1>{mode === "create" ? "Create an account" : "Sign in to the web vault"}</h1>
      <p className="lede">
        {mode === "create"
          ? "Use your email. Creating an account takes two emails."
          : "Enter your email and we’ll send you a 6-digit code."}
      </p>
      {mode === "create" ? (
        <div className="signup-steps">
          <ol>
            <li>
              <b>Send verification email.</b> The first email confirms your address. Open it in this
              browser.
            </li>
            <li>
              <b>Email me a 6-digit code.</b> Come back here and press it. Type the code from the
              second email to create your account.
            </li>
          </ol>
        </div>
      ) : null}
      <form className="stack-form" onSubmit={(event) => void onPrimary(event)}>
        <label htmlFor="account-email">Email</label>
        <input ref={emailRef} id="account-email" name="email" type="email" autoComplete="username" required />
        {showCode ? (
          <>
            <label htmlFor="email-code">6-digit code</label>
            <input
              id="email-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            />
          </>
        ) : null}
        <button className="button" type="submit" disabled={busy} style={{ width: "fit-content" }}>
          {busy ? "Working…" : primaryLabel}
        </button>
      </form>
      {showCode ? (
        <p className="fine">
          No email? <button className="ghost" type="button" disabled={busy} onClick={() => void sendCode()}>Send a new code</button>.
          The email also has a link; it only signs you in when opened in this same browser.
        </p>
      ) : null}
      <p className="form-status" role="status">
        {message}
      </p>
      {mode === "sign-in" ? (
        <details className="other-signin">
          <summary>Other ways to sign in</summary>
          <form className="stack-form" onSubmit={(event) => void onPassword(event)}>
            <p className="fine">Only for accounts that were created with a password. Uses the email above.</p>
            <PasswordField
              id="account-password"
              name="password"
              label="Account password"
              autoComplete="current-password"
              minLength={8}
            />
            <button className="ghost" type="submit" disabled={busy} style={{ width: "fit-content" }}>
              Sign in with password
            </button>
          </form>
        </details>
      ) : null}
      <p className="fine">
        {mode === "create" ? "Already have an account? " : "New here? "}
        <button className="ghost" type="button" onClick={switchMode}>
          {mode === "create" ? "Sign in" : "Create an account"}
        </button>
      </p>
      <section className="vault-pre-signin" aria-label="Before you sign in">
        <p className="fine">
          <strong>Separate from the desktop app:</strong> this web vault lives in your browser and does not sync automatically with the InfinityKeys desktop app.
        </p>
        <p className="fine">
          <strong>What is stored &amp; recovery limits:</strong> your email, sign-in verification state, and your browser-encrypted vault ciphertext (PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM) are stored; your passphrase is never sent to the server. If you forget your passphrase, there is no reset—only an exported backup you saved beforehand can recover your keys.
        </p>
        <p className="fine">
          <Link href="/security#web-vault">Web security &amp; privacy summary</Link>
          {" · "}
          <a href="mailto:support@infinitykeys.app">Support (support@infinitykeys.app)</a>
          {" · "}
          <Link href="/about#contact">More contact options</Link>
        </p>
      </section>
    </div>
  );
}

function PasswordField({ id, name, label, minLength, autoComplete = "off" }: {
  id: string;
  name: string;
  label: string;
  minLength?: number;
  autoComplete?: "off" | "current-password";
}) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="passphrase-field">
        <input id={id} name={name} type={visible ? "text" : "password"} required
          autoComplete={autoComplete} autoCapitalize="none" autoCorrect="off" spellCheck={false} minLength={minLength} />
        <button type="button" className="button button-quiet" aria-controls={id}
          aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
          onClick={() => setVisible(!visible)}>
          {visible ? "Hide" : "Show"}
        </button>
      </div>
    </>
  );
}

function CreatePanel({ busy, onCreate }: { busy: boolean; onCreate: (passphrase: string) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="gate stack-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const passphrase = String(form.get("passphrase") ?? "");
        const confirm = String(form.get("confirm") ?? "");
        if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
          setError(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
          return;
        }
        if (passphrase !== confirm) {
          setError("The two passphrases do not match.");
          return;
        }
        setError(null);
        void onCreate(passphrase).then(() => {
          event.currentTarget?.reset();
        });
      }}
    >
      <h1>Create a vault passphrase</h1>
      <p className="warning">
        This passphrase never leaves the browser. InfinityKeys cannot reset it. If you forget it,
        this vault cannot be opened.
      </p>
      <PasswordField id="new-passphrase" name="passphrase" label="Vault passphrase" minLength={MIN_PASSPHRASE_LENGTH} />
      <PasswordField id="confirm-passphrase" name="confirm" label="Confirm passphrase" />
      <button className="button" type="submit" disabled={busy} style={{ width: "fit-content" }}>
        {busy ? "Creating…" : "Create vault"}
      </button>
      <p className="form-status" role="status">
        {error}
      </p>
    </form>
  );
}

function UnlockPanel({ busy, onUnlock }: { busy: boolean; onUnlock: (passphrase: string) => Promise<void> }) {
  return (
    <form
      className="gate stack-form"
      onSubmit={(event) => {
        event.preventDefault();
        const passphrase = String(new FormData(event.currentTarget).get("passphrase") ?? "");
        void onUnlock(passphrase);
      }}
    >
      <h1>Unlock the vault</h1>
      <p className="warning">A forgotten passphrase cannot be recovered. There is no reset.</p>
      <PasswordField id="unlock-passphrase" name="passphrase" label="Vault passphrase" />
      <button className="button" type="submit" disabled={busy} style={{ width: "fit-content" }}>
        {busy ? "Unlocking…" : "Unlock"}
      </button>
    </form>
  );
}

function Unlocked({
  document,
  section,
  onSection,
  onDocument,
  onAudit,
  supabaseUrl,
  syncedAt,
  entries,
  demo,
  revealed,
  copied,
  pendingDelete,
  banner,
  busy,
  onReveal,
  onCopy,
  onAskDelete,
  onDelete,
  onEdit,
  onImport,
  onChangePassphrase,
}: {
  entries: VaultEntry[];
  demo: boolean;
  revealed: string | null;
  copied: string | null;
  pendingDelete: string | null;
  banner: string | null;
  busy: boolean;
  onReveal: (id: string) => void;
  onCopy: (id: string, secret: string) => void;
  onAskDelete: (id: string | null) => void;
  onDelete: (id: string) => void;
  onEdit: (draft: Draft) => void;
  onImport: (text: string, password: string) => Promise<void>;
  onChangePassphrase: (passphrase: string) => Promise<void>;
  document: VaultDocument;
  section: VaultSection;
  onSection: (section: VaultSection) => void;
  onDocument: (document: VaultDocument) => void;
  onAudit: () => void;
  supabaseUrl: string | null;
  syncedAt: string | null;
}) {
  return (
    <div className="vault-workspace">
      <VaultNav section={section} onChange={onSection} />
      <div className="vault-sheet">
      {demo ? <p className="demo-notice"><strong>Demo vault</strong> Sample keys · Changes last until you reload.</p> : null}
      {banner ? (
        <p className="form-status" role="status">
          {banner}
        </p>
      ) : null}
      {section === "universal" ? <UniversalSection doc={document} onChange={onDocument} /> : null}
      {section === "embed" ? <EmbedSection doc={document} onChange={onDocument} /> : null}
      {section === "usage" ? <UsageSection doc={document} onChange={onDocument} /> : null}
      {section === "audit" ? <AuditSection doc={document} busy={busy} onAudit={onAudit} /> : null}
      {section === "providers" ? (
        <ProvidersSection doc={document} onInsert={(provider) => onEdit({ provider, label: "", secret: "", notes: "" })} />
      ) : null}
      {section === "monitor" ? <MonitorSection doc={document} onChange={onDocument} /> : null}
      {section === "diagnostics" ? (
        <DiagnosticsSection doc={document} demo={demo} supabaseUrl={supabaseUrl} syncedAt={syncedAt} />
      ) : null}
      {section === "keys" ? (
      <>
      <div className="keys-heading">
        <div><h2>Keys</h2><p>{entries.length} saved {entries.length === 1 ? "key" : "keys"}</p></div>
        <button
          className="button"
          type="button"
          onClick={() => onEdit({ provider: "OpenAI", label: "", secret: "", notes: "" })}
        >
          + Add a key
        </button>
      </div>
      {entries.length === 0 ? (
        <div className="empty">
          <h2>This vault has no keys</h2>
          <p className="lede">
            Add a provider key. It is encrypted in this browser before it is saved.
          </p>
        </div>
      ) : (
        <table className="entry-table key-inventory">
          <thead>
            <tr>
              <th scope="col">Provider / label</th>
              <th scope="col">Key</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const shown = revealed === entry.id;
              const copyLabel =
                copied === entry.id ? "Copied" : copied === `failed:${entry.id}` ? "Copy blocked" : "Copy";
              return (
                <tr key={entry.id}>
                  <td><strong>{entry.provider}</strong><span className="key-label">{entry.label}</span>{entry.notes && <small className="key-note">{entry.notes}</small>}</td>
                  <td className="secret">{shown ? entry.secret : maskSecret(entry.secret)}</td>
                  <td>
                    <StatusBadge state={entry.status?.state} />
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="ghost"
                        type="button"
                        aria-pressed={shown}
                        aria-label={`${shown ? "Hide" : "Reveal"} ${entry.label}`}
                        onClick={() => onReveal(entry.id)}
                      >
                        {shown ? "Hide" : "Reveal"}
                      </button>
                      <button
                        className="ghost"
                        type="button"
                        aria-label={`${copyLabel} ${entry.label}`}
                        onClick={() => onCopy(entry.id, entry.secret)}
                      >
                        {copyLabel}
                      </button>
                      <button
                        className="ghost"
                        type="button"
                        aria-label={`Edit ${entry.label}`}
                        onClick={() =>
                          onEdit({
                            id: entry.id,
                            provider: entry.provider,
                            label: entry.label,
                            secret: entry.secret,
                            notes: entry.notes,
                          })
                        }
                      >
                        Edit
                      </button>
                      {pendingDelete === entry.id ? (
                        <>
                          <button
                            className="ghost key-delete"
                            type="button"
                            disabled={busy}
                            aria-label={`Delete key ${entry.label}`}
                            // The Delete button this replaces just unmounted; keep keyboard focus in the row.
                            autoFocus
                            onClick={() => onDelete(entry.id)}
                          >
                            Delete key
                          </button>
                          <button
                            className="ghost"
                            type="button"
                            aria-label={`Cancel deleting ${entry.label}`}
                            onClick={() => onAskDelete(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          className="ghost key-delete"
                          type="button"
                          aria-label={`Delete ${entry.label}`}
                          onClick={() => onAskDelete(entry.id)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <ImportBlock busy={busy} onImport={onImport} />
      <PassphraseBlock busy={busy} onChange={onChangePassphrase} />
      </>
      ) : null}
      {!demo && <p className="fine">A forgotten vault passphrase cannot be recovered.</p>}
      </div>
    </div>
  );
}

function ImportBlock({
  busy,
  onImport,
}: {
  busy: boolean;
  onImport: (text: string, password: string) => Promise<void>;
}) {
  const fileId = useId();
  return (
    <details style={{ marginTop: 28, maxWidth: "36rem" }}>
      <summary>Import a desktop export</summary>
      <p className="fine">
        An encrypted InfinityKeys export (.ikexport.json). The export password is used only in this
        browser. Plain exports are refused. Decrypting can take a few seconds.
      </p>
      <form
        className="stack-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const file = data.get("file");
          const password = String(data.get("password") ?? "");
          if (!(file instanceof File) || file.size === 0) return;
          const text = await file.text();
          await onImport(text, password);
          form.reset();
        }}
      >
        <label htmlFor={fileId}>Export file</label>
        <input id={fileId} name="file" type="file" accept="application/json,.json" required />
        <label htmlFor={`${fileId}-pw`}>Export password</label>
        <input id={`${fileId}-pw`} name="password" type="password" autoComplete="off" required />
        <button className="button" type="submit" disabled={busy} style={{ width: "fit-content" }}>
          {busy ? "Decrypting…" : "Import encrypted export"}
        </button>
      </form>
    </details>
  );
}

function PassphraseBlock({
  busy,
  onChange,
}: {
  busy: boolean;
  onChange: (passphrase: string) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <details style={{ marginTop: 16, maxWidth: "36rem" }}>
      <summary>Change passphrase</summary>
      <p className="fine">Changing the passphrase also revokes any saved legacy agent connection.</p>
      <form
        className="stack-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          const next = String(data.get("next") ?? "");
          const confirm = String(data.get("confirm") ?? "");
          if (next.length < MIN_PASSPHRASE_LENGTH) {
            setError(`Use at least ${MIN_PASSPHRASE_LENGTH} characters.`);
            return;
          }
          if (next !== confirm) {
            setError("The two passphrases do not match.");
            return;
          }
          setError(null);
          void onChange(next).then(() => form.reset());
        }}
      >
        <PasswordField id="change-pass" name="next" label="New passphrase" />
        <PasswordField id="change-confirm" name="confirm" label="Confirm new passphrase" />
        <button className="button" type="submit" disabled={busy} style={{ width: "fit-content" }}>
          Change passphrase
        </button>
        <p className="form-status" role="status">
          {error}
        </p>
      </form>
    </details>
  );
}

function EntryDialog({
  draft,
  busy,
  notice,
  onClose,
  onSave,
}: {
  draft: Draft;
  busy: boolean;
  notice: string | null;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [provider, setProvider] = useState(draft.provider);
  const [label, setLabel] = useState(draft.label);
  const [secret, setSecret] = useState(draft.secret);
  const [notes, setNotes] = useState(draft.notes);
  const [error, setError] = useState<string | null>(null);

  // No close() on cleanup: it fires the close event, which runs onClose and unmounts the dialog.
  // React's dev double-run of effects would then shut the dialog the moment it opens.
  // Unmounting removes the <dialog> from the page, which ends the modal anyway.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
  }, []);

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="entry-dialog-title">
      <form
        className="stack-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!provider.trim() || !label.trim() || !secret) {
            setError("Provider, label, and key are required.");
            return;
          }
          void onSave({ id: draft.id, provider, label, secret, notes });
        }}
      >
        <h2 id="entry-dialog-title">{draft.id ? "Edit key" : "Add a key"}</h2>
        <label htmlFor="entry-provider">Provider</label>
        <ProviderField value={provider} onChange={setProvider} />
        <label htmlFor="entry-label">Label</label>
        <input
          id="entry-label"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          required
          maxLength={120}
        />
        <label htmlFor="entry-secret">Key</label>
        <input
          id="entry-secret"
          className="mono"
          value={secret}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setSecret(event.target.value)}
          required
          maxLength={4000}
        />
        <label htmlFor="entry-notes">Notes</label>
        <textarea
          id="entry-notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          maxLength={4000}
        />
        <div className="actions">
          <button className="button" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save key"}
          </button>
          <button className="button button-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
        <p className="form-status" role="status">
          {error ?? notice}
        </p>
      </form>
    </dialog>
  );
}
