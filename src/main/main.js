// InfinityKeys desktop app (Electron main process).
import './testing-env.js';   // first: the (Testing) bundle self-configures before anything reads the env
import { app, BrowserWindow, ipcMain, shell, clipboard, Notification, nativeTheme, dialog, Tray, Menu, nativeImage, systemPreferences, powerMonitor } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Vault, universalSecrets, universalNames, secretAccessMode, agentWriteAccessMode, SECRET_ACCESS_MODES, WRITE_ACCESS_MODES, newUniversalKey, vaultSecrets } from '../core/vault.js';
import { usageSummary, capStatus, saveUsage, onUsageRepair } from '../core/usage.js';
import { readSamples, performanceByModel } from '../core/performance.js';
import { createSpeedTests } from '../core/speed-test.js';
import { createWorkflowKeys } from './workflow-keys.js';
import { PLATFORM_RESEARCH } from '../core/platform-research.js';
import { cacheStats, cacheClear } from '../core/cache.js';
import { guardrailSettings, GUARD_KINDS, GUARD_MODES } from '../core/guardrails.js';
import { normalizeAppearance, effectiveTheme, WINDOW_BG, FONT_SIZES, LIGHT_THEMES } from '../core/appearance.js';
import { previewRoutes, cleanRouteEntries, ALIASES } from '../core/routing.js';
import { previewCombos, upsertCombo, removeCombo, STRATEGIES } from '../core/combos.js';
import { dueKeys, reminderText, takeUnnotified } from '../core/reminders.js';
import { scanForLeaks, publicFinding, editableRoots, scanScope, importFindings } from '../core/leakscan.js';
import { searchAudit, appendAudit, lastRequests } from '../core/audit.js';
import { listMembers } from '../core/members.js';
import { checkAllKeys, checkOne, checkingIds, onCheckingChange } from '../core/checker.js';
import { shownPrice } from '../core/shown-price.js';
import { loadProviders, loadStorage, detectProvider, getProvider, updateProvidersFromFeed, pendingFeedDestinations, confirmFeedDestination, isBundledTrustedProvider } from '../core/providers.js';
import { isRetired } from '../core/lifecycle.js';
import { createApprovalLimiter, createGateway, readGatewayLog } from '../core/gateway.js';
import { checkClientConnection } from '../core/connection-check.js';
import { testPromptFailure } from '../core/test-prompt-result.js';
import { healthReport } from '../core/health.js';
import { classifyPrice } from '../core/price-class.js';
import { gradeQuiz, QUIZ_LIMIT_MS, QUIZ_MAX_TOKENS, QUIZ_PROMPT, QUIZ_TOTAL } from '../core/key-quiz.js';
import { keystoreMode, getDataKey, DPAPI_MIGRATION_REQUIRED, DPAPI_MIGRATION_MESSAGE, resetKeyCache, keyProtection, keyAvailable, unlockWithPassphrase, enablePassphrase, disablePassphrase, changePassphrase, PASSPHRASE_REQUIRED, WRONG_PASSPHRASE, MIN_PASSPHRASE as MIN_VAULT_PASS } from '../core/crypto.js';
import { runMonitor, findHermes, mcpSnippets, writeMcpConfig, MONITOR_TOOLS, monitorOptions, normalizeMonitorChoice, monitorSnapshot } from '../agent/monitor.js';
import { UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, universalKeyMigrationNotice, TOOLS } from '../core/agent-setup.js';
import { detectInterfaces, isTailscaleIp, canBindRemoteHost, urlHost, verifiedTailscale } from '../core/net.js';
import { createRemoteUI, hashPasscode, verifyPasscode } from '../core/remoteui.js';
import { inTurn } from '../core/in-turn.js';
import { trustedDesktopSender, LOCKED_ALLOWED, securityLowering, PASSCODE_REQUIRED, lockAtLaunch, revealNeedsAuth, rendererSettings, lockedState } from './policy.js';
import { refusedLaunchSwitch } from './launch-guard.js';
import { createSecretCopy, createClipboardWatcher } from './secret-clipboard.js';
import { packagedWindowsHello, windowsUnlockMethod, verifyWindowsHello } from './windows-hello.js';
import { checkRelease, updatePage, updateSource } from './update-check.js';
import { titleBarOverlay, translucency, windowChrome } from './window-chrome.js';
import { sendAlert, validWebhookUrl } from '../core/alerts.js';
import { CLOUD_PROVIDERS, CLOUD_FIELDS, cloudSnippets, maskedForSnippets, publicCredential, endpointFor } from '../core/cloud.js';
import { agentSnippets, agentSnippet } from '../core/agents.js';
import { OAUTH_PROVIDERS, OAUTH_FIELDS, publicOAuth, oauthProvider } from '../core/oauth.js';
import { classifyKey } from '../renderer/token-kind.js';
import { translate } from '../renderer/i18n.js';
import { writeBackup, restoreBackup, defaultBackupDir, MIN_PASSPHRASE } from '../core/backup.js';
import { listModels, modelPriceNow } from '../core/models.js';
import { buildExport, encryptExport, readExport, toDotEnv, importExport, writePrivate, refuseInGitRepo, MIN_EXPORT_PASSWORD } from '../core/exporter.js';
import { buildRegister } from '../core/register.js';
import { approvalText } from '../core/approval-text.js';
import { previewRemoveAll, removeAllData, CONFIRM_PHRASE } from '../core/wipe.js';
import { installHook } from '../core/hooks.js';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import QRCode from 'qrcode';
import { baseHome, home, profileId, setActiveProfile } from '../core/paths.js';
import { createServerControl } from '../core/server-control.js';
import { createUse } from '../core/server-use.js';
import { canTestPrompt, linkFor, serverDown, uuidFromAddress } from '../core/server-link.js';
import { estimatedPrice, priceFor, useCatalog } from '../core/pricing.js';
import { createCatalog, accessibleModels, atOwnAddress } from '../core/model-catalog.js';
import { createAgentWorkspace } from './agent-workspace.js';
import { createChatgptPlan } from './chatgpt-plan.js';
import { readAttachment } from '../agent-workspace/attachments.js';
import { suggestChain } from '../renderer/chain-setup.js';
import { createThunder } from '../core/hosts/thunder.js';
import { ensureIndex, listProfiles, getProfile, createProfile, renameProfile, deleteProfile, switchProfile as recordActiveProfile, noteProfileFacts } from '../core/profiles.js';
import { scanFiles, scanUploads, publicCandidate, normalizeSecret } from '../core/importer.js';
import crypto from 'node:crypto';
import { installPipeGuards, log } from './safe-log.js';
import { userDataOverride } from './user-data.js';
import { linkFromArgs, readConnectLink, registersLinkItself } from './connect-link.js';
import { relayConfig } from './relay-config.js';
import { createRemoteAccess } from './remote-access.js';
// A closed stdout (detached launch) must never crash the app; other uncaught errors still show Electron's usual dialog.
installPipeGuards(process, (e) => { try { dialog.showErrorBox('InfinityKeys error', String(e?.stack || e)); } catch { /* app not ready */ } });
import fs from 'node:fs';

// Refuse to run with a debugger attached (before any window or key exists).
const refused = refusedLaunchSwitch(process.argv, app.isPackaged);
if (refused) { console.error(`InfinityKeys does not start with ${refused}: a debugger could read your keys.`); app.exit(1); process.exit(1); }

const scans = new Map();   // scanId -> candidates (with secrets); never sent to the renderer
const leakScans = new Map();   // scanId -> leak findings (with secrets); never sent to the renderer
let leakScanRunning = false;

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererFile = path.join(here, '..', 'renderer', 'index.html');
const rendererUrl = pathToFileURL(rendererFile).href;
let win = null;
const windowsHello = packagedWindowsHello({ platform: process.platform, packaged: app.isPackaged, resources: process.resourcesPath });
let vault;
let gateway;
let gatewayError = null;
let gatewayPortBusy = false;
let monitorRunning = false;
let chainPruned = 0;   // stale chain entries dropped at startup (shown once in the UI)
const timers = {};
const updateState = { status: 'idle', message: '' };

// Dev smoke mode and a second install ("InfinityKeys (Testing)") keep their own Electron state and single-instance
// lock, so they run beside the installed app. The folder is created first: setPath throws on a missing one.
const userDataDir = userDataOverride(process.env);
if (userDataDir) app.setPath('userData', userDataDir);
if (!app.requestSingleInstanceLock()) app.quit();

function clipboardClearMs() {
  const n = Number(vault?.getSettings()?.security?.clipboardClearSec);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(600, n) * 1000;
}
const copyThenClear = createSecretCopy({ clipboard, clearMs: clipboardClearMs });
function send(channel, payload) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); }
onCheckingChange(ids => send('keys:checking', ids));   // the window shows "Checking…" on exactly these keys
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  if (onClick) n.on('click', onClick);
  n.show();
}

const looksOAuthName = (n = '') => (/OAUTH/i.test(n) && /TOKEN|ACCESS|REFRESH/i.test(n)) || /REFRESH_TOKEN/i.test(n);

function openKeyPage(id) {
  const k = vault.listKeys().find(x => x.id === id);
  if (!k) throw new Error('Key not found');
  if (looksOAuthName(k.name)) return null;   // an OAuth token is not made on the API-keys page; the app shows where it does come from
  if (k.keyPage && /^https:\/\//.test(k.keyPage)) {
    if (process.env.INFINITYKEYS_DRY_OPEN) log(`[dry-open] ${k.keyPage}`);   // dev/testing: don't open a browser
    else shell.openExternal(k.keyPage);
  }
  return k.keyPage;
}

function focusAndSwap(id) {
  if (!win) createWindow();
  win.show(); win.focus();
  try { openKeyPage(id); } catch {}
  const sendSwap = () => send('ui:swap', id);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', sendSwap); else sendSwap();
}

const SMOKE_DIR = process.env.INFINITYKEYS_SMOKE_DIR;   // dev only: screenshot every view, then quit

async function smokeShots() {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  win.webContents.on('console-message', (...a) => {
    const e = a[0]; const level = e?.level ?? a[1]; const msg = e?.message ?? a[2];
    if (level === 'error' || level === 'warning' || level >= 2) log(`[renderer ${level}] ${msg}`);
  });
  await wait(2500);
  if (process.env.INFINITYKEYS_SMOKE_THEMES) {   // dev only: a full-window screenshot of the whole app per theme, for docs/themes/
    const js = (code) => win.webContents.executeJavaScript(code);
    const snap = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SMOKE_DIR, `${name}.png`), img.toPNG()); log(`[smoke] ${name} ${img.getSize().width}x${img.getSize().height}`); };
    const [w, h] = String(process.env.INFINITYKEYS_SMOKE_SIZE || '1440x900').split('x').map(Number);
    win.setContentSize(w || 1440, h || 900); await wait(800);
    const runs = [['system-light', 'system', 'light'], ['system-dark', 'system', 'dark'], ['dark', 'dark'], ['light', 'light'], ['steel', 'steel'], ['dark-red', 'dark-red'],
      ['modern-galaxy', 'modern-galaxy'], ['pro-terminal', 'pro-terminal'], ['colorblind', 'colorblind'],
      ['cotton-candy', 'cotton-candy'], ['lagoon', 'lagoon'], ['matcha', 'matcha'], ['blue-hour', 'blue-hour'], ['daybreak', 'daybreak'], ['graphite', 'graphite'], ['onyx', 'onyx'], ['california-coast', 'california-coast']];
    for (const [name, theme, os] of runs) {
      nativeTheme.themeSource = os || (LIGHT_THEMES.includes(theme) ? 'light' : 'dark');
      await js(`window.IKTheme.apply(${JSON.stringify({ theme })})`);
      send('ui:view', 'vault'); await wait(1400); await snap(name);
    }
    if (process.env.INFINITYKEYS_SMOKE_EXTRA) {   // also the Settings page (previews, headings) and the Leak Scan tab
      nativeTheme.themeSource = 'dark'; await js(`window.IKTheme.apply({ theme: 'dark' })`);
      send('ui:view', 'settings'); await wait(1400); await snap('extra-settings');
      await js(`document.getElementById('networkPanel')?.scrollIntoView()`); await wait(600); await snap('extra-settings-tailscale');
      await js(`document.getElementById('exportPanel')?.scrollIntoView()`); await wait(600); await snap('extra-settings-export');
      await js(`document.getElementById('profilesPanel')?.scrollIntoView()`); await wait(600); await snap('extra-settings-profiles');
      const other = listProfiles().profiles.find(p => p.id !== profileId());   // dev only: exercise a real switch (opens locked)
      if (other) { await switchToProfile(other.id); await wait(1500); await snap('extra-switched-locked'); }
      send('ui:view', 'leaks'); await wait(1200); await snap('extra-leaks');
      send('ui:view', 'monitor'); await wait(1200); await snap('extra-monitor');
      // Lock the app for real and confirm the lock veil renders the logo mark (not the old orb).
      send('ui:view', 'vault'); await wait(900);
      await js(`document.querySelector('[data-act="lockNow"]')?.click()`); await wait(900);
      const lockMark = await js(`(() => { const el = document.getElementById('lockVeil'); return !!el && !!el.querySelector('svg.ik-mark'); })()`);
      log(`[smoke] lock-mark ${lockMark}`);
      await snap('extra-lock');
    }
    app.exit(0); return;
  }
  for (const v of ['vault', 'universal', 'spend', 'agentkeys', 'leaks', 'audit', 'agents', 'settings']) {
    send('ui:view', v);
    await wait(1500);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SMOKE_DIR, `${v}.png`), img.toPNG());
    log(`[smoke] ${v} ${img.getSize().width}x${img.getSize().height}`);
  }
  const shot = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SMOKE_DIR, `${name}.png`), img.toPNG()); log(`[smoke] ${name}`); };
  send('ui:view', 'universal'); await wait(1500);
  await win.webContents.executeJavaScript(`document.getElementById('agentsPanel')?.scrollIntoView()`); await wait(700); await shot('universal-agentsPanel');
  await win.webContents.executeJavaScript(`document.querySelector('[data-act="chainPick"]')?.click()`); await wait(900); await shot('chain-picker');
  await win.webContents.executeJavaScript(`document.getElementById('modal')?.open && document.getElementById('modal').close('cancel')`); await wait(300);
  await win.webContents.executeJavaScript(`document.getElementById('routesPanel')?.scrollIntoView()`); await wait(600); await shot('routes');
  send('ui:view', 'monitor'); await wait(1200); await shot('monitor');
  win.setSize(420, 860); await wait(800);
  for (const v of ['vault', 'universal']) { send('ui:view', v); await wait(1200); await shot(`narrow-${v}`); }
  app.exit(0);
}

// ---- appearance: native light/dark, window background (no flash) and text size
function appearance() { if (dpapiRecovery) return normalizeAppearance({}); try { return normalizeAppearance({}, vault?.getSettings().appearance); } catch { return normalizeAppearance({}); } }
function windowBg() { return WINDOW_BG[effectiveTheme(appearance(), nativeTheme.shouldUseDarkColors)] || '#04050b'; }
function applyAppearanceNative() {
  const a = appearance();
  nativeTheme.themeSource = a.theme === 'system' ? 'system' : (LIGHT_THEMES.includes(a.theme) ? 'light' : 'dark');
  if (!win || win.isDestroyed()) return;
  // Pro Terminal is translucent like Terminal's Pro profile: macOS vibrancy or Windows 11 acrylic behind a see-through page. Solid #1e1e1e elsewhere or with effects off.
  const theme = effectiveTheme(a, nativeTheme.shouldUseDarkColors);
  const glass = SMOKE_DIR ? null : translucency({ platform: process.platform, release: os.release(), theme, effects: a.effects });
  const vibrant = glass === 'vibrancy';
  if (process.platform === 'win32') {
    try { win.setTitleBarOverlay(titleBarOverlay(theme)); } catch { /* the window is closing */ }
    try { win.setBackgroundMaterial(glass === 'acrylic' ? 'acrylic' : 'none'); } catch { /* older Windows */ }
  }
  try { win.setVibrancy(vibrant ? 'under-window' : null); } catch { /* older macOS */ }
  win.setBackgroundColor(glass ? '#00000000' : windowBg());
  win.webContents.setZoomFactor(FONT_SIZES[a.fontSize] || 1);
  win.webContents.executeJavaScript(`document.documentElement.dataset.vibrancy = ${JSON.stringify(glass ? 'on' : 'off')}`).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    show: !SMOKE_DIR && !(process.env.IK_UI_BACKGROUND === '1' && !app.isPackaged),
    width: 1280, height: 840, minWidth: 400, minHeight: 560, title: 'InfinityKeys',
    icon: path.join(here, '..', '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: windowBg(),
    ...windowChrome(process.platform, effectiveTheme(appearance(), nativeTheme.shouldUseDarkColors)),
    visualEffectState: 'active',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  // The desktop renderer needs no Chromium permissions; native operations use explicit main-process IPC.
  const rendererSession = win.webContents.session;
  rendererSession.setPermissionCheckHandler(() => false);
  rendererSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  win.loadFile(rendererFile);
  win.webContents.on('did-finish-load', () => { try { applyAppearanceNative(); } catch {} });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; remoteAccess.cancel(); });
}

// Windows: "System default" follows a light/dark switch, so the window buttons must too.
if (process.platform === 'win32') nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return;
  try { win.setTitleBarOverlay(titleBarOverlay(effectiveTheme(appearance(), nativeTheme.shouldUseDarkColors))); } catch { /* the window is closing */ }
});

function openView(v) {
  if (!win) createWindow();
  win.show(); win.focus();
  const go = () => send('ui:view', v);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go); else go();
}

/** Raw-secret approval gate ("ask" mode): a native dialog; no answer within the timeout = deny.
 *  A remote connection's dialog is replaceable: when a request from this computer arrives, it closes and the local one takes the window. */
const APPROVAL_TIMEOUT_MS = 60_000;
const APPROVAL_REPLACED = 'Another request on this computer replaced it.';
let approvalWindow = null;   // the open one, so that locking closes it
async function approveSecretRequest(info, { remote = false } = {}) {
  // Someone at a locked Mac must not be able to say yes.
  const whileLocked = { approved: false, reason: 'InfinityKeys is locked. Unlock it and ask again.' };
  if (locked) return { approved: false, reason: whileLocked.reason };
  const ac = approvalWindow = new AbortController();
  let replaced = false;
  if (remote) approvalLimiter.whenReplaced(() => { replaced = true; ac.abort(); });
  const timer = setTimeout(() => ac.abort(), APPROVAL_TIMEOUT_MS);
  try {
    app.focus({ steal: true });
    let realKey = null;
    try { realKey = (info.keyId || info.keyName) ? vault.getKey(info.keyId || info.keyName) : null; } catch {}
    const txt = approvalText(info, realKey, APPROVAL_TIMEOUT_MS / 1000);
    notify('InfinityKeys: approve agent request?', txt.notify.slice(0, 240));
    const opts = {
      type: 'warning', buttons: ['Deny', 'Allow once'], defaultId: 0, cancelId: 0, noLink: true, signal: ac.signal,
      title: 'InfinityKeys', message: txt.message.slice(0, 400), detail: txt.detail
    };
    const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    if (locked) return whileLocked;   // it locked while the dialog was open
    if (replaced) return { approved: false, reason: APPROVAL_REPLACED };
    if (ac.signal.aborted) return { approved: false, reason: 'timed out' };
    return r.response === 1 ? { approved: true, reason: 'approved in the app' } : { approved: false, reason: 'denied in the app' };
  } catch {
    return { approved: false, reason: replaced ? APPROVAL_REPLACED : ac.signal.aborted ? 'timed out' : 'dialog failed' };
  } finally { clearTimeout(timer); if (approvalWindow === ac) approvalWindow = null; }
}

// One tracker and one controller for the life of the app; the controller always asks for the current profile's vault.
const serverUse = createUse();
let serverControl = null;
const servers = () => (serverControl ||= createServerControl({
  getVault: () => vault, use: serverUse, notify: (title, body) => notify(title, body),
  onChange: () => send('state:changed', { what: 'keys' })
}));

/** Start, stop or snapshot in the background: the row shows progress, a failure is also notified. */
function serverAction(id, action) {
  const key = vault.getKey(id);
  if (!key?.server) throw new Error('This key is not linked to a server.');
  action().catch(e => {
    if (!vault.getKey(id)?.server?.message) vault.patchServer(id, { message: e.message });
    notify(`InfinityKeys: ${key.name}`, e.message);
    send('state:changed', { what: 'keys' });
  });
  return { started: true };
}

// Changing a link while its server is starting, stopping or being saved would lose track of it.
function whenIdle(id) {
  if (servers().busy(id)) throw new Error('Wait for this server to finish starting, stopping or saving, then try again.');
}

function linkServer(id, input) {
  const key = vault.getKey(id);
  if (!key) throw new Error('Key not found');
  whenIdle(id);
  const saved = vault.setServer(id, linkFor(key, input, vault.read().keys));
  servers().reconcile().catch(() => {});
  return saved;
}

/** The hardware of the running Thunder server behind this key's address, or null. */
async function detectServer(id, accountKeyId) {
  const account = vault.getKey(accountKeyId);
  if (account?.provider !== 'thundercompute') return null;   // never send any other key to Thunder
  const address = uuidFromAddress(vault.getKey(id)?.baseUrl);
  if (!address) return null;
  const found = (await createThunder({ token: account.secret }).list()).find(i => i.uuid === address.uuid);
  return found ? { gpuType: found.gpuType, numGpus: found.numGpus, cpuCores: found.cpuCores, diskGb: found.storage } : null;
}

onUsageRepair(r => {
  if (r.from === 'memory') return;   // nothing was lost
  notify('InfinityKeys: usage file damaged', r.from === 'copy' ? 'It was put back from a recent copy. The last few minutes of spending may be missing.' : 'There was no copy, so spending counts from zero. Check your caps and budgets.', () => openView('spend'));
});

function runReminders() {
  const s = vault.getSettings();
  const due = dueKeys(vault.read().keys, { leadDays: s.reminderLeadDays ?? 7 });
  for (const r of takeUnnotified(due)) {
    notify(`InfinityKeys: ${r.overdue ? 'overdue' : 'reminder'}`, `${reminderText(r)}. Click to open the key page and swap it.`, () => focusAndSwap(r.id));
  }
  return due;
}

const speedTests = createSpeedTests({ vault: () => vault, gateway: () => gateway, profile: () => profileId(), changed: keyId => { if (!locked) send('performance:changed', { keyId }); } });
const workflowKeys = createWorkflowKeys({ vault: () => vault, gateway: () => gateway, profile: () => profileId(), portBusy: () => gatewayPortBusy,
  requireUnlock: reason => requireUnlock(reason), copySecret: async text => { await copyThenClear(text); }, copyText: async text => { await clipboard.writeText(text); },
  audit: entry => appendAudit(entry), lastRequests,
  changed: () => send('state:changed', { what: 'workflow' }) });
const catalog = createCatalog(); useCatalog(catalog);
// UI tests stand in for OpenAI with a server on this computer. An installed app ignores this.
const testOpenAI = !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.INFINITYKEYS_TEST_OPENAI || '') ? process.env.INFINITYKEYS_TEST_OPENAI : '';
const chatgpt = createChatgptPlan({ vault: { read: () => vault.read(), mutate: fn => vault.mutate(fn) }, requireUnlock: reason => requireUnlock(reason), audit: entry => appendAudit({ agent: 'app', agentLabel: 'InfinityKeys app', ok: true, ...entry }),
  ...(testOpenAI ? { fetchImpl: (url, opts) => fetch(String(url).replace(/^https:\/\/(auth|api)\.openai\.com/, `${testOpenAI}/$1`), opts), openBrowser: url => fetch(`${testOpenAI}/browser`, { method: 'POST', body: url }) }
    : { openBrowser: url => shell.openExternal(url) }) });
let balancedOrder = () => [];   // set in registerIpc, from the same data as the Balanced category
const agentWorkspace = createAgentWorkspace({ vault: () => vault, gateway: () => gateway, profile: () => profileId(), send: e => send('agentws:event', e), requireUnlock: reason => requireUnlock(reason), audit: entry => appendAudit(entry),
  balancedOrder: () => balancedOrder(), capabilities: (provider, model, key) => (key && !atOwnAddress(key) ? null : catalog.lookup(provider, model)),
  modelsFor: async key => (await accessibleModels(key, { catalog, overrides: vault.getSettings().pricingOverrides || {} })),
  priceOf: (key, model, live) => shownPrice({ provider: key.provider, model, overrides: vault.getSettings().pricingOverrides, catalog, live, official: atOwnAddress(key) }), hidden: () => [baseHome(), app.getPath('userData')], chatgpt });
/** Everything that holds a key for a tool or an agent. Called whenever the vault, the gateway or the profile stops being this one. */
function dropLiveKeys() { agentWorkspace.stopAll(); workflowKeys.dropAll(); attachments.clear(); }
// Connections approved on this computer, answered through the InfinityKeys relay (Tools & Permissions → Remote connections).
const relay = relayConfig(process.env);
const approvalLimiter = createApprovalLimiter();   // one approval window at a time, whoever asks
const remoteAccess = createRemoteAccess({ host: relay.host, appVersion: app.getVersion(), getVault: () => vault, isLocked: () => locked, isSealed: servicesSealed, lockRevision: () => lockRevision,
  profileName: () => getProfile(profileId())?.name || profileId(), askPerson: info => approveSecretRequest(info, { remote: true }), limiter: approvalLimiter,
  audit: entry => appendAudit(entry, { remote: true }), openExternal: url => shell.openExternal(url),
  changed: () => send('state:changed', { what: 'remote' }), keysChanged: () => { updateTray(); send('state:changed', { what: 'keys' }); }, showWindow: bringForward });
const attachments = new Map();   // files chosen for the next message; the page only gets their names
/** Starts the gateway, or starts it again. One call at a time: two at once would both try to take the port. */
const startGateway = inTurn(async () => {
  dropLiveKeys();
  if (gateway?.running) await gateway.stop();
  if (servicesSealed()) return;
  remoteUi = remoteUi || createRemoteUI({ vault, gatewayInfo: () => ({ port: gateway?.port, hosts: gateway?.hosts, stats: gateway?.stats }),
    onChange: (what) => send('state:changed', { what }), isLocked: () => locked });
  gateway = createGateway({ vault, ui: remoteUi, use: serverUse, approvalLimiter });
  gateway.onEvent(e => {
    send('gateway:event', e);
    if (e.type === 'honey_triggered') {
      // A planted canary key was just used: someone found one of the honey tokens.
      appendAudit({ event: 'honey_token_triggered', agent: 'honey', agentLabel: `Honey token: ${e.label}`, ok: false, status: 401, reason: 'planted canary presented', source: e.source });
      notify('InfinityKeys: honey token used!', `"${e.label}" was just presented from ${e.source}. Someone may have found a planted key.`, () => openView('audit'));
      send('state:changed', { what: 'honey' });
    }
    if (e.type === 'all_failed' && !e.probe) { notify('InfinityKeys: every key failed', 'The universal key could not serve a request. Open InfinityKeys to fix the chain.'); alert({ event: 'all_failed', title: 'Every key in the fallback chain failed', message: `${(e.attempts || []).length} key(s) tried` }); }
    if (e.type === 'cap_reached') alert({ event: 'cap_reached', title: 'Usage cap reached', message: `${e.label}: $${Number(e.spent).toFixed(2)} of $${Number(e.cap).toFixed(2)} (${e.period})` });
    const money = (n) => `$${Number(n).toFixed(2)}`;
    if (e.type === 'cap_warning') notify('InfinityKeys: usage warning', `${e.label}: ${money(e.spent)} of the ${money(e.cap)} ${e.period} cap used.`, () => openView('spend'));
    if (e.type === 'cap_reached') notify('InfinityKeys: usage cap reached', `${e.label}: ${money(e.spent)} of ${money(e.cap)} (${e.period}). ${e.action === 'block' ? 'Paid requests are blocked.' : 'Only free-tier keys will be used.'}`, () => openView('spend'));
    if (e.type === 'budget_warning' || e.type === 'budget_reached') notify(`InfinityKeys: agent budget ${e.type === 'budget_reached' ? 'used up' : 'warning'}`, `Unique key "${e.label}": ${money(e.spent)} of ${money(e.cap)} (${e.period}).`, () => openView('agentkeys'));
    if (e.type === 'cap_reached' || e.type === 'cap_warning' || e.type === 'budget_reached') send('state:changed', { what: 'usage' });
  });
  gateway.setApprover(approveSecretRequest);
  gatewayPortBusy = false;
  try { await gateway.start(vault.getSettings().gatewayPort, { extraHosts: networkHostsToBind() }); gatewayError = null; }
  catch (e) { gatewayPortBusy = e.code === 'EADDRINUSE'; gatewayError = gatewayPortBusy ? `Port ${vault.getSettings().gatewayPort} is already in use` : e.message; }
  send('state:changed', { what: 'gateway' });
  updateTray();
});

/** Alert webhook (optional). Only names, providers and states are sent; never a secret. */
function alert(a) {
  const url = vault.getSettings().alerts?.webhookUrl;
  if (url) sendAlert(url, a).then(r => { if (!r.sent && r.reason !== 'rate limited') log(`[alert] not sent: ${r.reason}`); }).catch(() => {});
}

async function runChecks(reason = 'scheduled') {
  if (dpapiRecovery) throw new Error(DPAPI_MIGRATION_MESSAGE);
  const before = new Map(vault.read().keys.map(k => [k.id, k.status?.state]));
  const results = await checkAllKeys(vault, { onResult: r => send('keys:checked', r) });
  const broke = results.filter(r => ['invalid', 'no_credits'].includes(r.state) && before.get(r.id) !== r.state);
  if (broke.length) alert({ event: 'keys_broke', title: broke.length === 1 ? `${broke[0].name} stopped working` : `${broke.length} keys stopped working`,
    message: broke.slice(0, 10).map(b => `${b.name} (${b.provider}): ${b.state}`).join(', ') });
  if (broke.length && reason === 'scheduled') {
    notify(broke.length === 1 ? `${broke[0].name} stopped working` : `${broke.length} keys stopped working`,
      'Click to open the provider’s API-key page and swap it.', () => focusAndSwap(broke[0].id));
  }
  send('state:changed', { what: 'keys' });
  updateTray();
  return results;
}

async function doMonitor() {
  if (monitorRunning) return { ok: false, output: 'A monitor run is already in progress.' };
  monitorRunning = true; send('monitor:state', { running: true });
  try {
    const s = vault.getSettings();
    const gw = gateway?.running ? { baseUrl: `http://127.0.0.1:${gateway.port}`, key: s.universalKey } : null;
    const r = await runMonitor({ vault, choice: s.monitor, gateway: gw, onOutput: chunk => send('monitor:output', chunk) });
    if (/CRITICAL|NEEDS ATTENTION/.test(r.output)) notify('InfinityKeys monitor', `${r.agent} flagged issues with your keys.`, () => openView('monitor'));
    return r;
  } finally { monitorRunning = false; send('monitor:state', { running: false }); send('state:changed', { what: 'reports' }); }
}

async function refreshProviders() {
  const url = vault.getSettings().providersFeedUrl;
  if (!url) return { updated: false, reason: 'No feed URL configured' };
  const r = await updateProvidersFromFeed(url);
  send('state:changed', { what: 'providers' });
  return r;
}

function schedule() {
  for (const t of Object.values(timers)) clearInterval(t);
  const s = vault.getSettings();
  if (s.checkIntervalMin > 0) timers.checks = setInterval(() => runChecks().catch(() => {}), s.checkIntervalMin * 60_000);
  if (s.monitorIntervalMin > 0) timers.monitor = setInterval(() => doMonitor().catch(() => {}), s.monitorIntervalMin * 60_000);
  timers.providers = setInterval(() => refreshProviders().catch(() => {}), 24 * 3600_000);
  timers.updates = setInterval(() => checkForAppUpdates().catch(() => {}), 6 * 3600_000);
  timers.reminders = setInterval(() => { try { runReminders(); } catch {} }, 6 * 3600_000);
  timers.lock = setInterval(() => { try { autoLockTick(); } catch {} }, 20_000);
  // Linked GPU servers: stop idle ones every minute, and compare with the host's own list every five.
  timers.serverIdle = setInterval(() => servers().idleTick(), 60_000);
  timers.serverSync = setInterval(() => servers().reconcile().catch(() => {}), 5 * 60_000);
  servers().reconcile().catch(() => {});
}

// ---- app auto-update (electron-updater; works for packaged, published builds) ----
let updater = null;   // electron-updater's autoUpdater, wired up once
async function getUpdater() {
  if (updater) return updater;
  const { default: mod } = await import('electron-updater');
  const au = mod.autoUpdater;
  au.autoDownload = true;
  // Register listeners once; adding them on every check leaked a set per call.
  au.on('update-available', i => Object.assign(updateState, { status: 'downloading', version: i.version, message: `Downloading ${i.version}` }));
  au.on('update-not-available', () => { Object.assign(updateState, { status: 'current', version: undefined, message: 'You are on the latest version.' }); send('state:changed', { what: 'update' }); });
  au.on('update-downloaded', i => { Object.assign(updateState, { status: 'ready', version: i.version, message: `Version ${i.version} installs on restart.` }); send('state:changed', { what: 'update' }); });
  au.on('error', e => { Object.assign(updateState, { status: 'error', version: undefined, message: String(e?.message || e).split('\n')[0] }); send('state:changed', { what: 'update' }); });
  updater = au;
  return au;
}

/** Developer ID signed (not ad-hoc)? Unsigned builds never download or install updates. */
let signedCache = null;
function isDeveloperIdSigned() {
  if (signedCache !== null) return signedCache;
  if (process.platform !== 'darwin') return (signedCache = false);
  try {
    const bundle = path.resolve(process.execPath, '..', '..', '..');
    const r = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], { encoding: 'utf8', timeout: 5000 });
    signedCache = /Authority=Developer ID Application/.test(String(r.stderr || ''));
  } catch { signedCache = false; }
  return signedCache;
}

// Release notices: at most one automatic check a day (on by default, Settings → General turns it off).
// Reads GitHub's public latest-release metadata only; nothing about the person or their vault is sent.
let lastNoticeCheck = 0;
async function checkReleaseNotice(manual) {
  if (updateState.status === 'checking') return updateState;
  if (!manual && (vault.getSettings().updateNotices === false || Date.now() - lastNoticeCheck < 23 * 3600_000)) return updateState;
  lastNoticeCheck = Date.now();
  const before = { ...updateState };
  Object.assign(updateState, { status: 'checking', message: 'Checking for updates…', version: undefined });
  try {
    Object.assign(updateState, await checkRelease(app.getVersion(), { platform: process.platform, arch: process.arch, appImage: !!process.env.APPIMAGE }));
  } catch {
    // An automatic check that fails (offline, rate-limited) keeps what the person last saw.
    if (manual) Object.assign(updateState, { status: 'error', message: 'Unable to check for updates. Try again later.' });
    else Object.assign(updateState, before);
  }
  if (updateState.status !== before.status || updateState.version !== before.version) send('state:changed', { what: 'update' });
  return updateState;
}

const updatesFrom = () => updateSource({ packaged: app.isPackaged, platform: process.platform, windowsStore: process.windowsStore === true, signed: isDeveloperIdSigned });

async function checkForAppUpdates(manual = false) {
  const source = updatesFrom();
  if (source === 'store') return updateState;   // the Store updates this install, so GitHub is never asked
  if (source === 'dev') { Object.assign(updateState, { status: 'dev', message: 'Auto-update runs in packaged builds only (you are running from source).' }); return updateState; }
  // Windows, Linux and unsigned Mac builds can't update themselves: tell the person when a new release is out.
  if (!isDeveloperIdSigned()) return checkReleaseNotice(manual);   // unsigned builds never auto-update: notice only
  if (!vault.getSettings().autoUpdate && !manual) return updateState;
  if (updateState.status === 'checking' || updateState.status === 'downloading') return updateState;
  try {
    const au = await getUpdater();
    Object.assign(updateState, { status: 'checking', message: 'Checking for updates…' });
    await au.checkForUpdates();
  } catch (e) { Object.assign(updateState, { status: 'error', message: String(e?.message || e).split('\n')[0] }); }
  return updateState;
}

// ---- IPC ----
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      if (!trustedDesktopSender(event, win?.webContents, rendererUrl)) {
        throw new Error('Only the InfinityKeys desktop window can use this channel.');
      }
      await authorize(channel, args);
      return { ok: true, data: await fn(...args) };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}

/** Every IPC call goes through here: refused while locked (except a few reads), and security-lowering changes need a fresh check. */
const DPAPI_RECOVERY_ALLOWED = new Set(['state:get', 'profiles:list', 'profiles:switch', 'providers:list', 'appearance:get']);
async function authorize(channel, args) {
  if (dpapiRecovery) {
    if (!DPAPI_RECOVERY_ALLOWED.has(channel)) throw new Error(DPAPI_MIGRATION_MESSAGE);
    return;
  }
  if (locked && !LOCKED_ALLOWED.has(channel)) throw new Error('InfinityKeys is locked. Unlock it first.');
  if (sealed()) return;   // vault key not available yet; only LOCKED_ALLOWED channels get here and none lower security
  const why = securityLowering(channel, args, vault.getSettings());
  if (why) await forceAuth(why);
}

/** A passphrase-protected profile whose data key isn't unlocked yet: the vault can't be read at all. */
function sealed() { try { return !keyAvailable() && keyProtection() === 'passphrase'; } catch { return false; } }   // cheap check first: an unlocked key means not sealed

let dpapiRecovery = false;
function servicesSealed() { return dpapiRecovery || sealed(); }

// Explicitly try legacy migration before reading settings or starting any key-consuming services.
// If Windows refused the verified replacement, keep the app in recovery until a fresh profile open.
function initializeVault() {
  const next = new Vault();
  dpapiRecovery = false;
  try {
    if (keystoreMode() === 'dpapi' && keyProtection() === 'file') {
      getDataKey({ allowCreate: false });
    }
    return next.init();
  } catch (e) {
    if (e.code !== DPAPI_MIGRATION_REQUIRED) throw e;
    dpapiRecovery = true;
    return next;
  }
}

/** Use the native authenticator for sensitive changes, otherwise the app passcode. */
async function forceAuth(reason, { ignoreFresh = false } = {}) {
  if (!ignoreFresh && authFresh()) return;
  if (await confirmForSensitiveAction(reason)) return;
  if (vault.getSettings().security?.appPass?.hash) throw new Error(PASSCODE_REQUIRED);
  throw new Error(`To ${reason}, first set an app passcode in Settings → Security.`);
}

let modelCaptionBusy = false;

async function pickAndCaptionLocalImage(model, locale) {
  if (modelCaptionBusy) throw new Error('Image captioning is already running.');
  const { validLocalModelName } = await import('../core/local-models.js');
  const { captionLocalImageFile } = await import('../core/local-caption-workflow.js');
  if (!validLocalModelName(model)) throw new Error('Choose an exact installed vision model.');
  const activeProfile = profileId();
  const ensureActive = () => {
    if (locked || profileId() !== activeProfile) throw new Error('Unlock the same profile and try again.');
  };
  ensureActive();
  modelCaptionBusy = true;
  try {
    const selection = await dialog.showOpenDialog(win, {
      title: translate(locale, 'Choose a PNG or JPEG for local captioning'), properties: ['openFile'],
      filters: [{ name: translate(locale, 'Still images'), extensions: ['png', 'jpg', 'jpeg'] }]
    });
    if (selection.canceled || selection.filePaths.length !== 1) return null;
    ensureActive();
    const current = vault.read();
    const secrets = vaultSecrets(current);
    const result = await captionLocalImageFile(selection.filePaths[0], {
      model, guardrails: current.settings.guardrails, secrets, ensureActive
    });
    ensureActive();
    return { model: result.model, text: result.caption };
  } finally { modelCaptionBusy = false; }
}

function registerIpc() {
  handle('local-models:list', async () => {
    const { listLocalModels } = await import('../core/local-models.js');
    const result = await listLocalModels();
    return { models: result.map(entry => ({
      name: entry.name, size: entry.sizeBytes, capabilities: [entry.vision && 'vision', entry.tools && 'tools'].filter(Boolean)
    })), truncated: result.truncated === true };
  });
  handle('local-models:caption', pickAndCaptionLocalImage);
  handle('state:get', () => {
    const who = () => ({
      version: app.getVersion(), update: updateState, updateFrom: updatesFrom(), platform: process.platform,
      profile: { id: profileId(), name: getProfile(profileId())?.name || profileId() },
      profiles: listProfiles().profiles.map(p => ({ id: p.id, name: p.name, hasPasscode: !!p.hasPasscode, keyCount: p.keyCount })),
      touchIdAvailable: !!systemPreferences.canPromptTouchID?.(), windowsHelloIncluded: !!windowsHello, signedBuild: app.isPackaged ? isDeveloperIdSigned() : false
    });
    if (dpapiRecovery) return { ...lockedState({ ...who(), keyProtection: 'file' }), dpapiRecovery: true };
    // A sealed (passphrase-wrapped, not-yet-unlocked) profile can't read the vault at all.
    if (sealed()) return { ...lockedState({ ...who(), unlockWith: 'passphrase', keyProtection: 'passphrase' }), sealed: true };
    // Locked: only what the lock screen needs. No key names, health, paths or settings.
    if (locked) return lockedState({ ...who(), unlockWith: unlockMethod(), keyProtection: keyProtection(), gateway: { running: !!gateway?.running, port: gateway?.port } });
    const data = vault.read();
    const s = data.settings;
    return {
      ...who(), locked: false, unlockWith: unlockMethod(s.security || {}), keyProtection: keyProtection(), home: home(),
      oauthTokenCount: data.oauthTokens.length,   // how many, for the Tokens tab; the tokens stay behind oauth:list
      keys: vault.listKeys(data), chain: vault.getChain(data), universals: vault.listUniversals(data), chainPruned,
      settings: rendererSettings({ ...s, secretAccess: secretAccessMode(s), agentWriteAccess: agentWriteAccessMode(s) }),
      health: healthReport(vault, data), checking: checkingIds(),
      gateway: { running: !!gateway?.running, port: gateway?.port ?? s.gatewayPort, error: gatewayError, stats: gateway?.stats, resilience: gateway?.resilience?.() || { circuits: [], lockouts: [] } },
      network: { enabled: !!s.network?.enabled, bound: gateway?.hosts || [] }
    };
  });
  handle('keys:detect', secret => detectProvider(secret));
  // The Add key form calls this as you type. With the name and the picked provider it also says whether the value is a
  // TOKEN (OAuth, bot, cloud setting) rather than an API key, by the same rules as a stored key.
  handle('keys:normalize', input => {
    const { secret, name = '', provider: picked = '' } = typeof input === 'object' && input ? input : { secret: input };
    const n = normalizeSecret(secret);
    const provider = detectProvider(n.value);
    const tok = n.value ? classifyKey({ name: String(name).trim() || n.varName, provider: provider || picked || 'custom', secret: n.value }) : null;
    return { ...n, provider, token: tok ? { provider: tok.provider, providerName: oauthProvider(tok.provider).name, field: tok.field } : null };
  });
  handle('import:scan', async files => {
    const candidates = await scanUploads(files, vault);
    const scanId = crypto.randomUUID();
    scans.set(scanId, candidates);
    setTimeout(() => scans.delete(scanId), 30 * 60_000);
    return { scanId, candidates: candidates.map(c => (c.skipped ? c : publicCandidate(c))) };
  });
  handle('import:commit', ({ scanId, items, addToChain }) => {
    const candidates = scans.get(scanId);
    if (!candidates) throw new Error('This scan expired. Drop the files again.');
    const added = []; const errors = [];
    for (const it of items) {
      const c = candidates.find(x => x.id === it.id && !x.skipped);
      if (!c) continue;
      if (c.kind === 'cloud') {
        try { vault.addCredential({ provider: c.provider, name: it.name || c.name, fields: c.cloud, notes: (it.notes != null && String(it.notes).trim()) ? String(it.notes).slice(0, 2000) : `Imported from ${c.source.file}` }); added.push({ cloud: true }); }
        catch (e) { errors.push(`${it.name || c.name}: ${e.message}`); }
        continue;
      }
      if (c.kind === 'oauth') {
        try { vault.addOAuthToken({ provider: c.oauthProvider, name: it.name || c.name, fields: { [c.oauthField || 'accessToken']: c.value }, notes: (it.notes != null && String(it.notes).trim()) ? String(it.notes).slice(0, 2000) : `Imported from ${c.source.file}` }); added.push({ cloud: true, oauth: true }); }
        catch (e) { errors.push(`${it.name || c.name}: ${e.message}`); }
        continue;
      }
      try {
        const provider = it.provider || c.provider;
        const changedToBundled = !!it.provider && it.provider !== c.provider && isBundledTrustedProvider(it.provider);
        const explicitlyConfirmed = it.destinationConfirmed === true && isBundledTrustedProvider(provider);
        const destinationConfirmed = changedToBundled || explicitlyConfirmed;
        const destinationSource = !destinationConfirmed ? 'inferred' : changedToBundled ? 'bundled' : 'user';
        const k = vault.addKey({ name: it.name || c.name, provider, secret: c.value, tags: ['imported'],
          notes: (it.notes != null && String(it.notes).trim()) ? String(it.notes).slice(0, 2000) : `Imported from ${c.source.file} (${typeof c.source.line === 'number' ? `line ${c.source.line}` : c.source.line})${c.fixes.length ? `; fixed: ${c.fixes.join(', ')}` : ''}`,
          destinationConfirmed, destinationSource });
        added.push(k);
        if (addToChain && loadProviders().providers.find(p => p.id === k.provider)?.openaiBaseUrl) {
          vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
        }
      } catch (e) { errors.push(`${it.name || c.name}: ${e.message}`); }
    }
    scans.delete(scanId);
    Promise.all(added.filter(k => !k.cloud).map(k => checkOne(vault, k.id).then(r => send('keys:checked', r)).catch(() => {})))
      .then(() => send('state:changed', { what: 'keys' }));
    return { added: added.length, errors };
  });
  handle('keys:add', async ({ addToChain, model, asKey = false, ...input }) => {
    input.secret = normalizeSecret(input.secret).value;
    // A token is never an API key: it goes to the Tokens section, unchecked and unchained, unless the user says it is a key.
    const tok = asKey ? null : classifyKey({ name: input.name, provider: input.provider || 'custom', secret: input.secret });
    if (asKey) input.isApiKey = true;
    if (tok) return { ...vault.addOAuthToken({ provider: tok.provider, name: input.name, fields: { [tok.field]: input.secret }, notes: input.notes || '' }), savedAsToken: true };
    if (!input.provider) throw new Error('Choose a provider first: the key is sent there to be checked.');
    if (input.destinationConfirmed === undefined) {
      input.destinationConfirmed = isBundledTrustedProvider(input.provider);
      input.destinationSource = input.destinationConfirmed ? 'bundled' : 'user';
    }
    const k = vault.addKey(input);
    if (addToChain) vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: model || '' }); });
    checkOne(vault, k.id).then(r => { send('keys:checked', r); send('state:changed', { what: 'keys' }); }).catch(() => {});
    return k;
  });
  handle('keys:update', (id, patch) => vault.updateKey(id, patch));
  handle('keys:openKeyPage', id => openKeyPage(id));
  handle('keys:replace', async (id, raw) => {
    const n = normalizeSecret(raw);
    if (n.placeholder || !n.value) throw new Error('That does not look like a real key.');
    if (vault.getKey(id)?.secret === n.value) throw new Error('That is the same key that is already stored.');
    vault.updateKey(id, { secret: n.value });
    const status = await checkOne(vault, id);
    send('state:changed', { what: 'keys' });
    return { status, fixes: n.fixes };
  });
  // While the swap dialog is open: offer a freshly copied key from the clipboard.
  handle('clipboard:peekKey', async id => {
    const k = vault.getKey(id);
    const n = normalizeSecret(String(await clipboard.readText() ?? '').slice(0, 4096));
    if (!k || n.placeholder || n.value.length < 16 || n.value === k.secret || /\s/.test(n.value)) return null;
    const found = detectProvider(n.value);
    // A Workers AI token has the same prefix as any Cloudflare token. A Global API Key (cfk_) never fits there.
    const provider = found === 'cloudflare-api' && k.provider === 'cloudflare' && !/^cfk_/.test(n.value) ? 'cloudflare' : found;
    if (provider && provider !== k.provider) return null;            // someone else's key
    if (!provider && !(n.fixes.length === 0 && n.value.length >= 24)) return null;
    return { value: n.value, fixes: n.fixes, masked: `${n.value.slice(0, 6)}…${n.value.slice(-4)}` };
  });
  handle('keys:remove', id => { const gone = vault.removeKey(id); readSamples(vault.read().keys); return gone; });   // its response times go too
  handle('keys:copy', async id => {
    const k = vault.getKey(id); if (!k) throw new Error('Key not found');
    await requireUnlock(`copy ${k.name}`);
    await copyThenClear(k.secret);
    return true;
  });
  handle('keys:reveal', async id => { const k = vault.getKey(id); if (!k) return null; await requireUnlock(`show ${k.name}`); return k.secret; });
  handle('keys:history', id => vault.keyHistory(id));
  handle('keys:clearHistory', async id => {
    const k = vault.getKey(id); if (!k) throw new Error('Key not found');
    await requireUnlock(`delete the earlier versions of ${k.name}`);
    const removed = vault.clearKeyHistory(id);
    appendAudit({ event: 'key_history_deleted', agent: 'app', agentLabel: 'InfinityKeys app', keyId: k.id, keyName: k.name, ok: true, count: removed });
    return removed;
  });
  handle('keys:restore', async (id, at) => {
    const k = vault.getKey(id); if (!k) throw new Error('Key not found');
    await requireUnlock(`restore an earlier version of ${k.name}`);
    return vault.restoreKeyVersion(id, at);
  });
  handle('keys:check', id => checkOne(vault, id));
  handle('keys:checkAll', () => runChecks('manual'));
  handle('servers:link', (id, input) => linkServer(id, input || {}));
  handle('servers:unlink', id => { whenIdle(id); return vault.setServer(id, null); });
  handle('servers:detect', (id, accountKeyId) => detectServer(id, accountKeyId));
  handle('servers:busy', id => serverUse.inFlight(id) > 0);
  handle('servers:start', (id, anyway) => serverAction(id, () => servers().start(id, { anyway: anyway === true })));
  handle('servers:stop', id => serverAction(id, () => servers().stop(id)));
  handle('servers:snapshot', id => serverAction(id, () => servers().saveSnapshot(id)));
  // The chain is built only from saved keys: pick a provider's key(s), reorder, set a model, remove.
  handle('appearance:get', () => appearance());
  handle('appearance:set', patch => {
    const next = normalizeAppearance(patch || {}, vault.getSettings().appearance);
    vault.setAppearance(next);
    applyAppearanceNative();
    return next;
  });
  handle('hosted:catalog', async () => {
    const { listHostedFreeCandidates } = await import('../core/hosted-workflow.js');
    return Promise.all(['nous', 'openrouter'].map(provider => listHostedFreeCandidates(provider)));
  });
  handle('models:openrouterFree', async () => {
    const { listOpenRouterFreeModels } = await import('../core/hosted-workflow.js');
    return listOpenRouterFreeModels();
  });
  // `slot` is the universal key (1, 2 or 3) whose fallback chain is meant; 1 when left out.
  // Desktop-only context for guided setup. No catalog lookup or provider call.
  const setupOptions = slot => {
    const snapshot = vault.read();
    const byId = new Map(snapshot.keys.map(k => [k.id, k]));
    const groups = vault.chainOptions(slot ?? 1, snapshot);
    const samples = readSamples(snapshot.keys);
    for (const g of groups) for (const k of g.keys) {
      k.price = estimatedPrice(g.provider, k.model, snapshot.settings.pricingOverrides);
      // A provider's free allowance alone says nothing about the account's remaining quota.
      k.zeroPrice = !!k.model && k.free && ['free model', 'override'].includes(k.price?.source);
      k.offline = serverDown(byId.get(k.id));
      const seen = k.model ? performanceByModel(samples, k.id).find(x => x.model === k.model) : null;
      if (seen) k.perf = { passive: seen.passive, benchmark: seen.benchmark };   // figures only, for the proposal
    }
    return groups;
  };
  handle('chain:options', setupOptions);
  balancedOrder = () => suggestChain(setupOptions(1), 'easy').filter(k => k.inChain).map(k => k.id);
  handle('chain:add', ({ keyIds, model, slot } = {}) => { const n = vault.addToChain(Array.isArray(keyIds) ? keyIds.map(String) : [], model, slot ?? 1); updateTray(); return n; });
  handle('chain:order', ({ keyIds, slot, freeOnly } = {}) => {
    const ids = Array.isArray(keyIds) ? keyIds.map(String) : [];
    if (freeOnly) {
      const allowed = new Set(setupOptions(slot).flatMap(g => g.keys.filter(k => k.zeroPrice).map(k => k.id)));
      if (ids.some(id => !allowed.has(id))) throw new Error('Prices changed. Review the free models again.');
    }
    const n = vault.setChainOrder(ids, slot ?? 1); updateTray(); return n;
  });
  handle('chain:remove', what => (what && typeof what === 'object' ? vault.removeFromChain(String(what.keyId), what.slot ?? 1) : vault.removeFromChain(String(what))));
  handle('chain:move', ({ keyId, to, slot } = {}) => vault.moveInChain(String(keyId), Number(to), slot ?? 1));
  handle('chain:model', ({ keyId, model, slot } = {}) => vault.setChainModel(String(keyId), model, slot ?? 1));
  handle('chain:dismissPruned', () => { chainPruned = 0; return true; });
  handle('settings:update', async patch => {
    const prev = vault.getSettings();
    const allowed = ['gatewayPort', 'checkIntervalMin', 'monitorIntervalMin', 'providersFeedUrl', 'autoUpdate', 'updateNotices', 'secretAccess', 'agentWriteAccess', 'reminderLeadDays', 'pricingOverrides', 'agentServerControl', 'zaiMcpKeyId'];
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k)));
    if (clean.zaiMcpKeyId !== undefined) {
      const id = String(clean.zaiMcpKeyId || '');
      if (id && !vault.read().keys.some(k => k.id === id && k.provider === 'zhipu' && (k.lifecycle || 'active') === 'active'))
        throw new Error('Choose an active Z.ai (Zhipu) key from the vault.');
      await requireUnlock('configure the Z.ai MCP key');
      clean.zaiMcpKeyId = id;
    }
    if (clean.secretAccess !== undefined && !SECRET_ACCESS_MODES.includes(clean.secretAccess)) throw new Error('Unknown secret access mode');
    if (clean.updateNotices !== undefined) clean.updateNotices = clean.updateNotices === true;
    if (clean.reminderLeadDays !== undefined) clean.reminderLeadDays = Math.max(0, Math.min(365, Number(clean.reminderLeadDays) || 0));
    if (clean.pricingOverrides !== undefined) {
      const po = clean.pricingOverrides;
      if (!po || typeof po !== 'object' || Array.isArray(po)) throw new Error('Price overrides must be a JSON object');
      for (const [k, v] of Object.entries(po)) if (!v || typeof v !== 'object' || !(Number(v.in) >= 0) || !(Number(v.out) >= 0)) throw new Error(`Price for "${k}" needs numeric "in" and "out"`);
    }
    const s = vault.updateSettings(clean);
    if (s.gatewayPort !== prev.gatewayPort) await startGateway();
    schedule();
    return true;
  });
  // Provider circuit breaker + model lockout (src/core/breaker.js): the app can clear them by hand.
  handle('gateway:resilience', () => gateway?.resilience?.() || { circuits: [], lockouts: [] });
  handle('gateway:resetResilience', (what = {}) => {
    const w = what && typeof what === 'object' ? { circuit: typeof what.circuit === 'string' ? what.circuit : undefined,
      keyId: typeof what.keyId === 'string' ? what.keyId : undefined, model: typeof what.model === 'string' ? what.model : undefined } : {};
    gateway?.resetResilience?.(w);
    return gateway?.resilience?.() || { circuits: [], lockouts: [] };
  });
  handle('settings:rotateUniversal', slot => vault.rotateUniversalKey(slot ?? 1));
  handle('universal:rename', ({ slot, name } = {}) => vault.renameUniversal(slot, name));

  // ---- spend & caps
  handle('usage:summary', period => {
    const d = vault.read();
    return { summary: usageSummary(period || 'today'), caps: capStatus(d.settings.caps), capsConfig: d.settings.caps,
      keyNames: Object.fromEntries(d.keys.map(k => [k.id, k.name])),
      agentNames: { 'agent-workspace': 'Agent Workspace', ...universalNames(d), ...Object.fromEntries(d.scopedKeys.map(x => [x.id, x.label])) } };
  });
  handle('caps:set', caps => {
    const num = (v) => Math.max(0, Number(v) || 0);
    const perKey = {};
    for (const [id, c] of Object.entries(caps?.perKey || {})) { if (num(c?.dailyUsd) || num(c?.monthlyUsd)) perKey[id] = { dailyUsd: num(c.dailyUsd), monthlyUsd: num(c.monthlyUsd) }; }
    const clean = { dailyUsd: num(caps?.dailyUsd), monthlyUsd: num(caps?.monthlyUsd), warnAtPct: Math.min(100, Math.max(1, Number(caps?.warnAtPct) || 80)),
      action: caps?.action === 'block' ? 'block' : 'fallback', perKey };
    vault.updateSettings({ caps: clean });
    return clean;
  });

  // ---- scoped keys
  handle('scoped:list', () => {
    const now = Date.now();
    return vault.listScopedKeys().map(x => {
      const per = x.budgetPeriod === 'total' ? 'all' : x.budgetPeriod === 'daily' ? 'today' : 'month';
      return { ...x, spentUsd: usageSummary(per).byAgent[x.id]?.cost || 0,
        state: x.revokedAt ? 'revoked' : x.expiresAt && Date.parse(x.expiresAt) <= now ? 'expired' : 'active' };
    });
  });
  handle('scoped:create', input => {
    const r = vault.createScopedKey(input);
    appendAudit({ event: 'scoped_key_created', agent: 'app', agentLabel: 'InfinityKeys app', scopedKeyId: r.scoped.id, label: r.scoped.label, ok: true });
    return r;   // the plaintext key is shown once in the app, then forgotten
  });
  handle('scoped:revoke', id => {
    const r = vault.revokeScopedKey(id);
    appendAudit({ event: 'scoped_key_revoked', agent: 'app', agentLabel: 'InfinityKeys app', scopedKeyId: r.id, label: r.label, ok: true });
    return r;
  });
  // Team members: unique keys with kind 'member' — one per person, used over Tailscale with the
  // same budget/expiry/model enforcement as agent keys, and every request in the audit trail.
  handle('team:list', () => {
    const now = Date.now();
    return vault.listScopedKeys().filter(x => x.kind === 'member').map(x => {
      const per = x.budgetPeriod === 'total' ? 'all' : x.budgetPeriod === 'daily' ? 'today' : 'month';
      return { ...x, spentUsd: usageSummary(per).byAgent[x.id]?.cost || 0,
        state: x.revokedAt ? 'revoked' : x.expiresAt && Date.parse(x.expiresAt) <= now ? 'expired' : 'active' };
    });
  });
  // Everything with its own unique key in one list: connected agents and workflow tools, other unique keys, and people.
  handle('members:list', () => {
    const { running, baseUrl, tools, connections } = workflowKeys.list(), data = vault.read();
    const live = data.scopedKeys.filter(s => !s.revokedAt).map(s => s.id);
    return { running, baseUrl, connections, tools: tools.map(({ id, name, kind, needs, docs }) => ({ id, name, kind, needs, docs })), platforms: PLATFORM_RESEARCH,
      ...listMembers({ data, connections, tools, last: lastRequests(live), today: usageSummary('today'), month: usageSummary('month'), all: usageSummary('all') }) };
  });
  handle('members:limits', ({ keyId, limits } = {}) => {
    const r = vault.updateScopedKey(keyId, limits);
    appendAudit({ event: 'scoped_key_changed', agent: 'app', agentLabel: 'InfinityKeys app', scopedKeyId: r.id, label: r.label, ok: true });
    return r;
  });
  // Honey tokens: canary keys for catching leaks (Leak Scan tab manages them).
  handle('honey:list', () => vault.listHoneyTokens());
  handle('honey:add', input => {
    const r = vault.addHoneyToken(input || {});
    appendAudit({ event: 'honey_token_created', agent: 'app', agentLabel: 'InfinityKeys app', label: r.honey.label, ok: true });
    return r;   // plaintext token shown once, then only the hash stays on disk
  });
  handle('honey:remove', id => {
    const list = vault.listHoneyTokens();
    const t = list.find(x => x.id === id);
    vault.removeHoneyToken(id);
    appendAudit({ event: 'honey_token_removed', agent: 'app', agentLabel: 'InfinityKeys app', label: t?.label || id, ok: true });
    return true;
  });

  // ---- leak scanner (read-only; never edits files)
  handle('leaks:defaults', () => ({ roots: editableRoots(vault.getSettings().leakScan), includeICloud: !!vault.getSettings().leakScan?.includeICloud }));
  handle('leaks:scan', async ({ roots, includeGitHistory, maxCommits, includeICloud } = {}) => {
    if (leakScanRunning) throw new Error('A scan is already running');
    // Remember the folders you chose (beyond ~/Projects) as your own defaults.
    const scope = scanScope({ roots, includeICloud }, vault.getSettings().leakScan);
    vault.updateSettings({ leakScan: scope.save });
    leakScanRunning = true;
    try {
      const owner = win, id = profileId(), revision = lockRevision;
      const r = await scanForLeaks({ roots: scope.roots, includeGitHistory: !!includeGitHistory, maxCommits: Number(maxCommits) || 300, vault });
      assertSameUnlockedContext(owner, id, revision);
      const scanId = crypto.randomUUID();
      leakScans.set(scanId, r.findings);
      setTimeout(() => leakScans.delete(scanId), 30 * 60_000);
      return { scanId, stats: r.stats, findings: r.findings.map(publicFinding) };
    } finally { leakScanRunning = false; }
  });
  handle('leaks:import', ({ scanId, ids, addToChain }) => {
    const findings = leakScans.get(scanId);
    if (!findings) throw new Error('This scan expired. Run it again.');
    const providers = loadProviders().providers;
    const { added, ...result } = importFindings(vault, findings, ids, { addToChain,
      nameFor: (p) => providers.find(x => x.id === p)?.name || p, canChain: (p) => !!providers.find(x => x.id === p)?.openaiBaseUrl });
    Promise.all(added.map(k => checkOne(vault, k.id).then(r => send('keys:checked', r)).catch(() => {}))).then(() => send('state:changed', { what: 'keys' }));
    // added and errors are what the current window reads; the per-finding lists let it mark only what succeeded.
    return { added: added.length, errors: result.failed.map(f => f.error), ...result };
  });
  handle('leaks:reveal', file => { if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Bad path'); shell.showItemInFolder(file); return true; });

  // ---- reminders, routing, cache, audit
  handle('reminders:list', () => dueKeys(vault.read().keys, { leadDays: vault.getSettings().reminderLeadDays ?? 7 }));
  handle('routes:get', () => { const d = vault.read(); return previewRoutes(d, d.settings.pricingOverrides); });
  handle('routes:set', ({ alias, entries: picked } = {}) => {
    if (!ALIASES.includes(alias)) throw new Error('Unknown alias');
    const routes = { ...(vault.getSettings().routes || {}) };
    const entries = cleanRouteEntries(picked, vault.read().keys, alias);   // only providers that have saved keys
    if (entries.length) routes[alias] = entries; else delete routes[alias];
    vault.updateSettings({ routes });
    const d = vault.read();
    return previewRoutes(d, d.settings.pricingOverrides);
  });
  // Combos: named model lists sent as the "model", each with a routing strategy (src/core/combos.js).
  const comboView = () => ({ combos: previewCombos(vault.read()), strategies: STRATEGIES });
  handle('combos:get', () => comboView());
  handle('combos:save', ({ combo, previousName } = {}) => {
    const next = upsertCombo(vault.getSettings().combos, combo, vault.read().keys, typeof previousName === 'string' ? previousName : '');
    vault.updateSettings({ combos: next });
    return comboView();
  });
  handle('combos:delete', name => {
    vault.updateSettings({ combos: removeCombo(vault.getSettings().combos, String(name || '')) });
    return comboView();
  });
  handle('cache:stats', () => ({ settings: vault.getSettings().cache, stats: cacheStats() }));
  handle('cache:set', ({ enabled, ttlSeconds, maxMb }) => {
    const next = { enabled: !!enabled, ttlSeconds: Math.min(30 * 86400, Math.max(10, Number(ttlSeconds) || 3600)), maxMb: Math.min(2048, Math.max(1, Number(maxMb) || 50)) };
    vault.updateSettings({ cache: next });
    return next;
  });
  handle('cache:clear', () => cacheClear({ resetStats: true }));
  handle('guardrails:get', () => guardrailSettings(vault.getSettings().guardrails));
  handle('guardrails:set', (patch = {}) => {
    const cur = guardrailSettings(vault.getSettings().guardrails);
    const next = { ...cur };
    for (const k of GUARD_KINDS) {
      if (patch[k] === undefined) continue;
      if (!GUARD_MODES[k].includes(patch[k])) throw new Error(`Unknown guardrail mode for ${k}`);
      next[k] = patch[k];
    }
    vault.updateSettings({ guardrails: next });
    return next;
  });
  handle('audit:search', filters => searchAudit(filters || {}));
  handle('writeGrants:list', () => vault.listWriteGrants());
  handle('writeGrants:create', async input => { await requireUnlock('grant scoped expiring write access'); return vault.createWriteGrant(input || {}); });
  handle('writeGrants:revoke', async id => { await requireUnlock('revoke scoped write access'); return vault.revokeWriteGrant(String(id || '')); });
  handle('keys:confirmDestination', async id => { await requireUnlock('confirm a key destination'); return vault.confirmKeyDestination(String(id || '')); });
  handle('migration:status', () => {
    const usage = gateway?.legacyUniversalUsage?.() || { retirementDate: UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, warning: universalKeyMigrationNotice(), affectedIntegrations: [] };
    const guides = ['claude', 'codex', 'opencode', 'hermes', 'dsh'].map(tool => ({
      tool, name: TOOLS[tool].name, migrateCommand: 'infinitykeys configure ' + tool, runCommand: 'infinitykeys run ' + tool
    }));
    return { retirementDate: usage.retirementDate, warning: usage.warning, internalUniversalKeyRetained: true, affectedIntegrations: usage.affectedIntegrations || [], guides };
  });
  handle('migration:copyCommand', async tool => {
    if (!['claude', 'codex', 'opencode', 'hermes', 'dsh'].includes(tool)) throw new Error('Unknown migration tool');
    await clipboard.writeText(`infinitykeys configure ${tool}`);
    return true;
  });
  handle('universal:copy', async slot => { await requireUnlock('copy the universal key'); await copyThenClear(vault.universalSecret(slot ?? 1)); return true; });
  handle('diagnostics:get', () => {
    const s = vault.getSettings();
    const log = readGatewayLog(30).map(({ at, type, key, provider, status, path: p }) => ({ at, type, key, provider, status, path: p }));
    return {
      health: healthReport(vault),
      gateway: { running: !!gateway?.running, port: s.gatewayPort, error: gatewayError },
      keystore: keystoreMode(),
      clipboardClearSec: s.security?.clipboardClearSec ?? 30,
      webhook: s.alerts?.webhookUrl ? 'set' : '',
      usage: usageSummary('today'),
      log
    };
  });
  handle('universal:reveal', async slot => { await requireUnlock('show the universal key'); return vault.universalSecret(slot ?? 1); });
  handle('providers:list', () => loadProviders());
  handle('storage:list', () => loadStorage());
  handle('providers:update', () => refreshProviders());
  handle('providers:pending', () => pendingFeedDestinations());
  handle('providers:confirm', async input => { const id = typeof input === 'string' ? input : input?.id; const pin = input && typeof input === 'object' ? input.pin : undefined; await requireUnlock('confirm a new provider destination'); return confirmFeedDestination(String(id || ''), pin ? String(pin) : undefined); });
  handle('gateway:log', limit => readGatewayLog(limit || 100));
  handle('gateway:checkClient', async slot => {
    const owner = win, id = profileId(), revision = lockRevision, current = gateway;
    assertSameUnlockedContext(owner, id, revision);
    const result = await checkClientConnection({ gateway: current, data: vault.read(), slot: slot ?? 1, portBusy: gatewayPortBusy });
    assertSameUnlockedContext(owner, id, revision);
    if (gateway !== current) return { status: 'restarted' };
    return result;
  });
  const testKeyPrompt = async (keyId, model, options) => {
    const owner = win, id = profileId(), revision = lockRevision, current = gateway;
    assertSameUnlockedContext(owner, id, revision);
    if (!current?.running) return testPromptFailure({ gatewayStatus: gatewayPortBusy ? 'port_in_use' : 'stopped' });
    const result = await current.testPrompt(String(keyId || ''), String(model || ''), options);
    assertSameUnlockedContext(owner, id, revision);
    if (gateway !== current) return testPromptFailure({ gatewayStatus: 'unreachable' });
    if (result.reply !== undefined) return result;
    if (result.timedOut) return { code: 'timeout', message: 'No reply in time.' };
    if (result.reason === 'infinitykeys_auth') return { code: 'gateway_auth', message: 'The gateway key changed. Send the test again.' };
    if (result.reason === 'infinitykeys_test_expired') return { code: 'expired', message: 'The test request expired. Send the test again.' };
    if (result.reason === 'infinitykeys_cap') return { code: 'cap', message: 'The usage cap prevents this test. Review your Usage limits before trying again.' };
    if (result.notValidated) return { code: 'not_valid', message: 'Check this key and wait for a valid result before testing.' };
    return testPromptFailure({ ...result, modelUnavailable: result.modelUnavailable || result.reason === 'model_unavailable', status: result.reason === 'out_of_credits' ? 402 : result.status });
  };
  handle('agents:testPrompt', ({ keyId, model } = {}) => testKeyPrompt(keyId, model));
  // One quiz request to one key, for the fallback setup. Only the time and the score go back to the window.
  const quizKey = async ({ keyId, slot, model, freeOnly }, deadline) => {
    const left = () => Math.max(1, deadline - Date.now());
    const id = String(keyId || '');
    const find = () => {
      const key = setupOptions(slot).flatMap(g => g.keys).find(k => k.id === id);
      if ((freeOnly && !key?.zeroPrice) || (model !== undefined && key?.model !== model)) {
        throw new Error('The model or price changed. Review the selection again.');
      }
      return key;
    };
    let key = find();
    if (!key) throw new Error('That key can\'t be used in the chain.');
    if (!key.model) return { code: 'no_model', message: 'No model is set for this key.' };
    if (serverDown(vault.getKey(id))) return testPromptFailure({ reason: 'infinitykeys_server_stopped' });   // a test never starts a rented server
    if (key.state !== 'valid') { await checkOne(vault, id); key = find(); }   // the free check first: only a working key is sent the quiz
    if (Date.now() >= deadline) return { code: 'timeout', message: 'No reply in time.' };
    if (!key || !canTestPrompt(vault.getKey(id))) return { code: 'not_valid', message: 'This key did not pass its check.' };
    const secret = vault.getKey(id);
    const [result, live] = await Promise.all([
      testKeyPrompt(id, key.model, { prompt: QUIZ_PROMPT, maxTokens: QUIZ_MAX_TOKENS, timeoutMs: left() }),
      key.free ? null : modelPriceNow(secret, key.model, { timeoutMs: Math.min(10_000, left()) }).catch(() => null)
    ]);
    if (result.reply === undefined) return result;
    const score = gradeQuiz(result.reply);
    if (score === null) return { code: 'no_answer', message: 'It replied, but without answers that can be graded.' };
    // What the quiz cost: the tokens this key really used, at the provider's live price when it publishes one, else the known price.
    const overrides = vault.getSettings().pricingOverrides;
    const known = priceFor(secret.provider, key.model, overrides);
    const price = live?.price || (known ? { input: known.in, output: known.out } : null);
    const { tokensIn, tokensOut } = result.usage;
    return { ms: result.latencyMs, score, total: QUIZ_TOTAL, sale: live?.sale || null, cheap: classifyPrice({ price }) === 'cheap',
      cost: !price ? null : !price.input && !price.output ? 0 : tokensIn + tokensOut ? (tokensIn * price.input + tokensOut * price.output) / 1e6 : null };
  };
  const quizzing = new Set();
  handle('chain:test', async (what = {}) => {
    const one = `${profileId()}|${what?.keyId}|${what?.model}`;
    if (quizzing.has(one)) return { code: 'busy', message: 'This model is already being tested.' };
    quizzing.add(one);
    let timer;
    const late = new Promise(done => { timer = setTimeout(() => done({ code: 'timeout', message: 'No reply in time.' }), QUIZ_LIMIT_MS); });
    try { return await Promise.race([quizKey(what || {}, Date.now() + QUIZ_LIMIT_MS), late]); } finally { clearTimeout(timer); quizzing.delete(one); }
  });
  // Response times for one key: figures per model, the models it can be tested with, and any test under way.
  const performanceOf = keyId => {
    const d = vault.read();
    const key = d.keys.find(k => k.id === keyId);
    if (!key) return null;
    const models = performanceByModel(readSamples(d.keys), key.id);
    const routed = vault.listUniversals(d).flatMap(u => u.chain).filter(c => c.keyId === key.id).map(c => c.model);
    const known = [...new Set([...models.map(m => m.model), ...routed, getProvider(key.provider)?.defaultModel].filter(Boolean))];
    return { models, known, routed: routed.filter(Boolean), testable: !isRetired(key) && canTestPrompt(key) && !serverDown(key), tests: speedTests.status(key.id) };
  };
  handle('performance:get', keyId => performanceOf(String(keyId || '')));
  handle('performance:review', (what = {}) => speedTests.review({ keyId: String(what.keyId || ''), model: what.model, freeOnly: what.freeOnly === true }));
  handle('performance:start', consent => speedTests.start(String(consent || '')));
  handle('performance:cancel', (what = {}) => speedTests.cancel(String(what.keyId || ''), String(what.model || '')));
  handle('gateway:restart', () => startGateway());
  handle('mcp:info', () => ({ snippets: mcpSnippets(), configPath: writeMcpConfig(), hermes: findHermes(), tools: MONITOR_TOOLS }));
  handle('monitor:run', () => doMonitor());
  // Exactly what a run would hand the chosen agent right now (a run checks every key first, so states can change).
  handle('monitor:preview', () => JSON.stringify(monitorSnapshot(vault), null, 2));
  handle('monitor:options', () => ({ ...monitorOptions(vault), choice: vault.getSettings().monitor || { agent: 'universal', model: '' }, gatewayRunning: !!gateway?.running }));
  handle('monitor:set', choice => { const c = normalizeMonitorChoice(choice || {}, vault); vault.updateSettings({ monitor: c }); return c; });
  handle('monitor:reports', () => vault.listReports());
  handle('monitor:running', () => monitorRunning);
  handle('update:check', () => checkForAppUpdates(true));
  handle('update:downloads', () => {
    const page = updatePage(updatesFrom(), updateState.status);
    if (!page) throw new Error('No update is available.');
    return shell.openExternal(page);
  });
  handle('update:install', async () => (await getUpdater()).quitAndInstall());
  handle('open:external', url => { if (!/^https:\/\//.test(url)) throw new Error('Only https links can be opened'); return shell.openExternal(url); });
  handle('open:home', () => shell.openPath(home()));
  handle('clipboard:write', async text => { await clipboard.writeText(String(text).slice(0, 100_000)); return true; });
  registerUpgradeIpc();
}

function bringForward() {
  if (process.env.IK_UI_BACKGROUND === '1' && !app.isPackaged) return;
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  else if (app.isReady() && vault) openView('vault');
}
app.on('second-instance', (_e, argv) => { bringForward(); remoteAccess.openLink(linkFromArgs(argv, relay.scheme)); });
// macOS hands the link over here, also the one that started the app. Elsewhere it is an argument.
app.on('open-url', (e, url) => { e.preventDefault(); remoteAccess.openLink(readConnectLink(url, relay.scheme)); });
remoteAccess.openLink(linkFromArgs(process.argv.slice(1), relay.scheme));
if (registersLinkItself({ packaged: app.isPackaged, platform: process.platform, windowsStore: process.windowsStore === true })) { try { app.setAsDefaultProtocolClient(relay.scheme); } catch { /* the request code can be typed */ } }

app.whenReady().then(async () => {
  if (process.env.IK_UI_BACKGROUND === '1' && !app.isPackaged) app.dock?.hide();
  // Packaged builds get the icon from the bundle; when running from source, show it in the Dock too.
  const devIcon = path.join(here, '..', '..', 'build', 'icon.png');
  if (!app.isPackaged && app.dock && fs.existsSync(devIcon)) { try { app.dock.setIcon(devIcon); } catch {} }
  // Profiles: the first run writes profiles.json with the existing data as "Default" (nothing is moved).
  const idx = ensureIndex();
  const envProfile = process.env.INFINITYKEYS_PROFILE;
  setActiveProfile(envProfile && idx.profiles.some(p => p.id === envProfile) ? envProfile : idx.active);
  vault = initializeVault();
  try { if (!dpapiRecovery) { vault.ensureUniversals(); chainPruned = vault.pruneChain(); } else chainPruned = 0; } catch { chainPruned = 0; }   // entries whose key was deleted are dropped and flagged once
  if (!dpapiRecovery) noteFacts();
  // Start locked when there's more than one profile (the lock screen is the picker) or the data key is sealed.
  // Also whenever a lock is set up (passcode, Touch ID, auto-lock), so quit-and-reopen is not a way past it.
  if (dpapiRecovery || ((app.isPackaged || !SMOKE_DIR) && lockAtLaunch({ profiles: idx.profiles.length, sealed: servicesSealed(), security: servicesSealed() ? {} : vault.getSettings().security }))) locked = true;
  registerIpc();
  if (!servicesSealed()) await startGateway();
  remoteAccess.start();
  createWindow();
  if (!SMOKE_DIR) { setupTray(); setupClipboardWatch(); lockOnSleep(); }
  if (SMOKE_DIR) { smokeShots().catch(e => { log(`[smoke] failed: ${e.message}`); app.exit(1); }); return; }
  // A sealed profile runs no timers/checks until the passphrase unlocks it (see vault:unlock → startServices).
  if (!servicesSealed()) startBackgroundWork();
  app.on('activate', () => { if (!win) createWindow(); });
});

/** Timers and startup checks. Deferred for a sealed profile until the passphrase unlocks it. */
function startBackgroundWork() {
  if (servicesSealed()) return;
  schedule();
  // Dev only (scripts/make-screenshots.sh): a demo vault of fake keys must not be sent to real providers.
  if (!process.env.INFINITYKEYS_NO_STARTUP_CHECK) setTimeout(() => { if (!servicesSealed()) runChecks('startup').catch(() => {}); }, 3000);
  setTimeout(() => { if (!servicesSealed()) checkForAppUpdates().catch(() => {}); }, 10_000);
  setTimeout(() => { if (!servicesSealed()) refreshProviders().catch(() => {}); }, 5000);
  setTimeout(() => { if (!servicesSealed()) { try { runReminders(); } catch {} } }, 8000);
}

/** After a passphrase unlock (the data key is now cached): prune the chain, start the gateway and background work. */
async function startServices() {
  try { vault.ensureUniversals(); chainPruned = vault.pruneChain(); } catch { chainPruned = 0; }
  noteFacts();
  await startGateway();
  remoteAccess.start();
  setupClipboardWatch();
  startBackgroundWork();
}

// On Windows, keep serving the gateway only if there's a working tray to reopen or quit the app.
app.on('window-all-closed', () => {
  if (process.platform === 'darwin' || (process.platform === 'win32' && tray && !tray.isDestroyed())) return;
  app.quit();
});
app.on('before-quit', () => { dropLiveKeys(); remoteAccess.stop('quit'); gateway?.stop(); });
// The last usage is saved, and a copied key doesn't outlive the app on the clipboard. Reading the clipboard takes a moment, so quitting waits for it, once.
let clipboardDone = false;
app.on('will-quit', e => {
  saveUsage();
  if (clipboardDone || !copyThenClear.pending()) return;
  clipboardDone = true; e.preventDefault();
  Promise.race([copyThenClear.clearNow(), new Promise(r => setTimeout(r, 1000))]).finally(() => setTimeout(() => app.quit()));   // Electron ignores a quit() made while this event is still running
});

// ======================= network, remote UI, cloud, security, tray, watcher =======================
let tray = null;
let locked = false;
let authOkUntil = 0;   // OS authentication or passcode verified for this lock revision
let authOkProfile = '';
let authOkRevision = -1;
let lockRevision = 0;
function rememberAuth() { authOkUntil = Date.now() + 60_000; authOkProfile = profileId(); authOkRevision = lockRevision; }
function authFresh() { return Date.now() < authOkUntil && authOkProfile === profileId() && authOkRevision === lockRevision; }
let switchingProfile = false;
let helloPending = false;
function lockApp() { locked = true; authOkUntil = 0; authOkProfile = ''; authOkRevision = -1; lockRevision++; speedTests.stopAll(); dropLiveKeys(); approvalWindow?.abort(); remoteAccess.lockChanged(); }
async function confirmWindowsHello(reason) {
  if (helloPending) throw new Error('Windows Hello is already checking.');
  if (switchingProfile) return false;
  const owner = win;
  const snapshot = { id: profileId(), revision: lockRevision };
  helloPending = true;
  try {
    return await verifyWindowsHello({ addon: windowsHello, window: owner, snapshot, reason,
      stillCurrent: x => win === owner && !switchingProfile && x.id === profileId() && x.revision === lockRevision });
  } finally { helloPending = false; }
}
function wantsWindowsHello(sec) {
  return windowsUnlockMethod({ enabled: sec.windowsHello, profiles: listProfiles().profiles.length, platform: process.platform }) === 'windows-hello';
}

function assertSameUnlockedContext(owner, id, revision) {
  if (win !== owner || owner?.isDestroyed() || locked || switchingProfile || id !== profileId() || revision !== lockRevision)
    throw new Error('The active lock changed. Try again.');
}

async function confirmForSensitiveAction(reason, sec = vault.getSettings().security || {}) {
  const how = unlockMethod(sec);
  if (how === 'passcode' || how === 'passphrase' || how === 'unavailable' || how === 'none') return false;
  const hello = how === 'windows-hello';
  const touch = how === 'touchid';
  if (!hello && !touch) return false;
  if (hello && !win) openView('vault');  // tray actions need a foreground owner for Hello
  const owner = win, id = profileId(), revision = lockRevision;
  assertSameUnlockedContext(owner, id, revision);
  let verified;
  if (hello) verified = await confirmWindowsHello(reason);
  else { await systemPreferences.promptTouchID(reason); verified = true; }
  assertSameUnlockedContext(owner, id, revision);
  if (verified) rememberAuth();
  return verified;
}
const passFails = new Map();   // profile id -> recent wrong-passcode times (kept across switches)

/** Non-secret facts for the profile picker: key count and whether a passcode guards the profile. */
function noteFacts() {
  try { const d = vault.read(); noteProfileFacts(profileId(), { keyCount: d.keys.length, hasPasscode: !!d.settings.security?.appPass?.hash }); } catch {}
}

/** Profiles that share this Mac: Touch ID belongs to the Mac, so with several profiles a passcode wins. */
function unlockMethod(settingsSecurity) {
  try { if (!keyAvailable() && keyProtection() === 'passphrase') return 'passphrase'; } catch {}
  const security = settingsSecurity ?? vault.getSettings().security ?? {};
  const hasPass = !!security.appPass?.hash;
  const profiles = listProfiles().profiles.length;
  const hello = windowsUnlockMethod({ enabled: security.windowsHello, profiles, platform: process.platform });
  if (hello) return hello;
  const touch = !!systemPreferences.canPromptTouchID?.();
  if (hasPass && (!touch || profiles > 1)) return 'passcode';
  if (touch) return 'touchid';
  if (security.touchId || security.windowsHello === true) return 'unavailable';
  return 'none';
}

/** Run fn with another profile's folder and Keychain item, then go back. Synchronous only. */
function withProfile(id, fn) {
  const cur = profileId();
  setActiveProfile(id);
  try { return fn(); } finally { setActiveProfile(cur); }
}

/**
 * Switch the app to another profile. The current profile is locked first, scans holding secrets are
 * dropped, the gateway and the remote dashboard restart on the new profile's vault and settings, and
 * the new profile opens locked.
 */
async function switchToProfile(id) {
  if (switchingProfile) throw new Error('Wait for the profile switch to finish.');
  switchingProfile = true;
  try { return await changeProfile(id); }
  finally { switchingProfile = false; }
}
async function changeProfile(id) {
  if (!getProfile(id)) throw new Error('Profile not found');
  lockApp();
  await agentWorkspace.stopAll();   // a renewed ChatGPT sign-in is saved in its own profile first
  scans.clear(); leakScans.clear(); clipPending = null;
  if (id === profileId()) { send('state:changed', { what: 'lock' }); updateTray(); return listProfiles(); }
  const prev = profileId();
  remoteAccess.stop('profile');
  for (const t of Object.values(timers)) clearInterval(t);
  clipboardWatcher.stop();
  try { if (gateway?.running) await gateway.stop(); } catch {}
  try { recordActiveProfile(id); resetKeyCache(); vault = initializeVault(); }
  catch (e) { recordActiveProfile(prev); resetKeyCache(); vault = initializeVault(); remoteUi = null; if (!servicesSealed()) { await startGateway(); if (!SMOKE_DIR) { schedule(); setupClipboardWatch(); } } remoteAccess.start(); throw e; }
  try { if (!dpapiRecovery) { vault.ensureUniversals(); chainPruned = vault.pruneChain(); } else chainPruned = 0; } catch { chainPruned = 0; }
  remoteUi = null;   // dashboard sessions belong to the old profile
  // A passphrase-wrapped target opens sealed: no gateway/timers until its passphrase unlocks it.
  if (!servicesSealed()) { await startGateway(); if (!SMOKE_DIR) { schedule(); setupClipboardWatch(); } }
  remoteAccess.start();
  if (!dpapiRecovery) noteFacts();
  send('state:changed', { what: 'profile' });
  updateTray();
  return listProfiles();
}
let remoteUi = null;
let clipPending = null;

function detectedInterfaces() { return detectInterfaces(os.networkInterfaces()); }

function networkHostsToBind() {
  const n = vault.getSettings().network || {};
  if (!n.enabled) return [];
  const live = new Set(detectedInterfaces().map(i => i.address));
  return (n.hosts || []).filter(h => live.has(h) && canBindRemoteHost(h));
}

/** MagicDNS name for this computer, from the verified Tailscale status in net.js. */
function tailscaleMagicDns() {
  const v = verifiedTailscale({ maxAgeMs: 30_000 });
  return [...v.selfNames][0] || '';
}

function baseUrls() {
  const port = gateway?.port ?? vault.getSettings().gatewayPort;
  const selfLabel = process.platform === 'darwin' ? 'This Mac' : process.platform === 'win32' ? 'This PC' : 'This computer';
  const out = [{ label: selfLabel, kind: 'loopback', url: `http://127.0.0.1:${port}` }];
  for (const h of gateway?.hosts || []) {
    if (h === '127.0.0.1') continue;
    const i = detectedInterfaces().find(x => x.address === h);
    out.push({ label: i?.kind === 'tailscale' ? `Tailscale (${i.name})` : `Local network (${i?.name || h})`, kind: i?.kind || 'lan', url: `http://${urlHost(h)}:${port}` });
  }
  const md = vault.getSettings().network?.enabled ? (vault.getSettings().network.magicDns || '') : '';
  if (md && (gateway?.hosts || []).some(h => isTailscaleIp(h))) out.push({ label: 'Tailscale MagicDNS', kind: 'tailscale', url: `http://${md}:${port}` });
  return out;
}

async function requireUnlock(reason) {
  if (locked) throw new Error('InfinityKeys is locked. Unlock it first.');
  const sec = vault.getSettings().security || {};
  if (!revealNeedsAuth(sec) || authFresh()) return;
  if (await confirmForSensitiveAction(reason, sec)) return;
  if (sec.appPass?.hash) throw new Error(PASSCODE_REQUIRED);
  if (wantsWindowsHello(sec)) throw new Error('Windows Hello did not verify.');
  throw new Error('Authentication is required, but no authenticator is available.');
}

function autoLockTick() {
  const min = Number(vault.getSettings().security?.autoLockMin) || 0;
  if (!min || locked) return;
  if (powerMonitor.getSystemIdleTime() >= min * 60) { lockApp(); send('state:changed', { what: 'lock' }); updateTray(); }
}

function lockOnSleep() {
  const lock = () => {
    if (servicesSealed()) return;
    const sec = vault.getSettings().security || {};
    if (Number(sec.autoLockMin) > 0 || (process.platform === 'win32' && sec.windowsHello === true)) {
      const wasLocked = locked;
      lockApp();
      if (!wasLocked) { send('state:changed', { what: 'lock' }); updateTray(); }
    }
  };
  try { powerMonitor.on('suspend', lock); powerMonitor.on('lock-screen', lock); } catch {}
  // Time asleep counts as idle, so look as soon as the computer wakes.
  try { powerMonitor.on('resume', () => { remoteAccess.wake(); if (!servicesSealed()) servers().idleTick(); }); } catch {}
}

function trayImage() {
  const f = app.isPackaged ? path.join(process.resourcesPath, 'infinitykeys-tray.png')
    : path.join(here, '..', '..', 'build', 'icon.png');
  let img = fs.existsSync(f) ? nativeImage.createFromPath(f).resize({ width: 18, height: 18 }) : nativeImage.createEmpty();
  return img;
}

function updateTray() {
  if (!tray) return;
  let broken = 0;
  try { if (!dpapiRecovery) broken = healthReport(vault).brokenKeys.length; } catch {}
  const on = !!gateway?.running;
  tray.setToolTip(`InfinityKeys: gateway ${on ? `on :${gateway.port}` : 'off'}${broken ? `, ${broken} broken key(s)` : ''}`);
  if (process.platform === 'darwin') tray.setTitle(broken ? ` ${broken}` : '');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: on ? `Gateway on · port ${gateway.port}` : `Gateway off${gatewayError ? ` (${gatewayError})` : ''}`, enabled: false },
    ...(listProfiles().profiles.length > 1 ? [{ label: `Profile: ${getProfile(profileId())?.name || profileId()}`, enabled: false }] : []),
    { label: broken ? `${broken} key(s) need swapping` : dpapiRecovery ? 'Windows vault recovery required' : 'All keys OK', enabled: !!broken, click: () => openView('vault') },
    ...(gateway?.hosts?.length > 1 ? [{ label: `Network: ${gateway.hosts.filter(h => h !== '127.0.0.1').join(', ')}`, enabled: false }] : []),
    { type: 'separator' },
    { label: 'Copy universal key', enabled: !locked, click: async () => { try { await requireUnlock('copy the universal key'); await copyThenClear(vault.getSettings().universalKey); notify('InfinityKeys', 'Universal key copied.'); } catch (e) { if (e.message === PASSCODE_REQUIRED) { notify('InfinityKeys', 'Open InfinityKeys to copy the universal key: it needs your passcode.'); openView('universal'); } } } },
    { label: locked ? 'Locked' : 'Lock now', enabled: !locked, click: () => { lockApp(); send('state:changed', { what: 'lock' }); updateTray(); } },
    { label: 'Open InfinityKeys', click: () => openView('vault') },
    { label: 'Check all keys', enabled: !dpapiRecovery, click: () => runChecks('manual').catch(() => {}) },
    { type: 'separator' },
    { label: 'Quit InfinityKeys', role: 'quit' }
  ]));
}

function setupTray() {
  try {
    const icon = trayImage(); if (icon.isEmpty()) return;
    tray = new Tray(icon);
    if (process.platform === 'win32') tray.on('double-click', () => openView('vault'));
    updateTray(); setInterval(updateTray, 30_000);
  } catch { try { tray?.destroy(); } catch {} tray = null; }
}

/** Opt-in clipboard watcher: offers to save something that looks like a new API key. Never stores it unless you click Save. */
const clipboardWatcher = createClipboardWatcher({
  clipboard,
  onText: t => {
    if (t.length > 512 || locked) return;
    const n = normalizeSecret(t);
    if (n.placeholder || n.value.length < 20 || /\s/.test(n.value)) return;
    const provider = detectProvider(n.value);
    if (!provider) return;
    if (vault.read().keys.some(k => k.secret === n.value)) return;
    if (universalSecrets(vault.read()).includes(n.value)) return;
    clipPending = { value: n.value, provider, at: Date.now() };
    const pname = loadProviders().providers.find(p => p.id === provider)?.name || provider;
    notify('InfinityKeys: save the key you copied?', `Looks like a ${pname} key (${n.value.slice(0, 6)}…${n.value.slice(-4)}). Click to save it to the vault.`, () => {
      if (!win) createWindow(); win.show(); win.focus();
      const go = () => send('ui:clipKey', { provider, masked: `${n.value.slice(0, 6)}…${n.value.slice(-4)}` });
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', go); else go();
    });
  }
});
function setupClipboardWatch() {
  clipboardWatcher.stop();
  if (!servicesSealed() && vault.getSettings().clipboardWatch) clipboardWatcher.start();
}

function registerUpgradeIpc() {
  // The renderer never reads the clipboard itself: the main process reads it and returns only a masked scan.
  handle('clipboard:scanPaste', async () => {
    const text = String(await clipboard.readText() ?? '').slice(0, 1024 * 1024);
    if (!text.trim()) throw new Error('The clipboard is empty.');
    const candidates = await scanUploads([{ name: 'Clipboard', text }], vault);
    const scanId = crypto.randomUUID();
    scans.set(scanId, candidates);
    setTimeout(() => scans.delete(scanId), 30 * 60_000);
    return { scanId, candidates: candidates.map(c => (c.skipped ? c : publicCandidate(c))) };
  });

  // ---- remote connections (policy.js decides which of these need a fresh Touch ID or passcode check)
  handle('remote:get', () => remoteAccess.get());
  handle('remote:lookup', typed => remoteAccess.lookup(typed));
  handle('remote:approve', choice => remoteAccess.approve(choice));
  handle('remote:cancel', () => remoteAccess.cancel());
  handle('remote:remove', id => remoteAccess.remove(id));
  handle('remote:removeAll', () => remoteAccess.removeAll());
  handle('remote:set', patch => remoteAccess.set(patch));

  // ---- lock / Touch ID / app passcode
  handle('lock:state', () => ({ locked, touchIdAvailable: !!systemPreferences.canPromptTouchID?.(), hasAppPasscode: !!vault.getSettings().security?.appPass?.hash }));
  handle('lock:now', () => { lockApp(); updateTray(); send('state:changed', { what: 'lock' }); return true; });
  handle('lock:unlock', async method => {
    if (switchingProfile) throw new Error('Wait for the profile switch to finish.');
    if (!locked) return true;
    const how = unlockMethod();
    if (how === 'passphrase') throw new Error('Enter the vault passphrase first.');
    if (how === 'passcode' || (how === 'windows-hello' && method === 'passcode')) {
      if (!vault.getSettings().security?.appPass?.hash || Date.now() >= authOkUntil) throw new Error(PASSCODE_REQUIRED);
      if (!authFresh()) throw new Error(PASSCODE_REQUIRED);
    } else if (how === 'windows-hello') {
      if (!await confirmWindowsHello()) throw new Error('Windows Hello did not verify. Try again or use your app passcode.');
      rememberAuth();
    } else if (how === 'touchid') {
      const revision = lockRevision;
      await systemPreferences.promptTouchID(`unlock the InfinityKeys profile "${getProfile(profileId())?.name || profileId()}"`);
      if (revision !== lockRevision || switchingProfile) throw new Error('The active lock changed. Try again.');
      rememberAuth();
    } else if (how !== 'none') {
      throw new Error('This profile is locked, but its authenticator is not available. Set an app passcode in Settings → Security.');
    }
    lockRevision++; // concurrent authentication from this old lock cannot be reused
    rememberAuth();
    locked = false; remoteAccess.lockChanged(); updateTray(); return true;
  });
  handle('auth:passcode', async pass => {
    if (switchingProfile) throw new Error('Wait for the profile switch to finish.');
    const t = Date.now(); const pid = profileId();
    const fails = (passFails.get(pid) || []).filter(x => t - x < 5 * 60_000); passFails.set(pid, fails);
    if (fails.length >= 5) throw new Error('Too many wrong passcodes. Try again in a few minutes.');
    const stored = vault.getSettings().security?.appPass;
    if (!stored?.hash) throw new Error('No app passcode is set.');
    if (!verifyPasscode(String(pass || ''), stored)) { fails.push(t); throw new Error('Wrong passcode'); }
    passFails.set(pid, []); rememberAuth(); return true;
  });
  // ---- vault passphrase (F-1 mitigation: wraps the data key so the Keychain holds only ciphertext)
  handle('security:keyProtection', () => ({ protection: (() => { try { return keyProtection(); } catch { return keystoreMode(); } })(), minPassphrase: MIN_VAULT_PASS, keystore: keystoreMode() }));
  handle('vault:unlock', async passphrase => {
    // Only for a vault that is actually sealed. For anything else the data key is already in memory, so a
    // passphrase wouldn't be checked at all, and this call must never be a way around Touch ID / the app passcode.
    if (!sealed()) throw new Error('The vault is not sealed. Use the normal unlock.');
    const t = Date.now(); const pid = profileId();
    const fails = (passFails.get(pid) || []).filter(x => t - x < 5 * 60_000); passFails.set(pid, fails);
    if (fails.length >= 5) throw new Error('Too many wrong tries. Wait a few minutes.');
    try { unlockWithPassphrase(String(passphrase || '')); }
    catch (e) { if (e.message === WRONG_PASSPHRASE) { fails.push(t); throw new Error('Wrong passphrase'); } throw e; }
    passFails.set(pid, []); locked = false; rememberAuth();
    await startServices(); updateTray(); send('state:changed', { what: 'profile' });
    return true;
  });
  handle('security:enablePassphrase', async passphrase => {
    if (locked) throw new Error('Unlock InfinityKeys first.');
    const p = String(passphrase || '');
    if (p.length < MIN_VAULT_PASS) throw new Error(`Use a passphrase of at least ${MIN_VAULT_PASS} characters`);
    await forceAuth('turn on the vault passphrase');
    enablePassphrase(p);
    appendAudit({ event: 'passphrase_enabled', agent: 'app', agentLabel: 'InfinityKeys app', ok: true });
    noteFacts(); send('state:changed', { what: 'security' }); return true;
  });
  handle('security:changePassphrase', async ({ oldPassphrase, newPassphrase } = {}) => {
    if (locked) throw new Error('Unlock InfinityKeys first.');
    const np = String(newPassphrase || '');
    if (np.length < MIN_VAULT_PASS) throw new Error(`Use a passphrase of at least ${MIN_VAULT_PASS} characters`);
    try { changePassphrase(String(oldPassphrase || ''), np); }
    catch (e) { throw new Error(e.message === WRONG_PASSPHRASE ? 'The current passphrase is wrong' : e.message); }
    appendAudit({ event: 'passphrase_changed', agent: 'app', agentLabel: 'InfinityKeys app', ok: true });
    return true;
  });
  handle('security:disablePassphrase', async passphrase => {
    if (locked) throw new Error('Unlock InfinityKeys first.');
    await forceAuth('turn off the vault passphrase');
    try { disablePassphrase(String(passphrase || '')); }
    catch (e) { throw new Error(e.message === WRONG_PASSPHRASE ? 'The passphrase is wrong' : e.message); }
    appendAudit({ event: 'passphrase_disabled', agent: 'app', agentLabel: 'InfinityKeys app', ok: true });
    noteFacts(); send('state:changed', { what: 'security' }); return true;
  });
  handle('security:setAppPasscode', async pass => {
    vault.updateSettings({ security: { appPass: hashPasscode(String(pass || '')) } });
    authOkUntil = 0; authOkProfile = ''; authOkRevision = -1; noteFacts(); return true;
  });
  handle('security:clearAppPasscode', async () => {
    if (vault.getSettings().security?.windowsHello === true) throw new Error('Turn off Windows Hello before removing its fallback app passcode.');
    vault.updateSettings({ security: { appPass: null } }); noteFacts(); return true;
  });

  // ---- profiles (one install, several people; each profile is its own vault, settings and lock)
  handle('profiles:list', () => ({ ...listProfiles(), current: profileId() }));
  handle('profiles:switch', id => switchToProfile(String(id || '')));
  handle('profiles:create', async ({ name, switchTo } = {}) => {
    const p = createProfile(name);
    appendAudit({ event: 'profile_created', agent: 'app', agentLabel: 'InfinityKeys app', label: p.name, ok: true });
    if (switchTo) await switchToProfile(p.id);
    return p;
  });
  handle('profiles:rename', (id, name) => { if (String(id || '') !== profileId()) throw new Error('Switch to that profile before renaming it.'); const p = renameProfile(String(id || ''), name); send('state:changed', { what: 'profile' }); return p; });
  handle('profiles:delete', async (id, confirmName, targetPass) => {
    const p = getProfile(String(id || '')); if (!p) throw new Error('Profile not found');
    if (String(confirmName ?? '') !== p.name) throw new Error(`Type the profile name "${p.name}" exactly to confirm.`);
    // The profile's own passcode, if it has one, so nobody deletes someone else's profile.
    const ap = withProfile(p.id, () => new Vault().getSettings().security?.appPass);
    if (ap?.hash) {
      const t = Date.now();
      const fails = (passFails.get(p.id) || []).filter(x => t - x < 5 * 60_000); passFails.set(p.id, fails);
      if (fails.length >= 5) throw new Error('Too many wrong passcodes. Try again in a few minutes.');
      if (!verifyPasscode(String(targetPass || ''), ap)) { fails.push(t); throw new Error(`Wrong passcode for the profile "${p.name}".`); }
      passFails.set(p.id, []);
    }
    const r = deleteProfile(p.id, { active: profileId() });
    appendAudit({ event: 'profile_deleted', agent: 'app', agentLabel: 'InfinityKeys app', label: p.name, ok: true });
    send('state:changed', { what: 'profile' });
    return { id: r.id, name: p.name };
  });

  // ---- cloud / storage credentials
  handle('cloud:providers', () => ({ providers: CLOUD_PROVIDERS, fields: CLOUD_FIELDS }));
  handle('cloud:list', () => vault.listCredentials().map(c => ({ ...c, snippets: cloudSnippets(maskedForSnippets(vault.getCredential(c.id))).map(s => ({ id: s.id, label: s.label, text: s.text })) })));
  handle('cloud:get', id => { const c = vault.getCredential(id); if (!c) throw new Error('Credential not found'); return publicCredential(c); });
  handle('cloud:add', input => vault.addCredential(input));
  handle('cloud:update', (id, patch) => vault.updateCredential(id, patch));
  handle('cloud:remove', id => vault.removeCredential(id));
  handle('cloud:endpoint', ({ provider, accountId, region }) => endpointFor(provider, { accountId, region }));
  handle('cloud:copyField', async (id, field) => {
    const c = vault.getCredential(id); if (!c) throw new Error('Credential not found');
    const f = CLOUD_FIELDS.find(x => x.id === field); if (!f) throw new Error('Unknown field');
    const v = c.fields[field] || ''; if (!v) throw new Error('That field is empty');
    if (f.secret || f.partial) { await requireUnlock(`copy ${f.label}`); await copyThenClear(v); }
    else await clipboard.writeText(v);
    appendAudit({ event: 'secret_access', agent: 'app', agentLabel: 'InfinityKeys app', keyId: c.id, keyName: c.name, provider: c.provider, ok: true, reason: `copied ${field}` });
    return true;
  });
  handle('cloud:copySnippet', async (id, snippetId) => {
    const c = vault.getCredential(id); if (!c) throw new Error('Credential not found');
    const sn = cloudSnippets(c).find(s => s.id === snippetId); if (!sn) throw new Error('Unknown snippet');
    await requireUnlock('copy a cloud credential');
    await copyThenClear(sn.text);
    return true;
  });

  // ---- OAuth tokens: kept for the owner; secret fields only leave via the clipboard, after the unlock check
  // Keys that are really tokens (OAuth, bot tokens): move them to the Tokens section in one vault write. The secret never leaves the vault process.
  handle('keys:moveToTokens', ids => {
    const r = vault.moveKeysToTokens(Array.isArray(ids) ? ids.map(String) : []);
    send('state:changed', { what: 'keys' }); send('state:changed', { what: 'tokens' });
    return r;
  });
  handle('oauth:providers', () => ({ providers: OAUTH_PROVIDERS, fields: OAUTH_FIELDS }));
  handle('oauth:list', () => vault.listOAuthTokens());
  handle('oauth:get', id => { const t = vault.getOAuthToken(id); if (!t) throw new Error('Token not found'); return publicOAuth(t); });
  handle('oauth:add', input => vault.addOAuthToken(input));
  handle('oauth:update', (id, patch) => vault.updateOAuthToken(id, patch));
  handle('oauth:remove', id => vault.removeOAuthToken(id));
  handle('oauth:copyField', async (id, field) => {
    const t = vault.getOAuthToken(id); if (!t) throw new Error('Token not found');
    const f = OAUTH_FIELDS.find(x => x.id === field); if (!f) throw new Error('Unknown field');
    const v = t.fields[field] || ''; if (!v) throw new Error('That field is empty');
    if (f.secret || f.partial) { await requireUnlock(`copy ${f.label}`); await copyThenClear(v); }
    else await clipboard.writeText(v);
    appendAudit({ event: 'secret_access', agent: 'app', agentLabel: 'InfinityKeys app', keyId: t.id, keyName: t.name, provider: t.provider, ok: true, reason: `copied ${field} (OAuth token)` });
    return true;
  });

  // ---- workflow tools: each gets its own unique key, shown masked and copied once (workflow-keys.js)
  handle('workflow:list', () => workflowKeys.list());
  handle('workflow:connect', opts => workflowKeys.connect(opts));
  handle('workflow:copy', opts => workflowKeys.copy(opts));
  handle('workflow:test', opts => workflowKeys.test(opts));
  handle('workflow:status', ({ id } = {}) => workflowKeys.status(id));
  handle('workflow:revoke', opts => workflowKeys.revoke(opts));

  // ---- agents: copy-ready setup with the real key filled in only on the clipboard
  const preparedClients = new Map();
  handle('agents:prepare', ({ client, keyId, model }) => {
    if (!gateway?.running) throw new Error('Start the gateway first.');
    const session = gateway.prepareClient(client, keyId, model);
    for (const [id, saved] of preparedClients) if (saved.gateway !== gateway || saved.profile !== profileId() || gateway.clientStatus(id).expired) preparedClients.delete(id);
    preparedClients.set(session.id, { ...session, client, model, gateway, profile: profileId() });
    return { id: session.id, ...agentSnippet(client, { baseUrl: session.baseUrl, key: 'ik-••••••••', model }) };
  });
  handle('agents:disconnect', sessionId => {
    if (gateway && gateway.listClientConnections().some(c => c.id === sessionId)) { gateway.revokeClient(sessionId); preparedClients.delete(sessionId); }
    return true;
  });
  handle('agents:connectionStatus', sessionId => {
    const saved = preparedClients.get(sessionId);
    return saved && saved.gateway === gateway && saved.profile === profileId() ? gateway.clientStatus(sessionId) : { expired: true, connected: false };
  });
  handle('agents:copyPrepared', async sessionId => {
    const saved = preparedClients.get(sessionId);
    if (!saved || saved.gateway !== gateway || saved.profile !== profileId() || gateway.clientStatus(sessionId).expired) throw new Error('Prepare this client again.');
    await requireUnlock('copy agent setup');
    if (saved.gateway !== gateway || saved.profile !== profileId()) throw new Error('The profile changed.');
    await copyThenClear(agentSnippet(saved.client, { baseUrl: saved.baseUrl, key: vault.ensureAgentKey(`agent:${saved.client}`).key, model: saved.model }).text);
    return true;
  });
  handle('agents:list', ({ baseUrl } = {}) => {
    const urls = baseUrls();
    const base = urls.find(u => u.url === baseUrl) || urls[0];
    const s = vault.getSettings();
    const key = base.kind === 'loopback' ? vault.ensureAgentKey('agent:snippet').key : (s.network?.accessKey || 'ik-network-key-not-set');
    return { connections: gateway?.listClientConnections() || [], baseUrls: urls, baseUrl: base.url, keyKind: base.kind === 'loopback' ? 'agent key' : 'network access key',
      agents: agentSnippets({ baseUrl: base.url, key, model: 'auto' }) };
  });
  handle('agents:copy', async ({ id, baseUrl }) => {
    const urls = baseUrls();
    const base = urls.find(u => u.url === baseUrl) || urls[0];
    const s = vault.getSettings();
    const key = base.kind === 'loopback' ? vault.ensureAgentKey(`agent:${id}`).key : s.network?.accessKey;
    if (!key) throw new Error('Turn on network access first to get a network access key.');
    await requireUnlock('copy agent setup');
    await copyThenClear(agentSnippet(id, { baseUrl: base.url, key, model: 'auto' }).text);
    return true;
  });

  // ---- network / Tailscale / remote dashboard
  handle('network:get', async () => {
    const s = vault.getSettings(); const n = s.network || {};
    const ifaces = detectedInterfaces().map(i => ({ ...i, verified: i.kind === 'loopback' || canBindRemoteHost(i.address) }));
    const md = n.enabled ? tailscaleMagicDns() : '';
    if (md && md !== n.magicDns) vault.updateSettings({ network: { ...vault.getSettings().network, magicDns: md } });
    const urls = baseUrls();
    const ts = urls.find(u => u.kind === 'tailscale');
    const uiUrl = ts && n.remoteUi ? `${ts.url}/ui` : '';
    return { enabled: !!n.enabled, remoteUi: !!n.remoteUi, hosts: n.hosts || [], magicDns: md || n.magicDns || '', allowLan: false,
      accessKeyMasked: n.accessKey ? `${n.accessKey.slice(0, 5)}…${n.accessKey.slice(-4)}` : '', hasPasscode: !!n.uiPass?.hash,
      interfaces: ifaces, bound: gateway?.hosts || [], listenErrors: gateway?.listenErrors || [], baseUrls: urls,
      uiUrl, uiQr: uiUrl ? await QRCode.toDataURL(uiUrl, { margin: 1, width: 220 }) : '' };
  });
  handle('network:set', async ({ enabled, hosts, remoteUi: rui }) => {
    const cur = vault.getSettings().network || {};
    const live = new Set(detectedInterfaces().filter(i => i.kind !== 'loopback').map(i => i.address));
    const next = { ...cur, enabled: !!enabled, remoteUi: !!rui, hosts: (hosts || []).filter(h => live.has(h)) };
    // Plain LAN and unverified CGNAT addresses send credentials unencrypted. Only verified Tailscale may be bound.
    if (next.hosts.some(h => !canBindRemoteHost(h))) throw new Error('Remote access needs a verified Tailscale address. Plain local-network HTTP is not allowed.');
    if (next.enabled && !next.accessKey) next.accessKey = newUniversalKey();
    if (next.remoteUi && !next.uiPass?.hash) throw new Error('Set a remote passcode first.');
    vault.updateSettings({ network: next });
    await startGateway();
    return true;
  });
  handle('network:rotateKey', () => { const n = vault.getSettings().network || {}; vault.updateSettings({ network: { ...n, accessKey: newUniversalKey() } }); return true; });
  handle('network:copyKey', async () => {
    const k = vault.getSettings().network?.accessKey; if (!k) throw new Error('No network access key yet');
    await requireUnlock('copy the network access key'); await copyThenClear(k); return true;
  });
  handle('network:setPasscode', pass => { const n = vault.getSettings().network || {}; vault.updateSettings({ network: { ...n, uiPass: hashPasscode(String(pass || '')) } }); remoteUi?.sessions.clear(); return true; });

  // ---- backup / restore
  handle('backup:create', async (passphrase, locale) => {
    if (!passphrase || String(passphrase).length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters`);
    const owner = win, id = profileId(), revision = lockRevision;
    assertSameUnlockedContext(owner, id, revision);
    await requireUnlock('create a recovery backup');
    assertSameUnlockedContext(owner, id, revision);
    const dir = defaultBackupDir();
    const r = await dialog.showSaveDialog(win, { title: translate(locale, 'Save InfinityKeys recovery backup'), defaultPath: path.join(dir, `InfinityKeys-${new Date().toISOString().slice(0, 10)}.ikbackup`),
      filters: [{ name: translate(locale, 'InfinityKeys backup'), extensions: ['ikbackup'] }] });
    if (r.canceled || !r.filePath) return null;
    assertSameUnlockedContext(owner, id, revision);
    const w = writeBackup(vault, r.filePath, passphrase);
    appendAudit({ event: 'backup_created', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, file: path.basename(w.file) });
    return w;
  });
  handle('backup:restore', async ({ passphrase, mode = 'merge' } = {}, locale) => {
    if (!['merge', 'replace', 'recover'].includes(mode)) throw new Error('Unknown restore mode.');
    if (!passphrase || typeof passphrase !== 'string') throw new Error('Enter your backup passphrase.');
    const owner = win, id = profileId(), revision = lockRevision;
    assertSameUnlockedContext(owner, id, revision);
    await requireUnlock('restore a recovery backup');
    assertSameUnlockedContext(owner, id, revision);
    const r = await dialog.showOpenDialog(owner, { title: translate(locale, 'Restore InfinityKeys backup'), defaultPath: defaultBackupDir(), properties: ['openFile'], filters: [{ name: translate(locale, 'InfinityKeys backup'), extensions: ['ikbackup', 'json'] }] });
    if (r.canceled || r.filePaths.length !== 1) return null;
    assertSameUnlockedContext(owner, id, revision);
    dropLiveKeys();
    const st = fs.statSync(r.filePaths[0]);
    if (!st.isFile() || st.size > 32 * 1024 * 1024) throw new Error('That backup file is too large.');
    const out = restoreBackup(vault, fs.readFileSync(r.filePaths[0], 'utf8'), passphrase, { mode });
    appendAudit({ event: 'backup_restored', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, mode: out.mode });
    noteFacts();
    if (mode !== 'recover') { await startGateway(); schedule(); }
    return out;
  });

  // ---- export / import keys (encrypted .ikexport.json by default; plain JSON and .env only after an extra confirmation)
  handle('export:keys', async ({ format = 'encrypted', password = '', confirm = '' } = {}, locale) => {
    if (!['encrypted', 'plain', 'env'].includes(format)) throw new Error('Unknown export format');
    if (format === 'encrypted' && String(password).length < MIN_EXPORT_PASSWORD) throw new Error(`Use an export password of at least ${MIN_EXPORT_PASSWORD} characters`);
    if (format !== 'encrypted') {
      if (confirm !== 'EXPORT') throw new Error('Type EXPORT to confirm an unencrypted export');
      if (locked) throw new Error('InfinityKeys is locked. Unlock it first.');
      // Fail closed on every platform: Touch ID, Windows Hello, or the app passcode.
      if (unlockMethod() === 'touchid') {
        if (!await confirmForSensitiveAction('export every key without encryption')) throw new Error(PASSCODE_REQUIRED);
      } else await forceAuth('export every key without encryption');
    } else {
      if (locked) throw new Error('InfinityKeys is locked. Unlock it first.');
      // Encrypted export always asks again: the 60s unlock window is not enough.
      await forceAuth('export your keys', { ignoreFresh: true });
    }
    const day = new Date().toISOString().slice(0, 10);
    const name = format === 'encrypted' ? `InfinityKeys-${day}.ikexport.json` : format === 'plain' ? `InfinityKeys-${day}-PLAINTEXT.json` : `InfinityKeys-${day}.env`;
    const filters = format === 'env' ? [{ name: translate(locale, 'Environment file'), extensions: ['env'] }] : [{ name: 'JSON', extensions: ['json'] }];
    const owner = win, id = profileId(), revision = lockRevision;
    const r = await dialog.showSaveDialog(win, { title: format === 'encrypted' ? translate(locale, 'Save encrypted key export') : translate(locale, 'Save UNENCRYPTED key export'), defaultPath: path.join(os.homedir(), 'Documents', name), filters });
    if (r.canceled || !r.filePath) return null;
    assertSameUnlockedContext(owner, id, revision);
    // Raw secrets never go into a Git work tree, where they could be committed (same rule as `infinitykeys env`).
    if (format !== 'encrypted') refuseInGitRepo(r.filePath);
    const payload = buildExport(vault.read(), { appVersion: app.getVersion() });
    const text = format === 'encrypted' ? encryptExport(payload, password) : format === 'plain' ? JSON.stringify(payload, null, 2) + '\n' : toDotEnv(payload);
    writePrivate(r.filePath, text);
    appendAudit({ event: 'keys_exported', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, format, keys: payload.keys.length, file: path.basename(r.filePath) });
    return { file: r.filePath, format, keys: payload.keys.length, credentials: payload.credentials.length, oauthTokens: payload.oauthTokens.length };
  });
  // ---- Remove all data (Settings → Danger zone). Counts only to preview; the removal itself passes the
  // Touch ID / app-passcode gate in authorize() (see policy.js), needs the typed phrase, and is audited.
  handle('data:removePreview', () => ({ ...previewRemoveAll(vault), phrase: CONFIRM_PHRASE, profile: getProfile(profileId())?.name || profileId() }));
  handle('data:removeAll', async (opts = {}) => {
    if (opts.confirm === CONFIRM_PHRASE && chatgpt.state().accounts.length) {   // OpenAI is told while there is still something to tell it with; the removal never waits long for it
      const owner = win, id = profileId(), revision = lockRevision;
      await Promise.race([chatgpt.signOutAll().catch(() => {}), new Promise(r => setTimeout(r, 8000))]);
      assertSameUnlockedContext(owner, id, revision);
    }
    dropLiveKeys();
    const r = removeAllData(vault, { confirm: opts.confirm, keepSafetyCopy: opts.keepSafetyCopy !== false, scopedKeys: !!opts.scopedKeys, history: !!opts.history });
    scans.clear(); leakScans.clear(); clipPending = null;   // import / leak scans can hold secrets
    appendAudit({ event: 'remove_all', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, keys: r.removed.keys, credentials: r.removed.credentials, oauthTokens: r.removed.oauthTokens,
      scopedKeys: r.removed.scopedKeys, history: r.history, safetyCopy: r.safetyCopy ? path.basename(r.safetyCopy) : null });
    remoteAccess.sync();   // the relay is told that the connections are gone
    chainPruned = 0; noteFacts(); updateTray(); send('state:changed', { what: 'keys' });
    return { removed: r.removed, history: r.history, safetyCopy: r.safetyCopy ? path.basename(r.safetyCopy) : null };
  });

  // Key register: metadata-only Markdown (no secrets), same shape as a hand-kept "API Key Register" note.
  handle('register:export', async locale => {
    await requireUnlock('export the key register');
    const owner = win, id = profileId(), revision = lockRevision;
    vault.assignRegisterNumbers();
    const profileName = getProfile(profileId())?.name || 'Default';
    const md = buildRegister(vault.read(), { profileName, appVersion: app.getVersion() });
    const day = new Date().toISOString().slice(0, 10);
    const slug = profileName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Default';
    const r = await dialog.showSaveDialog(win, { title: translate(locale, 'Save key register (no secrets)'), defaultPath: path.join(os.homedir(), 'Documents', `InfinityKeys-Register-${slug}-${day}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (r.canceled || !r.filePath) return null;
    assertSameUnlockedContext(owner, id, revision);
    writePrivate(r.filePath, md);
    const d = vault.read();
    appendAudit({ event: 'register_exported', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, keys: d.keys.length, file: path.basename(r.filePath) });
    return { file: r.filePath, keys: d.keys.length };
  });
  handle('export:import', async ({ password = '' } = {}, locale) => {
    const owner = win, id = profileId(), revision = lockRevision;
    const r = await dialog.showOpenDialog(win, { title: translate(locale, 'Import an InfinityKeys export'), defaultPath: path.join(os.homedir(), 'Documents'), properties: ['openFile'], filters: [{ name: translate(locale, 'InfinityKeys export'), extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    assertSameUnlockedContext(owner, id, revision);
    const st = fs.statSync(r.filePaths[0]);
    if (!st.isFile() || st.size > 32 * 1024 * 1024) throw new Error('That export file is too large.');
    const payload = readExport(fs.readFileSync(r.filePaths[0], 'utf8'), password);
    const out = importExport(vault, payload);
    appendAudit({ event: 'keys_imported', agent: 'app', agentLabel: 'InfinityKeys app', ok: true, encrypted: !!payload.encrypted, added: out.added, skipped: out.skipped, file: path.basename(r.filePaths[0]) });
    await startGateway();
    send('state:changed', { what: 'keys' });
    return { ...out, encrypted: !!payload.encrypted };
  });

  // ---- model picker
  handle('models:list', async (keyId, withPricing) => {
    const k = vault.getKey(keyId);
    if (!k) throw new Error('Key not found');
    return listModels(k, { withPricing: withPricing === true, overrides: vault.getSettings().pricingOverrides || {} });
  });

  // ---- model catalog: public facts about models. Refreshing asks the public lists only, without any key.
  handle('catalog:status', () => catalog.status());
  handle('catalog:refresh', () => catalog.refresh());
  handle('catalog:search', query => {
    const d = vault.read(), r = catalog.search(String(query || '').slice(0, 100), { mine: [...new Set(d.keys.map(k => k.provider))] });
    return { total: r.total, items: r.items.map(m => ({ ...m, providerName: getProvider(m.provider)?.name || m.provider, cost: shownPrice({ provider: m.provider, model: m.id, overrides: d.settings.pricingOverrides, catalog }) })) };
  });

  // ---- Agent Workspace (src/main/agent-workspace.js)
  handle('agentws:state', () => agentWorkspace.state());
  handle('agentws:refresh', () => agentWorkspace.refresh());
  handle('agentws:chats', () => agentWorkspace.chats());
  handle('agentws:chat', id => agentWorkspace.chat(id));
  handle('agentws:rename', (id, title) => agentWorkspace.renameChat(id, title));
  handle('agentws:remove', id => agentWorkspace.removeChat(id));
  handle('agentws:clear', () => agentWorkspace.clearChats());
  handle('agentws:models', keyId => agentWorkspace.models(keyId));
  handle('agentws:send', ({ chatId, text, pick, files, folder } = {}) => {
    const chosen = (Array.isArray(files) ? files : []).slice(0, 8).map(id => attachments.get(id)).filter(Boolean);
    return agentWorkspace.send({ chatId, text, pick, folder, files: chosen }).then(r => { for (const id of files || []) attachments.delete(id); return r; });
  });
  handle('agentws:stop', () => agentWorkspace.stop());
  // ---- the owner's own ChatGPT plan. The page gets account names and states, never a token.
  handle('chatgpt:connect', async (id, locale) => { await chatgpt.connect(id || null, { say: text => translate(locale, text) }); return chatgpt.state(); });
  handle('chatgpt:cancel', () => { chatgpt.cancel(); return chatgpt.state(); });
  handle('chatgpt:models', () => chatgpt.models());
  handle('chatgpt:use', id => { chatgpt.use(id); return chatgpt.state(); });
  handle('chatgpt:signOut', async id => ({ ...await chatgpt.signOut(id), ...chatgpt.state() }));
  handle('chatgpt:remove', id => { chatgpt.remove(id); return chatgpt.state(); });
  handle('chatgpt:welcomed', id => { chatgpt.welcomed(id); return chatgpt.state(); });
  handle('agentws:answer', ({ id, answer } = {}) => agentWorkspace.answer({ id, answer }));
  const testPick = name => !app.isPackaged && process.env[name];   // UI tests can't click a native dialog; an installed app ignores these
  handle('agentws:attach', async locale => {
    const owner = win, id = profileId(), revision = lockRevision;
    const r = testPick('INFINITYKEYS_PICK_FILES') ? { filePaths: JSON.parse(process.env.INFINITYKEYS_PICK_FILES) } : await dialog.showOpenDialog(owner, { title: translate(locale, 'Attach files'), properties: ['openFile', 'multiSelections'] });
    assertSameUnlockedContext(owner, id, revision);
    if (r.canceled) return { files: [], refused: [] };
    const files = [], refused = [];
    for (const f of r.filePaths.slice(0, 8)) {
      try { const a = readAttachment(f, [baseHome(), app.getPath('userData')]), ref = crypto.randomUUID(); attachments.set(ref, a); files.push({ id: ref, name: a.name, kind: a.kind }); } catch (e) { refused.push({ name: path.basename(f), why: e.message }); }
    }
    return { files, refused };
  });
  handle('agentws:detach', id => { attachments.delete(id); });
  handle('agentws:folder', async (chatId, locale) => {
    const owner = win, id = profileId(), revision = lockRevision;
    const r = testPick('INFINITYKEYS_PICK_FOLDER') ? { filePaths: [process.env.INFINITYKEYS_PICK_FOLDER] } : await dialog.showOpenDialog(owner, { title: translate(locale, 'Choose a project folder'), properties: ['openDirectory', 'createDirectory'] });
    assertSameUnlockedContext(owner, id, revision);
    return r.canceled || !r.filePaths[0] ? null : agentWorkspace.setFolder(chatId || null, r.filePaths[0]);
  });
  handle('agentws:closeFolder', chatId => agentWorkspace.setFolder(chatId, null));
  handle('agentws:policy', patch => { agentWorkspace.setPolicy(patch); return agentWorkspace.state(); });
  handle('agentws:access', opts => agentWorkspace.setAccess(opts || {}));
  handle('agentws:reconnect', () => agentWorkspace.reconnect());
  handle('agentws:harness', id => agentWorkspace.setHarness(id));
  handle('agentws:addHarness', async locale => {
    const owner = win, id = profileId(), revision = lockRevision;
    const r = await dialog.showOpenDialog(owner, { title: translate(locale, 'Choose the agent engine\'s folder'), properties: ['openDirectory'] });
    assertSameUnlockedContext(owner, id, revision);
    return r.canceled || !r.filePaths[0] ? null : agentWorkspace.addHarness(r.filePaths[0]);
  });
  handle('agentws:removeHarness', id => agentWorkspace.removeHarness(id));

  // ---- git pre-commit hook
  handle('hooks:install', async locale => {
    const r = await dialog.showOpenDialog(win, { title: translate(locale, 'Choose a git repository'), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const cliPath = path.join(here, '..', 'cli', 'infinitykeys.js');
    return installHook(r.filePaths[0], { nodeCmd: `ELECTRON_RUN_AS_NODE=1 "${process.execPath}"`, cliPath });
  });

  // ---- clipboard watcher save
  handle('clipwatch:save', ({ name, addToChain }) => {
    if (!clipPending || Date.now() - clipPending.at > 10 * 60_000) throw new Error('That copied key is no longer available. Copy it again.');
    const { value, provider } = clipPending; clipPending = null;
    const k = vault.addKey({ name: name || provider, provider, secret: value, tags: ['clipboard'],
      destinationConfirmed: false, destinationSource: 'inferred' });
    if (addToChain && loadProviders().providers.find(p => p.id === provider)?.openaiBaseUrl) vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
    checkOne(vault, k.id).then(r => { send('keys:checked', r); send('state:changed', { what: 'keys' }); }).catch(() => {});
    return k;
  });
  handle('clipwatch:dismiss', () => { clipPending = null; return true; });

  // ---- extra settings
  handle('settings:upgrade', async patch => {
    const s = vault.getSettings();
    if (patch.windowsHello !== undefined && process.platform !== 'win32') throw new Error('Windows Hello is only available on Windows.');
    if (patch.windowsHello === true && s.security?.windowsHello !== true) {
      if (!s.security?.appPass?.hash) throw new Error('Set an app passcode before turning on Windows Hello.');
      if (listProfiles().profiles.length > 1) throw new Error('Use per-profile app passcodes when more than one profile shares this account.');
      if (!await confirmWindowsHello('turn on Windows Hello for InfinityKeys') || locked || !vault.getSettings().security?.appPass?.hash)
        throw new Error('Windows Hello did not verify. Check Windows Settings → Accounts → Sign-in options and try again.');
    }
    const next = {};
    if (patch.spreadLoad !== undefined) next.gateway = { ...(s.gateway || {}), spreadLoad: !!patch.spreadLoad };
    for (const f of ['firstByteStreamSec', 'firstBytePlainSec', 'localFirstByteSec']) {
      if (patch[f] === undefined) continue;
      const n = Math.round(Number(patch[f]));
      next.gateway = { ...(s.gateway || {}), ...(next.gateway || {}), [f]: Number.isFinite(n) && n > 0 ? Math.min(600, n) : undefined };
    }
    if (patch.clipboardWatch !== undefined) next.clipboardWatch = !!patch.clipboardWatch;
    if (patch.webhookUrl !== undefined) next.alerts = { ...(s.alerts || {}), webhookUrl: validWebhookUrl(String(patch.webhookUrl || '').slice(0, 500)) };
    if (patch.autoLockMin !== undefined || patch.touchId !== undefined || patch.windowsHello !== undefined || patch.clipboardClearSec !== undefined) {
      next.security = { ...(vault.getSettings().security || {}), ...(next.security || {}) };
      if (patch.autoLockMin !== undefined) next.security.autoLockMin = Math.max(0, Math.min(240, Number(patch.autoLockMin) || 0));
      if (patch.touchId !== undefined) next.security.touchId = !!patch.touchId;
      if (patch.windowsHello !== undefined) next.security.windowsHello = patch.windowsHello === true;
      if (patch.clipboardClearSec !== undefined) next.security.clipboardClearSec = Math.max(0, Math.min(600, Number(patch.clipboardClearSec) || 0));
    }
    if (patch.monitorUseGateway !== undefined) next.monitorUseGateway = !!patch.monitorUseGateway;
    vault.updateSettings(next);
    setupClipboardWatch();
    return rendererSettings(vault.getSettings());
  });

}

