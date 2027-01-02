import { isManagementSecret } from './token-kind.js';
import { clientBrand, orderClientCards } from './client-brands.js';
import { LANGUAGES, readLocale, translate, writeLocale } from './i18n.js';
import { statusLine, providerBit, visibleTags, shortProviderName } from './status-line.js';
import { serverCardParts } from './server-row.js';
import { sidebarUpdateMode, updateControls } from './update-row.js';
import { isPodKey } from './pod-key.js';
import { isUncensored, namedUncensored, tagUncensored } from './uncensored.js';
import { VAULT_TABS, FILEABLE_CATEGORIES, vaultCategory, vaultCategoryCounts } from './vault-categories.js';
import { suggestChain, testWinners, smartRoutes, chainChanges } from './chain-setup.js';
import { groupModels, GROUP_LABELS, moderationLabel } from './model-groups.js';
import { costLine, durationText, pickModel, responsePerformance, testStatus } from './response-performance.js';
import { limitFields, memberCard, platformList, readLimits } from './member-cards.js';
import { createWorkspace } from './workspace.js';
import { createRemoteConnections } from './remote-connections.js';
// InfinityKeys renderer. All data comes from the main process over window.ik.
const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const modal = $('#modal');
const modalForm = $('#modalForm');
// Platform words for user-facing copy. state.platform comes from the main process; until it loads, assume macOS.
const connectionResults = {
  stopped: 'The gateway is stopped. Restart it, then try again.',
  port_in_use: 'The configured port is already in use. Change the gateway port in Settings → General, then retry with its updated URL.',
  key_rejected: 'The local gateway rejected this profile’s key. Confirm the active profile and restart the gateway, then copy its current key.',
  unreachable: 'InfinityKeys did not get a response from the local gateway. Check the port shown above and restart the gateway.',
  model_missing: 'The gateway responded but did not list auto. Restart the gateway and check the model again.',
  no_targets: 'The gateway accepted the key, but there are no chat-capable keys in the fallback chain. Add one below.',
  none_verified: 'The gateway accepted the key, but no fallback target is marked healthy. Check your provider keys before sending a prompt.',
  restarted: 'The gateway changed during the check. Try again with the current URL.',
  ready: 'The local gateway accepted this profile’s key and lists auto. At least one fallback key is marked healthy. Now send “Reply with OK” from your client to verify a real reply.'
};
let clipWaiting = null;   // a copied key to offer once the open dialog closes
let ukMore = false;   // the two additional universal keys are shown only when asked for (or when one is open)
let ukSlot = 1;   // which of the three universal keys the Universal Key page shows
const routeIcon = path => `<svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const ukSections = [
  ['ukTuning', 'Timing and load', 'M4 7h4m4 0h8M4 17h9m4 0h3M8 4v6h4V4zM13 14v6h4v-6z'],
  ['localModelsPanel', 'Local Models', 'M3 4h18v13H3zM12 17v4m-5 0h10'],
  ['guardrailsPanel', 'Guardrails', 'M12 3l8 3v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6'],
  ['resiliencePanel', 'Provider health', 'M2 12h5l3-8 4 16 3-8h5'],
  ['additionalGatewayKeys', 'Additional gateway keys', 'M14 10a5 5 0 1 1 1 2L6 21H3v-4z'],
  ['routesPanel', 'Smart routing', 'M3 7h3q3 0 6 5t6 5h3m-4-4 4 4-4 4M3 17h3q2 0 3-2m5-6q2-2 4-2h3m-4-4 4 4-4 4'],
  ['combosPanel', 'Combos', 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5'],
  ['gwLogPanel', 'Live activity', 'M4 6h16M4 12h16M4 18h10']
];
const ukInUse = x => x.chain.length > 0 || x.name !== `Universal key ${x.slot}`;
const ukNow = () => state?.universals?.find(u => u.slot === ukSlot) || state?.universals?.[0];
const onMac = () => !state?.platform || state.platform === 'darwin';
const thisMachine = () => (onMac() ? 'this Mac' : state.platform === 'win32' ? 'this PC' : 'this computer');
const ThisMachine = () => thisMachine().replace(/^t/, 'T');
const fileManager = () => (onMac() ? 'Finder' : state.platform === 'win32' ? 'File Explorer' : 'the file manager');
const paletteKey = () => (onMac() ? '⌘K' : 'Ctrl K');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function providerSearchPicker(selectId) {
  return `<div class="provider-search-picker"><button type="button" class="btn sm provider-search-trigger" data-provider-search-toggle="${esc(selectId)}" aria-expanded="false">${routeIcon('M4.500 10.500a6 6 0 1 0 12 0 6 6 0 1 0-12 0M15 15l5 5')} ${esc(tr("Search list"))}</button><div class="provider-search-menu" data-provider-search-menu="${esc(selectId)}" hidden><input type="search" id="${esc(selectId)}Search" placeholder="${esc(tr("Search providers"))}" autocomplete="off" aria-label="${esc(tr("Search providers"))}"><div class="provider-search-results" id="${esc(selectId)}Results" role="listbox" aria-label="${esc(tr("Matching providers"))}"></div></div></div>`;
}
function drawProviderSearch(selectId, query = '') {
  const select = $('#' + selectId), results = $('#' + selectId + 'Results');
  if (!select || !results) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q) { results.innerHTML = `<div class="provider-search-hint">${esc(tr("Type a provider name to search the list."))}</div>`; return; }
  const groups = [...select.querySelectorAll('optgroup')].map(g => ({ label: g.label, options: [...g.querySelectorAll('option')] }));
  const ungrouped = [...select.options].filter(o => !o.disabled && !o.parentElement.matches('optgroup'));
  if (ungrouped.length) groups.push({ label: '', options: ungrouped });
  let count = 0;
  results.innerHTML = groups.map(group => {
    const matches = group.options.filter(o => `${o.textContent} ${o.value}`.toLowerCase().includes(q));
    if (!matches.length) return '';
    count += matches.length;
    return `${group.label ? `<div class="provider-search-group">${esc(tr(group.label))}</div>` : ''}${matches.slice(0, 50).map(o => `<button type="button" role="option" aria-selected="${o.value === select.value}" class="provider-search-option${o.value === select.value ? ' selected' : ''}" data-provider-search-option="${esc(selectId)}" data-provider-value="${esc(o.value)}">${esc(o.textContent)}</button>`).join('')}`;
  }).join('') || `<div class="provider-search-hint">${esc(tr("No providers match that search."))}</div>`;
  if (count > 50) results.insertAdjacentHTML('beforeend', `<div class="provider-search-hint">${esc(tr("Showing the first 50 matches."))}</div>`);
}
// Calls that need the app passcode (Macs without Touch ID) fail with PASSCODE_REQUIRED: ask for it once, then retry.
const call = async (...a) => {
  try { return await window.ik.call(...a); } catch (e) {
    if (e.message !== 'PASSCODE_REQUIRED') throw e;
    const pass = await askPasscode();
    if (pass == null) throw new Error('Cancelled');
    await window.ik.call('auth:passcode', pass);
    return window.ik.call(...a);
  }
};
/** Copy confirmation that matches Settings → Security → Clipboard auto-clear (0 keeps the clipboard). */
function copiedText(done) {
  const sec = Number(state?.settings?.security?.clipboardClearSec ?? 30) || 0;
  return sec > 0 ? `${tr(done)} (${tr('clipboard clears in {n}s').replace('{n}', sec)})` : tr(done);
}
/** Small text prompt (Electron has no window.prompt). Resolves to the text, or null on cancel. */
function askText({ title, body = '', value = '', placeholder = '', okLabel = 'Save', secret = false, extraPass = false }) {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'pass-dialog';
    d.innerHTML = `<form method="dialog"><h2>${esc(tr(title))}</h2>${body ? `<p class="small muted">${body}</p>` : ''}
      <input type="${secret ? 'password' : 'text'}" id="askTxt" aria-label="${esc(tr(placeholder))}" maxlength="40" placeholder="${esc(tr(placeholder))}" value="${esc(value)}" autocomplete="off" required>
      ${extraPass ? '<input type="password" id="askTxt2" data-i18n-label="That profile\'s passcode" aria-label="That profile\'s passcode" data-i18n-placeholder="That profile\'s passcode" placeholder="That profile\'s passcode" autocomplete="off" data-style="margin-top:8px" required>' : ''}
      <div class="row" data-style="margin-top:12px;justify-content:flex-end"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="ok">${esc(tr(okLabel))}</button></div></form>`;
    applyDataStyles(d);
    document.body.appendChild(d);
    d.addEventListener('close', () => { const v = d.returnValue === 'ok' ? { text: d.querySelector('#askTxt').value, pass: d.querySelector('#askTxt2')?.value || '' } : null; d.remove(); resolve(v); });
    d.showModal(); d.querySelector('#askTxt').focus();
  });
}

function askPasscode() {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'pass-dialog'; d.setAttribute('data-lock-prompt', '');
    d.innerHTML = `<form method="dialog"><h2 data-i18n="App passcode">App passcode</h2><p class="small muted" data-i18n="Enter the app passcode for this profile.">Enter the app passcode for this profile.</p>
      <input type="password" id="askPass" aria-label="${esc(tr('App passcode'))}" autocomplete="current-password" data-i18n-placeholder="App passcode" placeholder="App passcode" required>
      <div class="row" data-style="margin-top:12px;justify-content:flex-end"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="ok" data-i18n="Continue">Continue</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener('close', () => { const v = d.returnValue === 'ok' ? d.querySelector('#askPass').value : null; d.remove(); resolve(v); });
    d.showModal(); d.querySelector('#askPass').focus();
  });
}

// The CSP (style-src 'self') blocks inline style="" attributes in rendered HTML. Templates use data-style
// instead, and this applies them through the CSSOM, which the CSP allows.
const SAFE_STYLE_PROP = /^(margin|margin-top|margin-right|margin-bottom|margin-left|padding|padding-top|padding-right|padding-bottom|padding-left|width|min-width|max-width|flex|justify-content|display|font-weight|white-space|border|border-radius|border-color|opacity)$/;
function applyDataStyles(root) {
  if (root.nodeType !== 1) return;
  const els = root.matches?.('[data-style]') ? [root, ...root.querySelectorAll('[data-style]')] : root.querySelectorAll('[data-style]');
  for (const el of els) {
    for (const decl of String(el.dataset.style || '').split(';')) {
      const idx = decl.indexOf(':'); if (idx < 1) continue;
      const prop = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (SAFE_STYLE_PROP.test(prop) && !/url\s*\(|expression\s*\(/i.test(val)) el.style.setProperty(prop, val);
    }
    el.removeAttribute('data-style');
  }
}
function languageStorage() {
  try { return window.localStorage; } catch { return undefined; }
}
let locale = readLocale(languageStorage());
const tr = (label) => translate(locale, label);
// tr() with values: trf('Checking {n}…', { n: 3 }). The values go in after the translation and are not translated.
const trf = (label, values) => tr(label).replace(/\{(\w+)\}/g, (slot, name) => (name in values ? values[name] : slot));
// Same, as HTML: **bold** and `code` in the text become tags, and everything else is escaped.
const trb = (label, values = {}) => esc(trf(label, values)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<span class="mono">$1</span>');
// A health result in the chosen language, cut to one line without key echoes or addresses.
const statusText = (message) => tr(statusLine(String(message || '').includes(' — ') ? message : tr(message || '')));
// The same choice in two places: Settings, and the lock screen before anything is unlocked.
const LANGUAGE_SELECTS = '#desktopLanguage, #lockLanguage';
const languageOptions = () => Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}" lang="${code}"${code === locale ? ' selected' : ''}>${name}</option>`).join('');
const I18N_SELECTOR = `[data-i18n], [data-i18n-label], [data-i18n-placeholder], [data-i18n-title], ${LANGUAGE_SELECTS}`;
function applyLocale(root) {
  if (root.nodeType !== 1) return;
  const elements = root.matches(I18N_SELECTOR) ? [root, ...root.querySelectorAll(I18N_SELECTOR)] : root.querySelectorAll(I18N_SELECTOR);
  for (const el of elements) {
    if (el.matches(LANGUAGE_SELECTS)) el.value = locale;
    if (el.dataset.i18n) {
      const translated = tr(el.dataset.i18n);
      if (el.textContent !== translated) el.textContent = translated;
      el.lang = translated === el.dataset.i18n ? 'en' : locale;
    }
    if (el.dataset.i18nLabel) el.setAttribute('aria-label', tr(el.dataset.i18nLabel));
    if (el.dataset.i18nPlaceholder) el.setAttribute('placeholder', tr(el.dataset.i18nPlaceholder));
    if (el.dataset.i18nTitle) el.title = tr(el.dataset.i18nTitle);
  }
}
// Copy the words of a freshly drawn copy onto the same page. Fields, focus and scrolling are not touched.
function copyWords(live, fresh) {
  if (live.nodeType === 3) { if (live.nodeValue !== fresh.nodeValue) live.nodeValue = fresh.nodeValue; return; }
  if (live.nodeType !== 1) return;
  for (const name of ['title', 'aria-label', 'placeholder', 'alt']) if (live.hasAttribute(name) && fresh.hasAttribute(name)) live.setAttribute(name, fresh.getAttribute(name));
  if (live.dataset.i18n) return;   // applyLocale has done it, and a Show button may say Hide by now
  const from = [...fresh.childNodes], to = [...live.childNodes];
  if (from.length === to.length && from.every((n, i) => n.nodeName === to[i].nodeName)) to.forEach((n, i) => copyWords(n, from[i]));
}
function translateSettings() {
  if (!main.querySelector('.settings-layout')) return;
  const copy = document.createElement('template');
  copy.innerHTML = updateBanner() + views.settings();
  const network = networkShown.get($('#networkPanel'));
  if (network) copy.content.querySelector('#networkPanel').innerHTML = networkHTML(network);
  for (const part of ['.update-banner', '.head', '.settings-layout']) {
    const live = main.querySelector(part), fresh = copy.content.querySelector(part);
    if (live && fresh) { applyLocale(fresh); copyWords(live, fresh); }
  }
}
document.documentElement.lang = locale;
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) {
  applyDataStyles(n);
  applyLocale(n);
} }).observe(document.documentElement, { childList: true, subtree: true });
applyDataStyles(document.body);
applyLocale(document.body);

let state = null;
// A dialog, draft or test result must never follow the user into a new session.
let sessionEpoch = 0;
const sessionActive = epoch => epoch === sessionEpoch && !!state && !state.locked && !state.sealed;
let providers = { providers: [] };
let migrationStatus = null;
let writeGrants = [];
let pendingFeed = [];
let storageList = { storage: [] };
let view = 'home';   // the app opens on Home
const ACTIVITY_VIEWS = ['spend', 'audit', 'monitor'];
let lastActivity = 'audit';   // Remember Usage, Keys Audit or Agent Monitor.
let provFilter = { q: '', cat: 'all', freeOnly: true, sort: 'recommended' };
const provModels = new Map();
let freeModelCatalog = { loaded: false, loading: false, error: '', fetchedAt: null, models: [] };
let freeModelFilter = { q: '', modality: 'all', sort: 'name' };
let monitorLive = '';
let spendPeriod = 'today';
let vaultQuery = '';
let vaultStateFilter = 'all';
let vaultCategoryFilter = 'regular';
// Which Vault disclosures are open. Kept across a redraw, cleared with the profile.
let vaultOpen = { protect: false, moreBroken: false, other: false };
let vaultPick = {};            // the key picked in each Vault tab: { regular: id, … }
let vaultDetailOpen = false;   // only an explicit selection opens key details
let vaultListTop = 0;          // where the narrow page was scrolled to when a key was opened
let perf = null;               // response times of the key on show: { keyId, epoch, data, model, source, … }. Never outlives a lock or profile.
let palIdx = 0;
/** Link a key to the Thunder or RunPod server behind it. */
function serverLinkModal(key) {
  const cur = key.server || {};
  const accounts = state.keys.filter(k => ['thundercompute', 'runpod'].includes(k.provider) && k.id !== key.id && !isPodKey(k));
  const host = cur.host || (key.provider === 'runpod' ? 'runpod' : 'thunder');
  const field = (name, label, value, hint = '') => `<label for="sl_${name}">${esc(tr(label))}</label>
    <input type="text" id="sl_${name}" name="${name}" value="${esc(value ?? '')}" placeholder="${esc(hint)}" autocomplete="off" spellcheck="false">`;
  const d = document.createElement('dialog'); d.className = 'pass-dialog';
  d.innerHTML = `<form><h2>${esc(tr('Link server'))}${tr(': ')}${esc(key.name)}</h2>
    <label for="sl_host">${esc(tr('Host'))}</label>
    <select id="sl_host" name="host"><option value="thunder">Thunder Compute</option><option value="runpod">RunPod</option></select>
    <label for="sl_account">${esc(tr('Account key'))}</label>
    <select id="sl_account" name="accountKeyId"></select>
    <div data-host="thunder">${field('snapshotName', 'Snapshot name', cur.snapshotName)}${field('port', 'Port', cur.port, '8000')}
      ${field('gpuType', 'GPU type', cur.gpuType, 'a6000')}${field('numGpus', 'GPU count', cur.numGpus, '1')}
      ${field('cpuCores', 'CPU cores', cur.cpuCores, '6')}${field('diskGb', 'Disk (GB)', cur.diskGb, '100')}</div>
    <div data-host="runpod">${field('podId', 'Pod ID', cur.podId)}</div>
    ${field('idleMinutes', 'Stop after idle minutes', cur.idleMinutes ?? 20, '0 = off')}
    <p class="small muted">${esc(tr('Only requests through InfinityKeys count as use. Auto-stop needs this app open on this profile and your computer awake.'))}</p>
    <p class="small status-msg" data-error role="alert"></p>
    <div class="row" data-style="margin-top:14px;justify-content:flex-end"><button class="btn" type="button" data-cancel>${esc(tr('Cancel'))}</button><button class="btn primary" type="submit">${esc(tr('Save'))}</button></div></form>`;
  applyDataStyles(d);
  document.body.appendChild(d);
  const $d = (sel) => d.querySelector(sel);
  const input = (name) => $d(`[name="${name}"]`);

  // Fill the Thunder hardware from the running server, when the key's address names one.
  const detect = async () => {
    if (input('host').value !== 'thunder' || !input('accountKeyId').value) return;
    const found = await call('servers:detect', key.id, input('accountKeyId').value).catch(() => null);
    if (found) for (const [name, v] of Object.entries(found)) if (!input(name).value) input(name).value = v;
  };
  const showHost = () => {
    const h = input('host').value;
    for (const part of d.querySelectorAll('[data-host]')) part.hidden = part.dataset.host !== h;
    const mine = accounts.filter(a => a.provider === (h === 'thunder' ? 'thundercompute' : 'runpod'));
    input('accountKeyId').innerHTML = mine.length ? mine.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')
      : `<option value="">${esc(tr('Add your account key to the vault first'))}</option>`;
    if (mine.some(a => a.id === cur.accountKeyId)) input('accountKeyId').value = cur.accountKeyId;
    detect();
  };
  input('host').value = host;
  input('host').addEventListener('change', showHost);
  input('accountKeyId').addEventListener('change', detect);
  $d('[data-cancel]').addEventListener('click', () => d.close());
  d.addEventListener('close', () => d.remove());
  $d('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.target));
    if (values.port === '') delete values.port;
    if (values.idleMinutes === '') delete values.idleMinutes;
    try { await call('servers:link', key.id, values); d.close(); await refresh(); }
    catch (err) { $d('[data-error]').textContent = tr(err.message); }
  });
  showHost();
  d.showModal();
}

/** only: something to read, with nothing to cancel. */
function confirmModal({ title, body = '', confirmLabel = 'Confirm', danger = false, only = false }) {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'pass-dialog';
    d.innerHTML = `<form method="dialog"><h2>${esc(tr(title))}</h2>${body ? `<p class="small muted">${body}</p>` : ''}
      <div class="row" data-style="margin-top:14px;justify-content:flex-end">${only ? '' : '<button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button>'}<button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(tr(confirmLabel))}</button></div></form>`;
    applyDataStyles(d);
    document.body.appendChild(d);
    d.addEventListener('close', () => { const ok = d.returnValue === 'ok'; d.remove(); resolve(ok); });
    d.showModal();
    d.querySelector(danger ? '[value="cancel"]' : '[value="ok"]')?.focus();
  });
}
function clearRevealedSecrets() {
  if (state?.keys) {
    for (const cell of document.querySelectorAll('[data-secret]')) {
      const k = state.keys.find(x => x.id === cell.dataset.secret);
      if (k) cell.textContent = k.masked;
    }
  }
  const uk = $('#ukey');
  if (uk && ukNow()) uk.textContent = ukNow().masked;
}
const noteSnippet = (s, n = 56) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const noteLine = (s) => {
  const t = String(s || '').trim();
  if (!t) return '';
  return `<div class="small muted notes-snip" title="${esc(t)}">${esc(noteSnippet(t))}</div>`;
};
// InfinityKeys logo mark (replaces the old glowing orb on the lock screens and the drop zone).
// Stroke gradient references the sidebar's #ikg definition; the stop colors follow the theme via .ik-s1/.ik-s2/.ik-s3.
const ikMark = (cls) => `<svg viewBox="70 40 260 160" class="${cls}" aria-hidden="true"><g fill="none" stroke="url(#ikg)" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M200 120c-27-36-45-49.5-67.5-49.5a49.5 49.5 0 0 0 0 99c22.5 0 40.5-13.5 67.5-49.5Zm0 0c27 36 45 49.5 67.5 49.5a49.5 49.5 0 0 0 0-99c-22.5 0-40.5 13.5-67.5 49.5Z"/><path class="ik-eye" stroke-width="31" d="M267.5 120h.01"/></g></svg>`;
// The list and the status selector use the same matching rules.
function matchesVaultStatus(k, filter) {
  if (filter === 'all') return true;
  if (filter === 'retired') return isRetired(k);
  if (filter === 'attention') return isBad(k);
  return !isRetired(k) && (k.status?.state || 'unchecked') === filter;
}
const vaultPool = () => state.keys.filter(k => matchesVaultStatus(k, vaultStateFilter));
function providerCatOfKey(k) { return (providers.providers || []).find(p => p.id === k.provider)?.category || ''; }
function savedProviderKeys() { return state.keys.filter(k => k.category === 'providers'); }
// Saved provider keys remain a filing category, accessible in Free Providers.
const VAULT_SECTIONS = [
  ...VAULT_TABS.filter(tab => !['providers', 'secrets'].includes(tab.id)),
  VAULT_TABS.find(tab => tab.id === 'secrets'),
  { id: 'providers', label: 'Free Providers' }
];
const vaultPage = id => id === 'tokens' || id === 'providers';
const VAULT_TAB_ICONS = {
  providers: '<path d="M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8"/><path d="M3 8h18v4H3zM12 8v13"/><path d="M12 8S10.5 3 8 3a2.5 2.5 0 0 0 0 5zM12 8s1.5-5 4-5a2.5 2.5 0 0 1 0 5z"/>',
  regular: '<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8m-3-3 3-3m-1 5 3-3"/>',
  uncensored: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2m-3 9v3"/>',
  scrapers: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  tokens: '<path d="M12 3 21 8v8l-9 5-9-5V8z"/><circle cx="12" cy="12" r="2"/>',
  secrets: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  ssh: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
};
const vaultTabs = (cur) => {
  const counts = vaultCategoryCounts(vaultPool(), providerCatOfKey);
  // The Tokens page lists saved tokens (kept apart from keys) as well as keys filed as tokens, so count both.
  counts.tokens = state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === 'tokens').length + (state.oauthTokenCount || 0);
  const tab = ({ id, label }) => {
    const opensPage = vaultPage(id);
    const selected = opensPage ? cur === id : cur === 'vault' && vaultCategoryFilter === id;
    // The catalog can be browsed even when there are no saved provider keys.
    const count = id === 'providers' ? null : counts[id];
    return `<button type="button" role="tab" ${opensPage ? 'data-goto' : 'data-vault-cat'}="${id}" aria-selected="${selected}"${count === 0 ? ' data-empty="1"' : ''}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${VAULT_TAB_ICONS[id]}</svg>
      <span data-i18n="${esc(label)}">${esc(label)}</span>${count && id !== 'tokens' ? `<span class="pill">${count}</span>` : ''}</button>`;
  };
  return `<div class="subtabs vault-tabs" role="tablist" data-i18n-label="Vault sections" aria-label="Vault sections">${VAULT_SECTIONS.map(tab).join('')}</div>`;
};
const diagnosticsTabs = (cur) => `<div class="subtabs diagnostics-tabs workspace-tabs" role="tablist" data-i18n-label="Security &amp; Diagnostics" aria-label="Security &amp; Diagnostics">
  <button type="button" role="tab" data-goto="leaks" aria-selected="${cur === 'leaks'}"><span data-i18n="Leak Scan">Leak Scan</span></button>
  <button type="button" role="tab" data-goto="diagnostics" aria-selected="${cur === 'diagnostics'}"><span data-i18n="Diagnostics">Diagnostics</span></button></div>`;
// Bold, consistent section headings in Settings.
const SEC_IC = {
  profiles: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c2.4.2 4.2 1.8 5 4.8"/>',
  appearance: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  general: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  tailscale: '<circle cx="5" cy="5" r="1.6"/><circle cx="12" cy="5" r="1.6"/><circle cx="19" cy="5" r="1.6"/><circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/><circle cx="5" cy="19" r="1.6"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/><circle cx="19" cy="19" r="1.6"/>',
  security: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  export: '<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 21h14"/>',
  backup: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  git: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 8v8M18 11c0 4-6 3-12 5"/>',
  danger: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'
};
// Show/Hide button for a password field, so you can check what you typed before saving it. Handled by case 'togglePw'.
const pwShow = (id) => `<button type="button" class="btn sm pw-show" data-act="togglePw" data-for="${id}" aria-pressed="false" aria-controls="${id}" data-i18n-title="Show what you typed" title="Show what you typed" data-i18n="Show">Show</button>`;
const secH = (ico, title, extra = '') => `<h2 class="sec-h"><span class="sec-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SEC_IC[ico] || ''}</svg></span><span class="grow" data-i18n="${title}">${title}</span>${extra}</h2>`;
let leak = { roots: null, includeGit: false, running: false, result: null, selected: new Set(), filter: 'all' };
let honeyMinted = null;   // plaintext of a just-created honey token, shown once
let auditFilter = { q: '', agent: '', provider: '', status: '', event: '' };
let additionalGatewayKeysOpen = false;
let localModelsOpen = false;
let mintedKey = null;   // plaintext of a just-minted scoped key, shown once
const rate = (n) => (locale === 'fr-CA' && typeof n === 'number' ? n.toLocaleString(locale, { maximumFractionDigits: 6 }) : n);   // 0,15 and not 0.15
const money = (n) => (n == null ? '—' : locale === 'fr-CA'
  ? n.toLocaleString(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: n && n < .01 ? 4 : 2, maximumFractionDigits: 4 })
  : n === 0 ? '$0.00' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const fmtInt = (n) => Number(n || 0).toLocaleString(locale);
const dateOnly = (iso) => (iso ? new Date(iso).toLocaleDateString(locale) : '—');
// When a key, token or credential was added to the vault (stamped by the vault itself at that moment): "Nov 19, 2026, 3:42 PM".
const stamp = (iso) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
const addedLine = (iso) => stamp(iso) ? `<div class="small muted added-line" title="${esc(new Date(iso).toLocaleString(locale))}">${esc(tr('Added'))} ${esc(new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }))}<span class="added-time">, ${esc(new Date(iso).toLocaleTimeString(locale, { timeStyle: 'short' }))}</span></div>` : '';

const BAD = ['invalid', 'no_credits', 'provider_down', 'error'];
// Register lifecycle: superseded / revoked keys are "retired" (never used, never checked, never "to swap").
const isRetired = (k) => !!k?.lifecycle && k.lifecycle !== 'active';
const isBad = (k) => !isRetired(k) && BAD.includes(k?.status?.state ?? k?.state);
const regLabel = (n) => (n ? `K-${String(n).padStart(3, '0')}` : '');
const LIFE_LABEL = { active: 'Active', superseded: 'Superseded', revoked: 'Revoked' };
const lifeBadge = (l) => `<span class="badge life-${esc(l)}">${esc(tr(LIFE_LABEL[l] || l))}</span>`;
const STATE_LABEL = { valid: 'Valid', invalid: 'Invalid', rate_limited: 'Rate-limited', no_credits: 'No credits', provider_down: 'Provider down', error: 'Error', unchecked: 'Unchecked' };
// Keys being health-checked right now (pushed by the main process). A badge given the key's id shows "Checking…" while one is running.
let checking = new Set();
// The tiles and filters count keys, so their words are plural in Spanish and French; one key gets these.
const ONE_KEY = { es: { valid: 'Válida', invalid: 'No válida' }, 'fr-CA': { valid: 'Valide', invalid: 'Non valide', unchecked: 'Non vérifiée' } };
const oneKeyState = (s) => ONE_KEY[locale]?.[s] || tr(STATE_LABEL[s] || s);
const countedState = (s, n) => (n === 1 ? oneKeyState(s) : tr(STATE_LABEL[s] || s));
const badge = (s = 'unchecked', id = null) => id && checking.has(id)
  ? `<span class="badge s-checking" role="status"><i class="spin" aria-hidden="true"></i>${esc(tr('Checking…'))}</span>`
  : `<span class="badge s-${esc(s)}">${esc(oneKeyState(s))}</span>`;
const ago = (iso) => {
  if (locale !== 'en') return iso ? when(iso) : tr('Never');
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`; return `${Math.round(s / 86400)}d ago`;
};
const routeModel = k => k.model || providers.providers.find(p => p.id === k.provider)?.defaultModel || tr('Default model');
const onChatgptPlan = (id) => /^chatgpt-plan(\/|$)/.test(id || '');   // no price: it comes out of the owner's own plan
const provName = (id) => (id === 'chatgpt-plan' ? tr('ChatGPT plan') : providers.providers.find(p => p.id === id)?.name || id);
// Provider dropdowns list A to Z by name, with "Custom API key" last.
const providersAZ = () => [...providers.providers].sort((a, b) => (a.id === 'custom') - (b.id === 'custom')
  || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
const provShort = (id) => shortProviderName(provName(id));
// What sits under a key's name: short provider only when the name does not already say it, then environment, user tags, chain position.
const keyMeta = (name, providerId, { environment = '', tags = [], inChain = false, chainPosition = null } = {}) => {
  const bits = [];
  const bit = providerBit(name, provName(providerId));
  if (bit) bits.push(esc(bit));
  if (environment) bits.push(`<span class="tag env">${esc(environment)}</span>`);
  for (const t of visibleTags(tags)) bits.push(`<span class="tag">${esc(t)}</span>`);
  if (inChain) bits.push(`<span class="pill">${esc(tr('chain #{n}').replace('{n}', () => chainPosition))}</span>`);
  return bits.length ? `<div class="row small muted">${bits.join(' ')}</div>` : '';
};

// What a health check found, in one line for the toast: a single key says why, several say how many of each.
function checkSummary(results = []) {
  const list = (results || []).filter(r => r && !r.cloud);
  if (!list.length) return tr('Nothing to check yet');
  if (list.length === 1) {
    const r = list[0], msg = statusText(r.message);
    return `${r.name}${tr(': ')}${oneKeyState(r.state)}${msg ? ` — ${msg}` : r.latencyMs ? ` · ${r.latencyMs}ms` : ''}`;
  }
  const n = {}; for (const r of list) n[r.state] = (n[r.state] || 0) + 1;
  return `${tr('Checked {n} keys').replace('{n}', fmtInt(list.length))}${tr(': ')}${Object.entries(n).map(([k, v]) => `${v} ${countedState(k, v).toLocaleLowerCase(locale)}`).join(', ')}`;
}
/** "Backup saved. Keys: 3 · Credentials: 1", from the counts that come back. */
function savedCounts(done, r) {
  const counts = [['Keys: {n}', r.keys], ['Items: {n}', r.items], ['Credentials: {n}', r.credentials], ['OAuth tokens: {n}', r.oauthTokens || undefined],
    ['Already in the vault: {n}', r.inVault || undefined], ['Skipped: {n}', r.skipped || undefined]];
  return `${tr(done)} ${counts.filter(([, n]) => n !== undefined).map(([label, n]) => trf(label, { n: fmtInt(n) })).join(' · ')}`;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = tr(msg); t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), Math.min(7000, 2600 + String(msg).length * 40));
}
async function safely(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message); throw e; }
}

/** Searches, filters and scan results belong to one profile; the next one starts clean. */
function resetProfileView() {
  vaultQuery = ''; vaultStateFilter = 'all'; vaultCategoryFilter = 'regular';
  vaultOpen = { protect: false, moreBroken: false, other: false };
  vaultPick = {}; vaultDetailOpen = false; vaultListTop = 0;
  provFilter = { q: '', cat: 'all', freeOnly: true, sort: 'recommended' };
  freeModelFilter = { q: '', modality: 'all', sort: 'name' };
  auditFilter = { q: '', agent: '', provider: '', status: '', event: '' };
  leak = { roots: null, includeGit: false, running: false, result: null, selected: new Set(), filter: 'all' };
  honeyMinted = null; monitorLive = '';
  migrationStatus = null; writeGrants = [];
}
async function refresh() {
  const next = await call('state:get');
  if (next.locked || next.sealed || next.profile?.id !== state?.profile?.id) { mintedKey = null; provModels.clear(); agentTestKey = ''; agentTestModel = ''; agentTestResult = null; }
  if (next.locked || next.sealed) honeyMinted = null;
  const changed = state && next.profile?.id !== state.profile?.id;
  const justLocked = (next.locked || next.sealed) && !state?.locked && !state?.sealed;
  if (changed || justLocked) {
    sessionEpoch++;
    workspace.reset();
    remoteConnections.reset();
    closePalette();
    closeNavDrawer();
    if (changed) closeDialogsForLock(true);
    $('#palQ').value = '';
    $('#palList').replaceChildren();
    $('#palQ').removeAttribute('aria-activedescendant');
    $('#toast').textContent = '';
    orderDrag = null;
    dragDepth = 0;
    document.body.classList.remove('dragging');
    chainSetup = ukDraft = imp = perf = null;
    chainTests = { profile: null, byKey: {} };
    chainRun = null; ukRefocus = '';
    for (const id of Object.keys(workflowSays)) delete workflowSays[id];
    agentTestBusy = false;
    agentSetupCache = mcpInfoCache = null;
  }
  if (changed) {
    resetProfileView();
    ukSlot = 1;
    additionalGatewayKeysOpen = false;
  }
  state = next;
  checking = new Set(state.checking || []);
  renderProfileSwitch();
  renderPaletteHint();
  const gw = $('#gwStatus'); if (gw) gw.innerHTML = gatewayStatusHTML(state.gateway);
  render();
  remoteConnections.load();   // also shows a connection request that waited for the unlock
}

// Keep the keyboard shortcut in the search button's tooltip.
function renderPaletteHint() {
  const b = $('#navPalBtn'); if (!b) return;
  b.title = `${tr('Search')} (${paletteKey()})`;
  b.setAttribute('aria-label', tr('Search'));
  const key = b.querySelector('.nav-pal-key'); if (key) key.textContent = paletteKey();
  b.setAttribute('aria-keyshortcuts', onMac() ? 'Meta+K' : 'Control+K');
}

// Gateway status (dot + text), shown in Settings → General; the sidebar no longer carries it.
function gatewayStatusHTML(g) {
  return g.running
    ? `<span class="dot on"></span>${esc(tr('Gateway on'))} :${esc(g.port)}`
    : `<span class="dot off"></span>${esc(tr('Gateway off'))}${g.error ? ` — ${esc(tr(g.error))}` : ''}`;
}

// Home summary only. The Vault uses a status selector beside search.
const HEALTH_SEGS = [['valid', 'Valid'], ['rate_limited', 'Rate-limited'], ['no_credits', 'No credits'], ['provider_down', 'Provider down'], ['unchecked', 'Unchecked'], ['error', 'Error'], ['invalid', 'Invalid']];
const vaultKeySearchText = (k) => [k.name, k.provider, provName(k.provider), k.notes, k.purpose, k.environment, k.lifecycle, regLabel(k.regNo), ...(k.tags || [])].join('\n').toLowerCase();
function keyDestinationUrl(k) {
  const p = (providers.providers || []).find(x => x.id === k.provider);
  return k.check?.url || k.baseUrl || p?.check?.url || p?.openaiBaseUrl || p?.anthropicBaseUrl || p?.gemini || '';
}
function destinationWarning(k) {
  if (k?.destinationConfirmed !== false) return '';
  const destination = keyDestinationUrl(k) || provName(k.provider);
  return `<div class="warnline small" role="alert" data-style="margin:8px 0"><b>${esc(tr('Destination unconfirmed'))}</b> · <span class="mono">${esc(destination)}</span> · ${esc(tr('Confirm this destination before InfinityKeys checks or routes this key.'))} <button type="button" class="btn sm" data-act="confirmKeyDest" data-id="${esc(k.id)}">${esc(tr('Confirm destination'))}</button></div>`;
}
function vaultKeyGroup(id, keys, heading, q = '') {
  // One row per key, in aligned columns: who it is, how its last check went, and its buttons. A linked server gets a
  // strip of its own underneath, with the server's buttons.
  const cardOf = (k) => {
    const txt = vaultKeySearchText(k);
    const hide = q && !txt.includes(q);
    const srv = serverCardParts(k, esc, tr);
    return `
    <div class="keycard${isRetired(k) ? ' retired' : ` st-${esc(k.status?.state || 'unchecked')}`}" data-vault-row="${esc(txt)}"${hide ? ' hidden' : ''}>
      <div class="keycard-no">${k.regNo ? `<span class="regno">${esc(regLabel(k.regNo))}</span>` : ''}</div>
      <div class="keycard-main">
      <div class="keycard-top"><span class="key-name">${esc(k.name)}</span>${keyMeta(k.name, k.provider, k)}${isRetired(k) ? lifeBadge(k.lifecycle) : ''}
        </div>
      <div class="keycard-body">
        ${isRetired(k) ? '' : `<span class="mono small muted" data-secret="${esc(k.id)}">${esc(k.masked)}</span>`}
        ${k.purpose ? `<div class="small purpose-line" title="${esc(tr('Purpose'))}">↳ ${esc(noteSnippet(k.purpose, 70))}</div>` : ''}
        ${noteLine(k.notes)}
        ${addedLine(k.createdAt)}
        ${isBad(k) && looksOAuth(k.name) ? `<a href="#" class="keylink small" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(k.provider))}" data-name="${esc(k.name)}">${esc(tr('Where to get a new token ↗'))}</a>` : isBad(k) && k.keyPage ? `<a href="#" class="keylink small" data-open="${esc(k.keyPage)}">${esc(trf('Get a new {provider} key ↗', { provider: provShort(k.provider) }))}</a>` : ''}
      </div>
      ${srv.panel}
      <div class="keycard-foot">
        ${k.token ? `<div class="keycard-status"><span class="badge s-token">${esc(tr("Token"))}</span><span class="small muted status-msg">${esc(tr('Not an API key, so it is not health-checked.'))}</span><a href="#" class="keylink small" data-act="moveTokens" data-ids="${esc(k.id)}">${esc(tr('Move to Tokens'))}</a></div>`
        : isRetired(k) ? `<div class="keycard-status"><span class="small muted status-msg">${esc(k.lifecycleAt ? trf('Not used or checked since {date}', { date: dateOnly(k.lifecycleAt) }) : tr('Not used or checked'))}</span></div>`
        : `<div class="keycard-status">${badge(k.status?.state, k.id)}<span class="small muted">${esc(ago(k.status?.checkedAt))}${k.status?.latencyMs ? ` · ${k.status.latencyMs}ms` : ''}</span>${!checking.has(k.id) && statusText(k.status?.message) ? `<span class="small muted status-msg">${esc(statusText(k.status?.message))}</span>` : ''}</div>`}
        <div class="row actions">
          ${srv.link}
          ${isBad(k) && !k.token ? `<button class="btn sm swap" data-act="swap" data-id="${esc(k.id)}">${esc(tr('Swap ↗'))}</button>` : ''}
          ${isBad(k) && !k.token ? '' : `<button class="btn sm" data-act="copy" data-id="${esc(k.id)}">${esc(tr("Copy"))}</button>
          <button class="btn sm" data-act="reveal" data-id="${esc(k.id)}">${esc(tr("Show"))}</button>`}
          ${k.token ? '' : `<button class="btn sm" data-act="check" data-id="${esc(k.id)}" ${checking.has(k.id) ? 'disabled' : ''}>${esc(tr(checking.has(k.id) ? 'Checking…' : 'Check'))}</button>`}
          <button class="btn sm" data-act="edit" data-id="${esc(k.id)}" data-i18n="Edit">Edit</button>
          <details class="row-more"><summary aria-label="${esc(tr('More actions'))}${tr(': ')}${esc(k.name)}" title="${esc(tr('More actions'))}">⋯</summary>
            <div class="row-more-menu"><button class="btn sm danger" data-act="delete" data-id="${esc(k.id)}">${esc(tr("Delete"))}</button></div></details>
        </div>
      </div>
      </div>
    </div>`;
  };
  return keys.length ? `<section data-vault-group="${id}"${keys.some(k => !q || vaultKeySearchText(k).includes(q)) ? '' : ' hidden'}>
      <h2 class="vault-group-h sr-only"><span>${esc(tr(heading))}</span><span class="count">${keys.length} ${esc(tr(keys.length === 1 ? 'key' : 'keys'))}</span></h2>
      <div class="keycards">${keys.map(cardOf).join('')}</div></section>` : '';
}

// ---- the Vault's split pane: every key of one tab on the left, the picked one on the right
const initialOf = (name) => `<span class="vtile" aria-hidden="true">${esc(([...String(name || '').trim()][0] || '?').toUpperCase())}</span>`;
/** A moment in words, in the app's language: "5 minutes ago". */
const when = (t) => {
  const s = Math.round((new Date(t) - Date.now()) / 1000); if (!t || !Number.isFinite(s)) return '–';
  const a = Math.abs(s); if (a < 60) return tr('just now');
  const [n, unit] = a < 3600 ? [60, 'minute'] : a < 86400 ? [3600, 'hour'] : [86400, 'day'];
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(s / n), unit);
};
const keyState = (k) => (k.token ? `<span class="badge s-token">${esc(tr('Token'))}</span>` : isRetired(k) ? lifeBadge(k.lifecycle) : badge(k.status?.state, k.id));
// Provider validation time is independent of the prompt measurements in Response Performance.
function checkDuration(key) {
  const ms = key?.status?.latencyMs;
  return Number.isFinite(ms) && ms >= 0 && !key.token && !isRetired(key) ? `${ms} ms` : '';
}
// The Vault lists credentials. Sort a local copy independently of every routing slot.
function vaultRows(keys, q, picked) {
  const names = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const sorted = [...keys].sort((a, b) => names.compare(a.name, b.name));
  const entry = picked || sorted.find(k => !q || vaultKeySearchText(k).includes(q));
  return `<div class="vcolumns" aria-hidden="true"><span>${esc(tr('Name'))} ↑</span><span class="vwide">${esc(tr('API key'))}</span>
      <span>${esc(tr('Status'))}</span><span class="vwide">${esc(tr('Check time'))}</span><span class="vwide">${esc(tr('Last checked'))}</span></div>
    <ul class="vrows" role="list">${sorted.map(k => vaultRow(k, q, k === picked, k === entry)).join('')}</ul>`;
}
function vaultRow(k, q, on, tabStop) {
  const txt = vaultKeySearchText(k);
  const provider = provShort(k.provider);
  const subtitle = [provider !== k.name ? provider : '', regLabel(k.regNo)].filter(Boolean).join(' · ');
  const elapsed = checkDuration(k) || '–';
  const checked = k.status?.checkedAt ? when(k.status.checkedAt) : tr('Never');
  return `<li class="vrow${isRetired(k) ? ' retired' : ''}" data-vault-row="${esc(txt)}"${q && !txt.includes(q) ? ' hidden' : ''}>
    <button type="button" class="vrow-open" id="vk-${esc(k.id)}" data-act="vaultPick" data-id="${esc(k.id)}" aria-current="${on}" aria-expanded="${on}" aria-controls="vaultDetail" tabindex="${tabStop ? 0 : -1}">
      <span class="vrow-name">${initialOf(k.name)}<span class="vrow-text"><span class="key-name">${esc(k.name)}${k.destinationConfirmed === false ? ` <span class="small warnline">⚠ ${esc(tr('Destination unconfirmed'))}</span>` : ''}</span><span class="small muted vrow-sub">${esc(subtitle)}</span></span></span>
      <span class="vwide mono">${esc(k.masked)}</span>${keyState(k)}
      <span class="vwide"><span class="sr-only">${esc(tr('Check time'))} </span>${esc(elapsed)}</span>
      <span class="vwide">${esc(checked)}</span></button>
    ${isBad(k) && !k.token ? '<span class="vrow-copy"></span>' : `<button type="button" class="uk-icon vrow-copy" data-act="copy" data-id="${esc(k.id)}" tabindex="${tabStop ? 0 : -1}" aria-label="${esc(tr('Copy'))}${tr(': ')}${esc(k.name)}" title="${esc(tr('Copy'))}">${routeIcon('M9 9h11v11H9zM5 15H4V4h11v1')}</button>`}</li>`;
}
/** Models this key answers with: set in a fallback chain, or seen in recent requests. */
function modelsInUse(k) {
  const set = (state.universals || []).flatMap(u => u.chain).filter(c => c.keyId === k.id);
  const n = new Set([...set.map(c => c.model), ...(perf?.keyId === k.id ? perf.data?.models || [] : []).map(m => m.model)].filter(Boolean)).size;
  return n ? String(n) : set.length ? tr('Default') : '–';
}
function vaultDetail(k) {
  if (!k) return `<p class="small muted">${esc(tr('Select a key to see its details.'))}</p>`;
  const id = esc(k.id), bad = isBad(k) && !k.token, retired = isRetired(k), busy = checking.has(k.id);
  const srv = serverCardParts(k, esc, tr);
  const message = !busy && !k.token && !retired ? statusText(k.status?.message) : '';
  // A validation report can include a catalog size. Selected and observed models
  // are a different metric and never imply that the full catalog is supported.
  const reportedModels = !retired && k.status?.state === 'valid' &&
    /^OK · (\d+) models?$/.exec(k.status.message || '')?.[1];
  const rotation = [k.expiresAt ? tr('Expires {date}').replace('{date}', dateOnly(k.expiresAt)) : '', k.rotateEveryDays ? tr('Every {n} days').replace('{n}', k.rotateEveryDays) : ''].filter(Boolean).join(' · ');
  const tags = [k.environment, ...visibleTags(k.tags)].filter(Boolean);
  const fig = (name, value, label) => `<div class="vd-fig"><dt>${esc(tr(label))}</dt><dd data-fig="${name}">${esc(value)}</dd></div>`;
  const fact = (label, value, cls = '') => `<div><dt>${esc(tr(label))}</dt><dd${cls ? ` class="${cls}"` : ''}>${esc(value || '–')}</dd></div>`;
  return `<button type="button" class="btn sm link vault-back" id="vaultBack" data-act="vaultBack">← ${esc(tr('Back to keys'))}</button>
    <div class="vd-head">${initialOf(k.name)}<div class="grow"><h2 id="vaultDetailName">${esc(k.name)}</h2>
      <div class="row small muted">${esc(provShort(k.provider))}${tags.map(t => ` <span class="tag">${esc(t)}</span>`).join('')}</div></div>${keyState(k)}
      <button type="button" class="uk-icon vault-close" data-act="vaultClose" aria-label="${esc(tr('Close'))}" title="${esc(tr('Back to keys'))} (Esc)">${routeIcon('M6 6l12 12M18 6 6 18')}</button></div>
    ${message && !reportedModels ? `<p class="small muted vd-message">${esc(message)}</p>` : ''}
    ${k.token ? `<p class="small muted vd-message">${esc(tr('Not an API key, so it is not health-checked.'))} <a href="#" class="keylink" data-act="moveTokens" data-ids="${id}">${esc(tr('Move to Tokens'))}</a></p>` : ''}
    ${retired ? `<p class="small muted vd-message">${esc(tr('Not used or checked'))}${k.lifecycleAt ? ` · ${esc(dateOnly(k.lifecycleAt))}` : ''}</p>` : ''}
    ${destinationWarning(k)}
    <div class="vd-secret"><span class="mono vd-value" data-secret="${id}">${esc(k.masked)}</span>
      ${bad ? '' : `<button type="button" class="btn primary" data-act="copy" data-id="${id}">${esc(tr('Copy'))}</button><button type="button" class="btn" data-act="reveal" data-id="${id}">${esc(tr('Show'))}</button>`}</div>
    ${bad && looksOAuth(k.name) ? `<a href="#" class="keylink small" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(k.provider))}" data-name="${esc(k.name)}">${esc(tr('Where to get a new token'))} ↗</a>`
      : bad && k.keyPage ? `<a href="#" class="keylink small" data-open="${esc(k.keyPage)}">${esc(tr('Get a new {provider} key').replace('{provider}', provShort(k.provider)))} ↗</a>` : ''}
    <dl class="vd-figs">${fig('speed', checkDuration(k) || '–', 'Check time')}${reportedModels ? fig('reported', reportedModels, 'Models reported') : fig('models', modelsInUse(k), 'Models in use')}</dl>
    ${k.token || retired ? '' : `<section class="rp" id="vaultPerf" aria-label="${esc(tr('Response Performance'))}"></section><p class="sr-only" id="vaultPerfLive" role="status"></p>`}
    ${srv.panel}
    <dl class="vd-facts">${fact('Last checked', k.token || retired ? '' : k.status?.checkedAt ? when(k.status.checkedAt) : tr('Never'))}${fact('Used for', k.purpose)}
      ${fact('Added', stamp(k.createdAt) ? new Date(k.createdAt).toLocaleDateString(locale, { dateStyle: 'medium' }) : '')}${fact('Rotation', rotation)}${fact('Key ID', regLabel(k.regNo), 'mono')}${fact('Notes', String(k.notes || '').trim(), 'vd-notes')}</dl>
    <div class="row vd-actions">${k.token ? '' : `<button type="button" class="btn" data-act="check" data-id="${id}"${busy || retired ? ' disabled' : ''}>${esc(tr(busy ? 'Checking…' : 'Check now'))}</button>`}
      <button type="button" class="btn" data-act="edit" data-id="${id}">${esc(tr('Edit'))}</button>
      ${k.token || retired ? '' : `<button type="button" class="btn${bad ? ' swap' : ''}" data-act="swap" data-id="${id}">${esc(tr('Swap key'))}</button>`}${srv.link}
      <button type="button" class="btn danger vd-delete" data-act="delete" data-id="${id}">${esc(tr('Delete'))}</button></div>`;
}
const vaultNarrow = () => { const b = $('#vaultBack'); return !!b && getComputedStyle(b).display !== 'none'; };
/** Show one key on the right. `open` is a deliberate choice, so a narrow window moves from the list to the key. */
function pickVaultKey(id, { open = false } = {}) {
  const k = state?.keys?.find(x => x.id === id), pane = $('#vaultDetail'); if (!k || !pane) return;
  vaultPick[vaultCategoryFilter] = id;
  const show = open || vaultDetailOpen;
  for (const row of document.querySelectorAll('#vaultList .vrow')) {
    const b = row.querySelector('.vrow-open'), on = b.dataset.id === id;
    b.setAttribute('aria-current', String(show && on));
    b.setAttribute('aria-expanded', String(show && on));
    for (const x of row.querySelectorAll('button')) x.tabIndex = on ? 0 : -1;
  }
  if (!show) return;
  pane.innerHTML = vaultDetail(k); pane.scrollTop = 0;
  loadPerf(id);
  if (!open) return;
  vaultDetailOpen = true; vaultListTop = main.scrollTop;
  $('#vaultSplit').dataset.detail = 'true';
  if (!vaultNarrow()) {
    const selected = document.getElementById(`vk-${id}`);
    selected?.scrollIntoView({ block: 'nearest' });
    if (pane.getBoundingClientRect().top < pageTop()) pane.scrollIntoView({ block: 'start' });
    return;
  }
  // Scroll only the page so the top bar stays in place.
  main.scrollTop += $('#vaultSplit').getBoundingClientRect().top - pageTop() - 8;
  $('#vaultBack').focus({ preventScroll: true });
}
function closeVaultDetail({ focus = true } = {}) {
  const row = $('#vaultList .vrow-open[aria-current="true"]');
  const narrow = vaultNarrow();
  vaultDetailOpen = false; delete $('#vaultSplit').dataset.detail;
  $('#vaultDetail').replaceChildren();
  row?.setAttribute('aria-current', 'false');
  row?.setAttribute('aria-expanded', 'false');
  if (focus) {
    if (narrow) main.scrollTop = vaultListTop;
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
}

// ---- response times of the key on show
async function loadPerf(keyId) {
  if (perf?.keyId !== keyId || !sessionActive(perf.epoch)) perf = { keyId, epoch: sessionEpoch, data: null, model: '', source: '', turn: 0 };
  const p = perf, turn = ++p.turn;
  drawPerf();
  let data = null;
  try { data = await call('performance:get', keyId); } catch { /* said in the section */ }
  if (perf !== p || p.turn !== turn || !sessionActive(p.epoch)) return;   // locked, another profile, another key, or a newer answer
  p.error = !data; p.data = data || p.data;
  drawPerf();
}
function drawPerf() {
  const p = perf, el = $('#vaultPerf'); if (!p || !el || !sessionActive(p.epoch) || $('#vaultDetail [data-secret]')?.dataset.secret !== p.keyId) return;
  const html = responsePerformance(p, { esc, tr, when });
  if (el.dataset.drawn !== '1' || p.html !== html) {
    const focus = el.contains(document.activeElement) ? document.activeElement : null;
    const again = focus && (focus.id ? `#${focus.id}` : focus.dataset.source ? `[data-source="${focus.dataset.source}"]` : focus.dataset.act ? '.rp-test button' : 'summary');
    el.innerHTML = p.html = html; el.dataset.drawn = '1';
    if (again) el.querySelector(again)?.focus({ preventScroll: true });
    $('.rp-more', el)?.addEventListener('toggle', e => { p.more = e.target.open; });
    $('#rpModel', el)?.addEventListener('change', e => { p.model = e.target.value; p.source = ''; p.said = undefined; drawPerf(); });
  }
  const k = state.keys.find(x => x.id === p.keyId), models = $('#vaultDetail [data-fig="models"]');
  if (k && models) models.textContent = modelsInUse(k);
  if (!p.data) return;
  // Screen readers hear a test move on, not the state a key already had when it was opened.
  const said = testStatus(p.data, pickModel(p.data, p.model), p, tr).text;
  if (p.said !== undefined && p.said !== said) $('#vaultPerfLive').textContent = said;
  p.said = said;
}
/** Nothing is sent until the owner has read where it goes and what it may cost, every time. */
async function testResponseSpeed() {
  const p = perf, model = pickModel(p?.data, p?.model); if (!p || !model || p.reviewing) return;
  const current = () => perf === p && sessionActive(p.epoch) && pickModel(p.data, p.model) === model;
  p.reviewing = true; drawPerf();
  try {
    const review = await safely(() => call('performance:review', { keyId: p.keyId, model }));
    if (!current() || !await reviewSpeedTest(review, p.epoch) || !current()) return;
    await safely(() => call('performance:start', review.consent));
  } catch { /* the message is already on screen */ } finally {
    p.reviewing = false;
    if (perf === p) await loadPerf(p.keyId);
  }
}
function reviewSpeedTest(r, epoch) {
  const fact = (label, value) => `<div><dt>${esc(tr(label))}</dt><dd>${esc(value)}</dd></div>`;
  return testReviewDialog(`<h2 id="testReviewTitle">${esc(tr('Test response speed'))}</h2>
    <p>${esc(tr('{n} short requests go to this key and model, one after another. A failed request is not tried again.').replace('{n}', r.requests))}</p>
    <div id="testReviewCost"><p class="${r.priceKind === 'free' ? '' : 'review-warning'}">${esc(costLine(r, tr))}</p></div>
    <dl class="vd-facts">${fact('Key', r.keyName)}${fact('Provider', r.provider)}${fact('Model', r.model)}${fact('Sent to', r.destination || '–')}
      ${r.price ? fact('Price', tr('~${in} in / ${out} out per 1M tokens').replace('{in}', rate(r.price.in)).replace('{out}', rate(r.price.out))) : ''}
      ${fact('Limits', tr('{tokens} output tokens and {seconds} seconds per request').replace('{tokens}', r.maxTokens).replace('{seconds}', r.timeoutSec))}${fact('Prompt', r.prompt)}</dl>`, 'Start test', epoch);
}

async function loadAccessPanels() {
  if (!state || state.locked || state.sealed) return;
  const epoch = sessionEpoch, profile = state.profile?.id;
  try { migrationStatus = await call('migration:status'); } catch { migrationStatus = null; }
  try { writeGrants = await call('writeGrants:list'); } catch { writeGrants = []; }
  if (!state || state.locked || state.sealed || epoch !== sessionEpoch || profile !== state.profile?.id) { migrationStatus = null; writeGrants = []; return; }
  const mp = $('#migrationPanel'); if (mp) mp.innerHTML = migrationPanelHTML();
  const wp = $('#writeGrantsPanel'); if (wp) wp.innerHTML = writeGrantsPanelHTML();
}
function migrationPanelHTML() {
  const ms = migrationStatus || { retirementDate: '2027-03-31', warning: '', affectedIntegrations: [], guides: [] };
  const affected = Array.isArray(ms.affectedIntegrations) ? ms.affectedIntegrations : [];
  const guides = Array.isArray(ms.guides) ? ms.guides : [];
  return `<div class="row" data-style="margin-bottom:8px"><h2 class="grow" data-style="margin:0" data-i18n="Universal Key agent migration">Universal Key agent migration</h2><span class="pill">${esc(tr('Retirement date'))}${tr(': ')}${esc(ms.retirementDate || '2027-03-31')}</span></div>
    <p class="small muted" data-i18n="The internal Universal Key is retained (not deleted), and existing integrations are not silently broken.">The internal Universal Key is retained (not deleted), and existing integrations are not silently broken.</p>
    <p class="small warnline" data-i18n="Does not inspect your installed config files. Run infinitykeys migration-status in a terminal to scan them locally.">Does not inspect your installed config files. Run infinitykeys migration-status in a terminal to scan them locally.</p>
    <h3 class="sub-h" data-i18n="Live legacy requests since launch">Live legacy requests since launch</h3>
    ${affected.length ? `<ul class="small">${affected.map(i => `<li><b>${esc(i.label)}</b> · ${esc(trf('{n} request(s)', { n: i.count }))}${i.lastSeenAt ? ` · ${esc(tr('Last used: {when}').replace('{when}', ago(i.lastSeenAt)))}` : ''}</li>`).join('')}</ul>` : `<p class="small muted" data-i18n="No legacy Universal Key requests seen since launch.">No legacy Universal Key requests seen since launch.</p>`}
    <h3 class="sub-h" data-i18n="Reconfiguration commands">Reconfiguration commands</h3>
    ${guides.map(g => `<div class="row swap-row"><div class="grow"><b>${esc(g.name)}</b><div class="mono small">${esc(g.migrateCommand)}</div><div class="mono small muted">${esc(g.runCommand)}</div></div><button type="button" class="btn sm" data-act="copyMigrateCmd" data-tool="${esc(g.tool)}">${esc(tr('Copy command'))}</button></div>`).join('')}`;
}
function writeGrantsPanelHTML() {
  const legacy = state.settings.agentWriteAccess === 'on';
  const list = Array.isArray(writeGrants) ? writeGrants : [];
  const rows = list.map(g => {
    const expired = Date.parse(g.expiresAt) <= Date.now();
    const status = g.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Active';
    const active = status === 'Active' && g.active !== false;
    return `<div class="swap-row"><div class="grow"><b>${esc(g.agent)}</b> · <span class="mono small">${esc(g.action)}</span> <span class="badge ${active ? 's-valid' : 's-invalid'}">${esc(tr(status))}</span><div class="small muted">${esc(tr('Expires {date}').replace('{date}', new Date(g.expiresAt).toLocaleString(locale)))}${g.lastUsedAt ? ` · ${esc(tr('Last used: {when}').replace('{when}', ago(g.lastUsedAt)))}` : ''}${g.note ? ` · ${esc(g.note)}` : ''}</div></div>${active ? `<button type="button" class="btn sm danger" data-act="revokeWriteGrant" data-id="${esc(g.id)}">${esc(tr('Revoke'))}</button>` : ''}</div>`;
  }).join('');
  return `${legacy ? `<p class="small warnline" role="alert" data-i18n="Global broad access is enabled (legacy). Replace it with per-agent, per-action expiring grants below, then switch back to Ask before writes.">Global broad access is enabled (legacy). Replace it with per-agent, per-action expiring grants below, then switch back to Ask before writes.</p>` : ''}
    <h3 class="sub-h" data-i18n="Scoped write grants">Scoped write grants</h3>
    ${rows ? `<div class="swap-list">${rows}</div>` : `<p class="small muted" data-i18n="No scoped write grants yet.">No scoped write grants yet.</p>`}
    <div class="formgrid" data-style="margin-top:10px">
      <div><label for="wgAgent" data-i18n="Agent">Agent</label><input type="text" id="wgAgent" placeholder="mcp" maxlength="80"></div>
      <div><label for="wgAction" data-i18n="Action">Action</label><select id="wgAction">${['add_key', 'import_keys', 'set_chain', 'create_scoped_key', 'revoke_scoped_key', 'scan_folders', 'set_rotation', 'set_combo', 'change_cache'].map(a => `<option value="${a}">${a}</option>`).join('')}</select></div>
      <div><label for="wgDays" data-i18n="Expires in">Expires in</label><select id="wgDays"><option value="1" data-i18n="1 day">1 day</option><option value="7" data-i18n="7 days">7 days</option><option value="30" data-i18n="30 days">30 days</option><option value="90" data-i18n="90 days">90 days</option></select></div>
      <div><label for="wgNote" data-i18n="Note (optional)">Note (optional)</label><input type="text" id="wgNote" maxlength="200"></div>
    </div>
    <div class="row" data-style="margin-top:8px"><button type="button" class="btn sm primary" data-act="createWriteGrant">${esc(tr('Grant access'))}</button></div>
    <p class="small muted" data-i18n="Guardrail changes always ask for approval. Scoped grants never unlock guardrails or raw secrets.">Guardrail changes always ask for approval. Scoped grants never unlock guardrails or raw secrets.</p>`;
}

// ---------------------------------------------------------------- views
// Activity contains Usage, Keys Audit and Agent Monitor. Security & Diagnostics has its own sidebar entry.
const activityTabs = (cur) => `<div class="subtabs workspace-tabs" role="tablist" data-i18n-label="Activity sections" aria-label="Activity sections">
  <button type="button" role="tab" data-goto="spend" aria-selected="${cur === 'spend'}"><span data-i18n="Usage">Usage</span></button>
  <button type="button" role="tab" data-goto="audit" aria-selected="${cur === 'audit'}"><span data-i18n="Keys Audit">Keys Audit</span></button>
  <button type="button" role="tab" data-goto="monitor" aria-selected="${cur === 'monitor'}"><span data-i18n="Agent Monitor">Agent Monitor</span></button></div>`;
// Settings is one scrolling form; this index only scrolls to a section and never saves anything.
const SETTINGS_INDEX = [['languagePanel', 'Language'], ['appearancePanel', 'Appearance'], ['generalPanel', 'General'], ['networkPanel', 'Tailscale Settings'], ['profilesPanel', 'Profiles'],
  ['securityPanel', 'Security'], ['exportPanel', 'Export & Import Keys'], ['recoveryBackup', 'Recovery Backup'], ['gitHookPanel', 'Git Pre-commit Hook'], ['dangerPanel', 'Danger zone']];
const workspace = createWorkspace({ tr, esc, call, safely, toast, confirm: confirmModal, askText, ago, money, ikMark: cls => ikMark(cls), render: () => render(), locale: () => locale, active: () => view === 'agents' && !!state && !state.locked && !state.sealed });
const remoteConnections = createRemoteConnections({ tr, esc, call, toast, confirm: confirmModal, askText, ago, open: () => !!state && !state.locked && !state.sealed });
window.ik.on('agentws:event', e => { if (state && !state.locked && !state.sealed) workspace.event(e); });
const views = {
  // One screen that answers "is everything working?". It only reads what other pages already show.
  home() {
    const h = state.health; const c = h.counts;
    const broken = h.brokenKeys; const due = h.reminders || [];
    const main = state.universals?.find(u => u.slot === 1) || state.universals?.[0];
    const chain = main?.chain || [];
    const on = !!state.gateway.running;
    // Speed and age of each key's last health check, from the saved key. Nothing is sent to a provider here.
    const checkMeta = (k) => {
      const key = state.keys.find(x => x.id === k.keyId);
      const duration = checkDuration(key);
      const text = [duration ? `${tr('Check time')}${tr(': ')}${duration}` : '', key?.status?.checkedAt ? `${tr('checked')} ${ago(key.status.checkedAt)}` : ''].filter(Boolean).join(' · ');
      return text ? `<span class="route-meta">${esc(text)}</span>` : '';
    };
    const healthParts = HEALTH_SEGS.filter(([id]) => c[id] > 0);
    const layers = routeIcon('M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5');
    const routing = routeIcon('M12 8v4m-7 4v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2M9 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0M16 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0');
    const arrow = routeIcon('M4 12h16m-6-6 6 6-6 6');
    return `
      <div class="home-head">
        <div class="head"><h1 data-i18n="Home">Home</h1>
          <div class="row head-actions">
            <button class="btn link sm" data-goto="leaks">${routeIcon('M12 2l9 4v6c0 5-5 9-9 10-4-1-9-5-9-10V6zM8 12l3 3 5-6')}${esc(tr('Review security'))}</button>
            <button class="btn link sm" data-act="gwRestart">${routeIcon('M20 7v5h-5M4 17v-5h5M20 12a8 8 0 0 0-14-5M4 12a8 8 0 0 0 14 5')}${esc(tr('Restart gateway'))}</button>
          </div>
        </div>
        <section class="row home-agent" aria-labelledby="homeAgent">
          <h2 id="homeAgent"><span class="agent-mark">${layers}</span>${esc(tr('Agent Workspace'))}</h2>
          <div class="grow" id="homeAgentStatus" role="status">${esc(tr('Loading…'))}</div>
          <button class="btn link" data-goto="agents" data-workspace="advanced">${esc(tr('Connect an agent'))}</button>
          <button class="btn primary" data-goto="agents" data-workspace="chat">${routeIcon('M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2z')}${esc(tr(workspace.hasConversation() ? 'Continue chat' : 'Start a chat'))}</button>
        </section>
        <div class="home-launch">
          <section aria-labelledby="homeVault">
            <h2 id="homeVault"><span class="agent-mark">${routeIcon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2')}</span>${esc(tr('Vault'))}</h2>
            <div class="row home-status">${esc(tr(c.total === 1 ? '1 key' : '{n} keys').replace('{n}',fmtInt(c.total || 0)))}
              ${c.total ? `<span class="home-pill">${esc(tr('Healthy'))} · ${fmtInt(c.valid || 0)}</span>` : ''}
              ${broken.length ? `<span class="home-pill warning">${esc(tr('Keys to swap'))} · ${fmtInt(broken.length)}</span>` : ''}
            </div>
            <div class="row">
              <button class="btn" data-goto="vault">${esc(tr('Open Vault'))}${arrow}</button>
              <button class="btn ${c.total ? '' : 'primary'}" data-act="add">${routeIcon('M5 12h14M12 5v14')}${esc(tr('Add a key'))}</button>
            </div>
          </section>
          <section aria-labelledby="homeUniversal">
            <h2 id="homeUniversal"><span class="agent-mark">${routing}</span>${esc(tr('Universal Key'))}</h2>
            <div class="row home-status"><span id="homeGw" class="sr-only" data-i18n="Gateway">Gateway</span><span class="home-lead home-eyebrow">${gatewayStatusHTML(state.gateway)}</span>
              <span>${esc(tr(chain.length === 1 ? '1 route' : '{n} routes').replace('{n}',fmtInt(chain.length)))}</span></div>
            <div class="row">
              <button class="btn" data-goto="universal">${esc(tr('Configure routing'))}${arrow}</button>
            </div>
          </section>
        </div>
      </div>
      ${state.keys.length ? '' : `<section class="panel home-start" aria-labelledby="homeStart"><h2 id="homeStart" data-i18n="Your vault is empty">Your vault is empty</h2>
        <p class="small muted">${esc(tr("Keys you add are encrypted on {device}. Add one, import a file, or restore a recovery backup to begin.").replace('{device}', () => tr(thisMachine())))}</p>
        <div class="row"><button class="btn" data-act="import" data-i18n="Import files">Import files</button><button class="btn" data-act="paste" data-i18n="Paste keys">Paste keys</button><button class="btn" data-goto="providers" data-i18n="Browse free providers">Browse free providers</button><button class="btn" data-act="backupOpen" data-i18n="Restore a recovery backup">Restore a recovery backup</button></div></section>`}
      ${state.keys.length ? `<section class="home-hero${on ? '' : ' is-off'}" aria-labelledby="homeRoute">
        <div class="home-hero-top">
          <div class="home-hero-text">
            <h2 id="homeRoute">${esc(tr(chain.length ? 'Active fallback chain' : 'No fallback order yet'))}</h2>
            <p class="home-hero-sub">${esc(tr(chain.length ? 'If a request fails before output starts, the next eligible route takes over.' : 'Pick the keys your apps should use.'))}</p>
          </div>
          <span class="home-chain-name">${routeIcon('M12 12c-2-3-4-4-6-4a4 4 0 0 0 0 8c2 0 4-1 6-4s4-4 6-4a4 4 0 0 1 0 8c-2 0-4-1-6-4z')}${esc(main?.name && main.name !== 'Universal key 1' ? main.name : tr('Universal Key'))}</span>
        </div>
        ${chain.length ? `<ol class="route" aria-labelledby="homeRoute">
          ${chain.map((k, i) => `<li class="route-stop${isBad(k) ? ' is-bad' : ''}" data-route-key="${esc(k.name)}">
          <div class="route-rank"><span class="route-no" aria-hidden="true">${i + 1}</span></div>
          <span class="route-name">${esc(k.name)}</span>
          <span class="route-model small muted" title="${esc(routeModel(k))}">${esc(routeModel(k))}</span>
          <span class="route-state">${badge(k.state, k.keyId)}</span>
          ${checkMeta(k)}</li>`).join('')}</ol>` : ''}
        <div class="row home-route-footer"><div id="homeAnswer" class="home-answer grow"></div>
          ${state.keys.length ? `<button class="btn sm" data-goto="universal">${esc(tr(chain.length ? 'Edit fallback order' : 'Set it up'))}${routeIcon('M4 12h16m-6-6 6 6-6 6')}</button>` : ''}
        </div>
      </section>` : ''}
        ${state.keys.length ? `<div class="home-figs">
          <div id="homeSpendBody" class="home-figs-live"><div class="home-fig"><div class="n">–</div><div class="l" data-i18n="Est. cost today">Est. cost today</div></div><div class="home-fig"><div class="n">–</div><div class="l" data-i18n="Requests today">Requests today</div></div><div class="home-fig"><div class="n">–</div><div class="l" data-i18n="Failed today">Failed today</div></div></div></div>` : ''}
      ${state.keys.length ? `<div class="home-grid">
        <section class="panel home-card" aria-labelledby="homeKeys"><div class="home-card-h"><h2 id="homeKeys"><span data-i18n="Needs attention">Needs attention</span>${broken.length ? ` <span class="count">· ${broken.length}</span>` : ''}</h2>
            <div class="row"><button class="btn sm link" data-act="checkAll" ${checking.size ? 'disabled' : ''}>${checking.size ? esc(tr('Checking {n}…').replace('{n}', checking.size)) : esc(tr('Check all'))}</button></div></div>
          <div class="vh-bar" aria-hidden="true">${healthParts.map(([id]) => `<i class="seg-${id}" data-style="flex:${c[id]} 1 0"></i>`).join('')}</div>
          <div class="health-key">${healthParts.map(([id]) => `<span class="seg-${id}">${c[id]} ${esc(countedState(id, c[id]))}</span>`).join('')}</div>
          ${broken.slice(0, 4).map(b => `<div class="home-row"><div class="grow"><b>${esc(b.name)}</b><span class="small muted">${checking.has(b.id) ? '' : esc(statusText(b.message))}</span></div>${badge(b.state, b.id)}<button class="btn sm" data-act="swap" data-id="${esc(b.id)}" aria-label="${esc(tr('Swap key'))}${tr(': ')}${esc(b.name)}">${esc(tr('Swap key'))}</button></div>`).join('')}
          ${broken.length ? '' : `<p class="home-clear"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>${esc(tr('No key needs swapping'))}</p>`}
          ${broken.length > 4 ? `<p class="small muted">+ ${broken.length - 4} ${esc(tr('more'))}</p>` : ''}
          ${due.length ? `<p class="small muted home-due">${due.length} ${esc(tr(due.length === 1 ? 'reminder' : 'reminders'))}</p>` : ''}</section>
        <section class="panel home-card" aria-labelledby="homeFail"><div class="home-card-h"><h2 id="homeFail" data-i18n="Recent activity">Recent activity</h2>
            <button class="btn sm link" data-goto="spend"><span data-i18n="Activity">Activity</span> →</button></div>
          <div id="homeFailovers"><p class="small muted" data-i18n="Loading…">Loading…</p></div></section>
      </div>` : ''}
      <div class="row home-shortcuts" id="homeProviders"></div>`;
  },

  vault() {
    const q = vaultQuery.trim().toLowerCase();
    const statePool = vaultPool();
    const catPool = statePool.filter(k => vaultCategory(k, providerCatOfKey(k)) === vaultCategoryFilter);
    const catLabel = VAULT_TABS.find(t => t.id === vaultCategoryFilter).label;
    const shown = q ? catPool.filter(k => vaultKeySearchText(k).includes(q)) : catPool;
    const picked = vaultDetailOpen && shown.find(k => k.id === vaultPick[vaultCategoryFilter]);
    if (!picked) vaultDetailOpen = false;
    const inTab = state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === vaultCategoryFilter);
    const statuses = ['all', 'attention', ...Object.keys(STATE_LABEL), 'retired'].map(id => {
      const count = inTab.filter(k => matchesVaultStatus(k, id)).length;
      const label = id === 'all' ? tr('All statuses') : id === 'retired' ? tr('Retired') : id === 'attention' ? tr('Needs attention') : countedState(id, count);
      return `<option value="${id}"${id === vaultStateFilter ? ' selected' : ''}>${esc(label)} (${count})</option>`;
    });
    const broken = state.health.brokenKeys;
    const swapRow = (b) => `<div class="swap-row">
          <div class="grow"><b>${esc(b.name)}</b> ${keyMeta(b.name, b.provider)}
            <div class="small muted status-msg">${badge(b.state, b.id)} ${checking.has(b.id) ? '' : esc(statusText(b.message))}</div></div>
          ${looksOAuth(b.name) ? oauthGetBtn(b) : b.keyPageUrl ? `<button class="btn sm" data-open="${esc(b.keyPageUrl)}">${esc(trf('{provider} key page ↗', { provider: provShort(b.provider) }))}</button>` : '<span class="small muted" data-i18n="No key page known">No key page known</span>'}
          ${looksOAuth(b.name) ? `<button class="btn sm primary" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(b.provider))}" data-name="${esc(b.name)}">${esc(tr("Add as OAuth token"))}</button>` : `<button class="btn sm primary" data-act="swap" data-id="${esc(b.id)}">${esc(tr("Swap key"))}</button>`}
          <button class="btn sm" data-act="edit" data-id="${esc(b.id)}" data-i18n="Edit" title="Fix a typo, the provider or the base URL" data-i18n-title="Fix a typo, the provider or the base URL">Edit</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(b.id)}">${esc(tr("Delete"))}</button>
        </div>`;
    const strays = state.keys.filter(k => k.token);
    const otherCount = (state.health.reminders?.length || 0) + state.health.issues.length + (strays.length ? 1 : 0);
    // Categories that hold keys under the current status filter, offered when the open tab has none.
    const filledCats = VAULT_SECTIONS.filter(t => !vaultPage(t.id) && t.id !== vaultCategoryFilter && statePool.some(k => vaultCategory(k, providerCatOfKey(k)) === t.id));
    return `
      <div class="head vault-head"><div><h1 data-i18n="Vault">Vault</h1>
        <div class="vault-protect small"><span class="vault-protect-line"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 5 3.500 8 8 9 4.500-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/></svg>${esc(tr('Encrypted on'))} ${esc(tr(thisMachine()))}</span>
          <details class="inline-details" id="vaultProtect"${vaultOpen.protect ? ' open' : ''}><summary data-i18n="Protection details">Protection details</summary><p>${esc(tr(state.platform === 'darwin' || !state.platform ? 'Every key is encrypted on this Mac (AES-256-GCM, key held in the macOS Keychain) and health-checked against its provider.' : 'Every key is encrypted on this device (AES-256-GCM, key held in a local 0600 key file) and health-checked against its provider.'))}</p></details></div></div>
        <div class="row head-actions"><span class="head-secondary"><button class="btn tone tone-ok" data-act="checkAll" ${checking.size ? 'disabled' : ''}><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span${checking.size ? '' : ' data-i18n="Check all"'}>${checking.size ? esc(trf('Checking {n}…', { n: checking.size })) : 'Check all'}</span></button><button class="btn tone tone-warn" data-act="import"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/></svg><span data-i18n="Import files">Import files</span></button><button class="btn tone tone-info" data-act="paste"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg><span data-i18n="Paste keys">Paste keys</span></button></span><button class="btn primary" data-act="add"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span data-i18n="Add key">Add key</span></button><button class="btn tone tone-bad" data-act="lockNow" data-i18n-title="Lock now" title="Lock now"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg><span data-i18n="Lock">Lock</span></button></div></div>
      ${vaultTabs('vault')}
      ${state.keys.length ? `<div class="vault-split${shown.length ? '' : ' no-keys'}" id="vaultSplit"${picked ? ' data-detail="true"' : ''}>
        <div class="vault-toolbar">
          <div class="vault-search"><input type="search" id="vaultQ" value="${esc(vaultQuery)}" placeholder="${esc(tr('Search'))}${locale === 'fr-CA' ? '\u00a0:' : ''} ${esc(tr(catLabel).replace(/^[A-Z](?=[a-z])/, ch => ch.toLowerCase()))}…" title="${esc(tr('Name, provider, purpose, tags, notes or K-001.'))} ${paletteKey()}: ${esc(tr('Jump to…'))}" data-i18n-label="Search vault" aria-label="Search vault"></div>
          <select id="vaultStatus" aria-label="${esc(tr('Filter keys'))}">${statuses.join('')}</select>
          <button type="button" class="btn sm link" id="vaultClear" data-act="vaultClear"${vaultStateFilter !== 'all' || q ? '' : ' hidden'} data-i18n="Clear filters">Clear filters</button>
          ${broken.length || otherCount ? `<button type="button" class="btn sm link" data-act="reviewIssues"><span data-i18n="Review issues">Review issues</span> ↓</button>` : ''}
        </div><div class="vault-listpane">
          <div class="vault-list" id="vaultList" data-cat="${vaultCategoryFilter}">
            ${catPool.length ? `<section class="vgroup" data-vault-group="${vaultCategoryFilter}"${shown.length ? '' : ' hidden'}><h2 class="vault-group-h sr-only"><span>${esc(tr(catLabel))}</span> <span class="count">${catPool.length} ${esc(tr(catPool.length === 1 ? 'key' : 'keys'))}</span></h2>
              ${vaultRows(catPool, q, picked)}</section>` : ''}
            <div class="empty" id="vaultEmptyFilter"${shown.length ? ' hidden' : ''}>${catPool.length ? `<p data-i18n="No keys match your filter.">No keys match your filter.</p><button type="button" class="btn sm" data-act="vaultClear" data-i18n="Clear filters">Clear filters</button>`
              : `<p>${esc(tr("No keys in the {category} tab").replace('{category}', () => tr(catLabel)))}${vaultStateFilter !== 'all' ? ` ${esc(tr('with this status'))}` : ''}.</p>${vaultStateFilter === 'all' ? `<button type="button" class="btn sm" data-act="add" data-category="${vaultCategoryFilter}" data-i18n="Add a key">Add a key</button> ` : ''}${filledCats.map(t => `<button type="button" class="btn sm" data-vault-cat="${t.id}">${esc(tr(t.label))}</button>`).join(' ')}${vaultStateFilter !== 'all' ? ` <button type="button" class="btn sm" data-act="vaultResetStatus" data-i18n="Clear status filter">Clear status filter</button>` : ''}`}</div>
          </div></div>
        <section class="vault-detail" id="vaultDetail" aria-labelledby="vaultDetailName">${picked ? vaultDetail(picked) : ''}</section></div>`
        : `<div class="tablewrap"><div class="empty"><span class="eyebrow" data-i18n="Local vault">Local vault</span><h2 data-i18n="Your vault is empty">Your vault is empty</h2><p>${esc(tr("Keys you add are encrypted on {device}. Drop a").replace('{device}', () => tr(thisMachine())))} <span class="mono">.env</span>${esc(tr(", JSON, PDF, spreadsheet or screenshot anywhere on this window and InfinityKeys finds the keys in it, or get a free key from a provider first."))}</p><button class="btn primary" data-act="import" data-i18n="Import files">Import files</button> <button class="btn" data-act="paste" data-i18n="Paste keys">Paste keys</button> <button class="btn" data-act="add" data-i18n="Add a key">Add a key</button> <button class="btn" data-goto="providers" data-i18n="Browse free providers">Browse free providers</button> <button class="btn" data-act="backupOpen" data-i18n="Restore a recovery backup">Restore a recovery backup</button><p class="small muted" data-style="margin-top:14px"><b>${esc(tr("Before you add keys:"))}</b> ${esc(tr("the app lock and the Allow / Deny prompts stop agents that use the gateway or the MCP tools. An agent that can run shell commands as you can still open the vault, unless you turn on a vault passphrase in Settings → Security. Make a Recovery Backup first: nothing can recover a forgotten passphrase."))}</p></div></div>`}
      ${broken.length ? `<div class="panel swap-panel exception${broken.some(b => b.state !== 'no_credits') ? ' tone-bad' : ''}" id="vaultIssues" tabindex="-1">
        <div class="exception-h"><h2><span data-i18n="Keys to swap">Keys to swap</span>${broken.length > 1 ? ` (${broken.length})` : ''}</h2><span class="small muted">${esc(tr("Opens the provider's API-key page; paste the new key and it's re-checked instantly."))}</span></div>
        ${swapRow(broken[0])}
        ${broken.length > 1 ? `<details class="more-issues" id="vaultMoreBroken"${vaultOpen.moreBroken ? ' open' : ''}><summary>${broken.length - 1} ${esc(tr(broken.length === 2 ? 'more key to swap' : 'more keys to swap'))}</summary>${broken.slice(1).map(swapRow).join('')}</details>` : ''}</div>` : ''}
      ${otherCount ? `<details class="vault-other" id="vaultOther"${vaultOpen.other ? ' open' : ''}><summary><span data-i18n="Other reminders and checks">Other reminders and checks</span> (${otherCount})</summary>
      ${state.health.reminders?.length ? `<div class="panel swap-panel"><div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">${esc(tr("Expiry & rotation"))}</h2><span class="small muted">${esc(tr("Set dates under Edit → Rotation. You get a Mac notification {n} days ahead.").replace('{n}', () => state.settings.reminderLeadDays ?? 7))}</span></div>
        ${state.health.reminders.map(r => `<div class="swap-row">
          <div class="grow"><b>${esc(r.name)}</b> ${keyMeta(r.name, r.provider)}
            <div class="small ${r.overdue ? 's-invalid' : 's-rate_limited'}">${esc(tr(r.kind === 'expires' ? (r.overdue ? 'Expired' : 'Expires') : (r.overdue ? 'Rotation overdue' : 'Rotate')))} ${esc(tr(r.overdue ? 'on {date}' : r.daysLeft <= 0 ? 'today' : r.daysLeft === 1 ? 'in 1 day ({date})' : 'in {n} days ({date})').replace('{n}', r.daysLeft).replace('{date}', dateOnly(r.dueAt)))}</div></div>
          ${looksOAuth(r.name) ? oauthGetBtn(r) : r.keyPageUrl ? `<button class="btn sm" data-open="${esc(r.keyPageUrl)}">${esc(provShort(r.provider))} key page ↗</button>` : ''}
          <button class="btn sm primary" data-act="swap" data-id="${esc(r.id)}">${esc(tr("Rotate now"))}</button>
          <button class="btn sm" data-act="markRotated" data-id="${esc(r.id)}">${esc(tr("Mark rotated"))}</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(r.id)}">${esc(tr("Delete"))}</button>
        </div>`).join('')}</div>` : ''}
      ${state.health.issues.length ? `<div class="panel"><h2>${esc(tr("Needs attention"))}</h2><ul class="issues small">${state.health.issues.map(i => `<li>${esc(tr(i))}</li>`).join('')}</ul></div>` : ''}
      ${tokenStrayPanel(state.keys.filter(k => k.token), true)}
      </details>` : ''}
      <div class="panel" id="cloudPanel"><div class="muted small">${esc(tr("Loading cloud credentials…"))}</div></div>`;
  },

  tokens() {
    const strays = state.keys.filter(k => k.token);
    const taggedKeys = state.keys.filter(k => !k.token && vaultCategory(k, providerCatOfKey(k)) === 'tokens');
    return `
      <div class="head"><div><h1 data-i18n="Vault">Vault</h1><p class="sub">${esc(tr('Tokens are excluded from health checks and fallback chains.'))}</p></div>
        <div class="row"><button class="btn" data-act="import" data-i18n="Import files">Import files</button>
          <button class="btn" data-act="paste" data-i18n="Paste keys">Paste keys</button>
          <button class="btn" data-act="lockNow" data-i18n="Lock">Lock</button></div></div>
      ${vaultTabs('tokens')}
      <div class="panel" id="oauthPanel"><div class="muted small" data-i18n="Loading tokens…">Loading tokens…</div></div>
      ${tokenStrayPanel(strays)}
      ${taggedKeys.length ? `<div class="panel"><h2 data-i18n="Keys tagged as tokens">Keys tagged as tokens</h2>
        ${taggedKeys.map(k => `<div class="swap-row"><div class="grow"><b>${esc(k.name)}</b> <span class="small muted">${esc(k.masked)}</span></div>
          <button class="btn sm" data-act="copy" data-id="${esc(k.id)}" data-i18n="Copy">Copy</button>
          <button class="btn sm" data-act="edit" data-id="${esc(k.id)}" data-i18n="Edit">Edit</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(k.id)}" data-i18n="Delete">Delete</button></div>`).join('')}</div>` : ''}
    `;
  },

  universal() {
    const s = state.settings; const port = state.gateway.port;
    const base = `http://127.0.0.1:${port}`;
    const u = ukNow(); const chain = u.chain;
    const more = ukMore || u.slot !== 1, others = state.universals.filter(x => x.slot !== 1), inUse = others.filter(ukInUse).length;
    const title = u.name === `Universal key ${u.slot}` ? tr(u.name) : u.name;
    const keyIcon = routeIcon('M14 14a6 6 0 1 0-4-4l-8 8v4h4v-3h3v-2zM16 7h.01');
    const copyIcon = routeIcon('M9 9h11v11H9zM15 6V4H4v11h2');
    return `
      <div class="head uk-head" id="ukTop" tabindex="-1">
        <div class="uk-title"><h1 data-i18n="Universal Key">Universal Key</h1></div>
        <div class="row head-actions">
          <span class="gw-state small">${gatewayStatusHTML(state.gateway)}</span>
          <button type="button" class="btn" data-act="ukMore" aria-expanded="${more}">${esc(more ? tr('Show one key') : inUse ? tr('Additional keys · {n} in use').replace('{n}', inUse) : tr('More keys'))}${routeIcon(more ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6')}</button>
        </div>
      </div>
      <div class="uk-pick uk-dashboard">
        ${more ? `<div class="uk-slots" role="group" aria-label="${esc(tr('Universal keys'))}">
          ${state.universals.map(x => {
            const title = x.name === `Universal key ${x.slot}` ? tr(x.name) : x.name;
            const count = x.chain.length;
            return `<button type="button" class="uk-slot" data-act="ukSlot" data-i="${x.slot}" aria-pressed="${x.slot === u.slot}"
              aria-label="${esc(title)}" aria-describedby="ukCount${x.slot}" title="${esc(title)}">
              <span class="uk-num" aria-hidden="true">0${x.slot}</span>
              <span class="uk-slot-name">${esc(title)}</span>
              <span class="uk-count" id="ukCount${x.slot}">${esc(tr(count === 1 ? '1 route' : '{n} routes').replace('{n}', count))}</span>
              ${x.slot === u.slot ? routeIcon('M5 12l5 5L20 6') : ''}
            </button>`;
          }).join('')}
        </div>` : ''}
        <section class="uk-conn" aria-label="${esc(tr('Universal key'))}">
          <div class="row uk-conn-head">
            ${more ? `<span class="agent-mark">${keyIcon}</span>` : `<button type="button" class="agent-mark uk-slot" data-act="ukSlot" data-i="${u.slot}" aria-pressed="true" aria-label="${esc(title)}" title="${esc(tr('Name this universal key'))}">${keyIcon}</button>`}
            <div class="grow">
              <input type="text" id="ukName" maxlength="40" value="${esc(u.name === `Universal key ${u.slot}` ? '' : u.name)}" placeholder="${esc(more ? tr(`Universal key ${u.slot}`) : tr('Universal Key'))}" autocomplete="off" aria-label="${esc(tr('Universal key name'))}" title="${esc(tr('Name this universal key'))}" data-i18n-title="Name this universal key">
              <p>${esc(tr('Use this key and base URL in your agent.'))}</p>
            </div>
            <button type="button" class="btn link" data-goto="agents" data-workspace="advanced"><span data-i18n="Connect an agent">Connect an agent</span>${routeIcon('M4 12h16m-6-6 6 6-6 6')}</button>
          </div>
          <div class="row uk-secret">
            <span class="mono grow" id="ukey">${esc(u.masked)}</span>
            <button class="btn link" data-act="ukShow">${routeIcon('M2 12Q12 -3 22 12Q12 27 2 12M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0')}${esc(tr('Show'))}</button>
            <button class="btn primary" data-act="ukCopy">${copyIcon}${esc(tr('Copy key'))}</button>
          </div>
          <div class="row uk-base">
            <span class="muted">${esc(tr('Base URL'))}</span>
            <span class="mono">${esc(base)}<wbr>/v1</span>
            <button class="btn link" data-copy="${esc(base)}/v1" aria-label="${esc(tr('Copy base URL'))}">${copyIcon}${esc(tr('Copy'))}</button>
          </div>
          <details id="ukKeySettings">
            <summary>${routeIcon('M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z')}${esc(tr('Key settings'))}</summary>
            <div class="row uk-settings-row">
              <span class="grow">${esc(tr('Model'))} · <span class="mono">auto</span></span>
              <button class="btn sm" data-act="gwRestart">${esc(tr('Restart gateway'))}</button>
              <button class="btn sm danger" data-act="ukRotate">${esc(tr('Rotate'))}</button>
            </div>
            <details class="uk-endpoints" id="ukEndpoints"><summary data-i18n="Other endpoints">Other endpoints</summary>
          <div class="row uk-meta"><span class="muted small grow" data-i18n="Gateway listening on">Gateway listening on</span>
            <span class="small mono">${esc((state.network?.bound?.length ? state.network.bound : ['127.0.0.1']).map(h => `${h}:${port}`).join(' · '))}</span></div>
          <p class="small muted">${esc(tr('Auto uses each entry’s model. The Anthropic route tries Anthropic keys first, then translates requests for other providers in the chain.'))}</p>
          <div class="uk-rows">
          <div class="muted small" data-i18n="Anthropic base URL">Anthropic base URL</div><div class="row"><span class="mono">${esc(base)}/anthropic</span><button class="btn sm" data-copy="${esc(base)}/anthropic" data-i18n="Copy">Copy</button></div>
          <div class="muted small" data-i18n="DeepSeek Harness base URL">DeepSeek Harness base URL</div><div class="row"><span class="mono">${esc(base)}/deepseek</span><button class="btn sm" data-copy="${esc(base)}/deepseek" data-i18n="Copy">Copy</button></div>
          </div></details>
            <div class="uk-context"><details class="inline-details" id="ukAbout"><summary data-i18n="How it works">How it works</summary><span class="small muted">${esc(tr(more ? "Three keys, each with its own fallback chain. Unique keys, team members and network access use key 1's chain." : 'One key for every app and agent. Unique keys, team members and network access use its chain too.'))}</span><p class="sub" data-i18n="One local key for every agent. Requests go to the first working key in the chain; if a key fails (invalid, out of credits, rate-limited, provider down) the next one takes over in the same request, so the agent session keeps going.">One local key for every agent. Requests go to the first working key in the chain; if a key fails (invalid, out of credits, rate-limited, provider down) the next one takes over in the same request, so the agent session keeps going.</p></details></div>
          </details>
        </section>
        <section class="uk-active" aria-labelledby="ukActiveTitle">
          <div class="row">
            <h2 class="grow" id="ukActiveTitle">${esc(tr(!chain.length ? 'No fallback order yet' : state.gateway.running ? 'Active fallback chain' : 'Current saved fallback chain'))}</h2>
            <button class="btn link" data-act="ukSavedChain">${routeIcon('M4 15l12-12 5 5-12 12-6 1zM13 6l5 5')}${esc(tr(chain.length ? 'Edit order' : 'Set it up'))}</button>
          </div>
          ${chain.length ? `<ol class="uk-live-chain">${chain.map((k,i) => `<li>
            <div class="row"><span class="grow">${String(i+1).padStart(2,'0')} · ${esc(tr(i ? 'Fallback' : 'Primary'))}</span>${badge(k.state,k.keyId)}</div>
            <strong>${esc(k.name)}</strong>
            <span class="muted">${esc(routeModel(k))}</span>
          </li>`).join('')}</ol>` : `<div class="row uk-empty"><span class="muted grow">${esc(tr('Add a saved key or let InfinityKeys suggest an order.'))}</span>${state.keys.length ? '' : `<button class="btn" data-act="add">${esc(tr('Add a key'))}</button>`}</div>`}
        </section>
        <div id="ukGuided"><section><h2>${esc(tr('Routing priority'))}</h2><p class="muted" role="status">${esc(tr('Loading…'))}</p></section></div>
        <section class="panel uk-policy" id="ukPolicy"><h2>${esc(tr('Routing policy'))}</h2></section>
      </div>
      <div class="uk-workspace">
        <div class="uk-anchors" role="navigation" aria-label="${esc(tr('On this page'))}">
          <h2>${esc(tr('Gateway controls'))}</h2>
          ${ukSections.map(([id, label, icon]) => `<button type="button" data-act="ukJump" data-target="${id}">${routeIcon(icon)}${esc(tr(label))}</button>`).join('')}
          <button type="button" data-act="ukJump" data-target="ukTop">${routeIcon('M12 20V4m-6 6 6-6 6 6')}${esc(tr('Back to chain'))}</button>
        </div>
        <div class="uk-sections">
      <div class="uk-manual-current" id="ukManualCurrent">      <section class="panel uk-chain" aria-labelledby="ukChainTitle">
        <div class="uk-chain-head">
          <div class="row"><h2 class="grow" id="ukChainTitle" data-i18n="Fallback chain">Fallback chain</h2>
          <button class="btn sm" data-act="chainPick">${routeIcon('M5 12h14M12 5v14')}<span data-i18n="Add from saved keys">Add from saved keys</span></button>
          </div>
          <div class="uk-guide"><div class="grow"><b>${esc(tr('Current saved fallback chain'))}</b>
            <div class="small muted">${esc(tr('Manual edits here apply to the saved chain. Use the guided setup above to preview a suggested order.'))}</div></div>
            <button class="btn primary" data-act="chainSetup"><span data-i18n="Set it up for me">Set it up for me</span>${routeIcon('M4 12h16m-6-6 6 6-6 6')}</button></div>
        </div>
        ${state.chainPruned ? `<div class="chain-notice row"><span class="grow small">${esc(trf(state.chainPruned === 1 ? '{n} chain entry pointed at a key that no longer exists and was removed.' : '{n} chain entries pointed at a key that no longer exists and were removed.', { n: state.chainPruned }))}</span><button class="btn sm" data-act="chainPrunedOk">OK</button></div>` : ''}
        ${chain.length ? `<div class="chain-list" role="list" aria-labelledby="ukChainTitle">${chain.map((c, i) => `
          <div class="chain-item" role="listitem" draggable="true" data-chain-key="${esc(c.keyId)}" data-chain-i="${i}">
            <div class="chain-pos" title="Drag to reorder" data-i18n-title="Drag to reorder">${String(i + 1).padStart(2, '0')}</div>
            <div class="chain-body">
              <div class="chain-name">${esc(c.name)}</div>
              <div class="chain-line">${providerBit(c.name, provName(c.provider)) ? `<span class="small muted">${esc(providerBit(c.name, provName(c.provider)))}</span>` : ''}${noteLine(c.notes)}</div>
              <div class="model-pick">
                <input type="text" aria-label="${esc(tr('Model'))} · ${esc(c.name)}" data-i18n-placeholder="Model (default)" placeholder="Model (default)" title="Model to ask this key for. Leave blank to use the provider default." data-i18n-title="Model to ask this key for. Leave blank to use the provider default." value="${esc(c.model)}" data-model="${esc(c.keyId)}" list="models-${i}"><datalist id="models-${i}"></datalist>
                <button type="button" class="uk-icon" data-act="models" data-id="${esc(c.keyId)}" aria-label="${esc(tr('Change model'))} · ${esc(c.name)}" title="${esc(tr('Change model'))}">${routeIcon('M6 9l6 6 6-6')}</button>
              </div>
              <div class="chain-health">${badge(c.state, c.keyId)}
                ${isBad(c) ? `<button class="btn sm swap" data-act="swap" data-id="${esc(c.keyId)}">${esc(tr('Swap'))} ↗</button>` : ''}</div>
              <div class="chain-actions">
                <button type="button" class="uk-icon uk-remove" data-act="chainRemove" data-id="${esc(c.keyId)}" aria-label="${esc(tr('Remove from chain'))} · ${esc(c.name)}" title="${esc(tr('Remove from chain'))}">${routeIcon('M8 12h8M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0')}</button>
                ${grip(c.name)}
              </div>
            </div>
          </div>`).join('')}</div>` : `<div class="empty"><b data-i18n="The chain is empty.">The chain is empty.</b><p>${esc(tr('Add a saved key or let InfinityKeys suggest an order.'))}</p></div>`}
        <div class="row uk-hosted">
          <span class="small muted grow">${chain.length > 1 ? esc(tr('Drag to reorder, or press ↑ ↓')) : ''}</span>
          <button class="btn sm" data-act="hostedCatalog" data-i18n="Check free hosted models">Check free hosted models</button></div>
        <div id="hostedCatalogResults" aria-live="polite"></div>
      </section>
      </div>
      <details class="panel" id="ukTuning">
        <summary><strong data-i18n="Timing and load">Timing and load</strong></summary>
        <div class="kv">
          <div class="muted small" data-i18n="Load spreading">Load spreading</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="spreadLoad" ${s.gateway?.spreadLoad ? 'checked' : ''}> ${esc(tr("Prefer the key with the most rate limit left (from x-ratelimit headers). Nearly exhausted keys always drop behind."))}</label></div>
          <div class="muted small" data-i18n="First-byte wait">First-byte wait</div><div class="small">${esc(tr("Move on to the next key if a provider sends nothing for"))}
            <input type="number" min="1" max="600" class="fbwait" id="firstByteStreamSec" value="${esc(s.gateway?.firstByteStreamSec || 15)}" aria-label="${esc(tr("Seconds to wait for a streamed reply"))}"> ${esc(tr("s (streamed replies),"))}
            <input type="number" min="1" max="600" class="fbwait" id="firstBytePlainSec" value="${esc(s.gateway?.firstBytePlainSec || 60)}" aria-label="${esc(tr("Seconds to wait for a plain reply"))}"> ${esc(tr("s (plain replies), or"))}
            <input type="number" min="1" max="600" class="fbwait" id="localFirstByteSec" value="${esc(s.gateway?.localFirstByteSec || 180)}" aria-label="${esc(tr("Seconds to wait for a local model"))}"> ${esc(tr("s for a key on this machine or your network, such as Ollama, which may need to load the model first."))}</div>
        </div>
      </details>
      <details class="panel" id="localModelsPanel" ${localModelsOpen ? 'open' : ''}>
        <summary><strong data-i18n="Local Models">Local Models</strong> <span class="small muted">· Ollama</span></summary>
        <div class="row" data-style="margin:10px 0">
          <p class="grow small muted" data-i18n="Use models already installed in your trusted local Ollama. This screen does not download models.">Use models already installed in your trusted local Ollama. This screen does not download models.</p>
          <button type="button" class="btn sm" id="localModelsRefresh" data-act="localModelsRefresh" data-i18n="Refresh">Refresh</button>
        </div>
        <p class="small muted">${esc(tr('To route through a local model, select it on your local server’s fallback row. Browsing does not change the chain.'))}</p>
        <div id="localModelsResults" aria-live="polite"></div>
        <section class="panel" id="localCaptionPanel" aria-live="polite" hidden></section>
      </details>
      <div class="panel" id="guardrailsPanel">
        <h2 data-i18n="Guardrails">Guardrails</h2>
        <p class="small muted" data-i18n="Check outgoing request text before it reaches an AI provider. Log only counts matches; it does not change or stop requests. Redact replaces matched text, including in tool results. Block stops the whole request. These checks can miss sensitive content or flag harmless text.">Check outgoing request text before it reaches an AI provider. Log only counts matches; it does not change or stop requests. Redact replaces matched text, including in tool results. Block stops the whole request. These checks can miss sensitive content or flag harmless text.</p>
        <div class="kv">${[
          ['secrets', 'Secrets', 'log', ['off', 'log', 'redact', 'block']],
          ['pii', 'Personal info', 'off', ['off', 'log', 'redact', 'block']],
          ['injection', 'Prompt injection', 'log', ['off', 'log', 'block']]
        ].map(([kind, label, fallback, modes]) => `<label for="guard-${kind}" data-i18n="${esc(label)}">${esc(label)}</label><div><select id="guard-${kind}">
          ${modes.map(mode => `<option value="${mode}" ${(s.guardrails?.[kind] ?? fallback) === mode ? 'selected' : ''} data-i18n="${mode[0].toUpperCase() + mode.slice(1)}">${mode[0].toUpperCase() + mode.slice(1)}</option>`).join('')}
        </select></div>`).join('')}</div>
        <div class="row form-actions"><button class="btn primary" data-act="saveGuardrails" data-i18n="Save guardrails">Save guardrails</button></div>
      </div>
      <div class="panel" id="resiliencePanel"><h2 data-i18n="Provider health">Provider health</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <details class="panel" id="additionalGatewayKeys" ${additionalGatewayKeysOpen || mintedKey && !mintedKey.member ? 'open' : ''}>
        <summary><strong data-i18n="Additional gateway keys">Additional gateway keys</strong></summary>
        ${views.agentkeys(true)}
      </details>
      <div class="panel" id="routesPanel"><h2 data-i18n="Smart routing">Smart routing</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <div class="panel" id="combosPanel"><h2 data-i18n="Combos">Combos</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <div class="panel row"><span class="grow small muted">${trb('Verified Tailscale access for other machines (and the phone dashboard) is under **Settings → Tailscale Settings**.')}</span><button class="btn sm" data-goto="settings" data-i18n="Open Tailscale Settings">Open Tailscale Settings</button></div>
      <details class="panel" id="gwLogPanel"><summary><strong data-i18n="Live activity">Live activity</strong></summary><div class="log" id="gwLog"><div class="muted" data-i18n="Loading…">Loading…</div></div></details>
        </div>
      </div>`;
  },

  providers() {
    // The category menu only offers categories that have something to show with the current "Free only" setting
    // (it used to list e.g. "media" with Free only on, which always came up empty), each with its count.
    const pool = providers.providers.filter(p => p.id !== 'custom' && (!provFilter.freeOnly || p.free));
    const catCount = {}; for (const p of pool) catCount[p.category] = (catCount[p.category] || 0) + 1;
    const cats = Object.keys(catCount).sort();
    // Cloud storage joins the same category dropdown as its own category ("cloud storage").
    const sPool = storageList.storage || [];
    const sMatch = (s, query) => !query || `${s.name} ${s.free} ${s.kind === 'drive' ? 'file sync drive' : 'object storage s3'}`.toLowerCase().includes(query);
    const storageOnly = provFilter.cat === 'storage';
    if (storageOnly && !sPool.length) provFilter.cat = 'all';
    if (provFilter.cat !== 'all' && !storageOnly && !catCount[provFilter.cat]) provFilter.cat = 'all';
    const q = provFilter.q.toLowerCase();
    const baseList = provFilter.sort === 'az' ? providersAZ() : providers.providers;
    const list = baseList.filter(p => p.id !== 'custom'
      && (!provFilter.freeOnly || p.free)
      && (storageOnly || provFilter.cat === 'all' || p.category === provFilter.cat)
      && (!q || `${p.name} ${p.freeTier} ${p.id}`.toLowerCase().includes(q)));
    const sList = sPool.filter(s => sMatch(s, q));
    const shown = storageOnly ? sList.length : list.length;
    const have = new Set(state.keys.map(k => k.provider));
    const activeChatKeyFor = (p) => p.id === 'typesafe' ? null : state.keys
      .filter(k => k.provider === p.id && (k.lifecycle || 'active') === 'active' && (k.baseUrl || p.openaiBaseUrl))
      .sort((a, b) => (b.state === 'valid') - (a.state === 'valid'))[0] || null;
    const freeAlternativeDetails = {
      google: { note: 'Gemini API: per-model quotas. Google may review and use unpaid-tier prompts and responses to improve products; do not send sensitive, confidential or personal information.', docs: 'https://ai.google.dev/gemini-api/docs/pricing' },
      groq: { note: 'OpenAI-compatible API with a free plan. Request and token caps vary by model; exact limits are shown in your Groq account.', docs: 'https://console.groq.com/docs/rate-limits' },
      cloudflare: { note: 'Workers AI includes 10,000 Neurons per day at no charge. Most text models support OpenAI Chat Completions; some models require paid billing, and use beyond the free allocation requires Workers Paid.', docs: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', compatibility: 'https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/' },
      sambanova: { note: 'Free Tier applies without a payment method. Current free models are capped at 20 requests/minute, 20 requests/day and 200,000 tokens/day per model. Preview models are for evaluation and may change.', docs: 'https://docs.sambanova.ai/docs/en/models/rate-limits', compatibility: 'https://docs.sambanova.ai/docs/en/features/openai-compatibility' }
    };
    const provCard = (p) => {
      const detail = freeAlternativeDetails[p.id];
      const docsUrl = detail?.docs || p.docsUrl;
      const note = detail?.note || p.freeTier || (p.free ? 'Free-tier availability and limits can change; verify terms on the provider site.' : '');
      const statusPill = have.has(p.id)
        ? '<span class="pill" data-i18n="in vault">in vault</span>'
        : (p.free ? '<span class="pill" data-i18n="Free API">Free API</span>' : '');
      const chatKey = activeChatKeyFor(p);
      const pm = chatKey ? provModels.get(p.id) : null;
      const pmQuery = (pm?.filter || '').trim().toLowerCase();
      const pmList = (pm?.models || []).filter(m => !pmQuery || m.id.toLowerCase().includes(pmQuery));
      const pmShown = pmList.slice(0, 60);
      const pmDrawer = chatKey && pm?.expanded ? `<div class="prov-models-drawer" data-prov-models="${esc(p.id)}">
        <div class="row prov-models-bar">
          <input type="search" class="search" id="provModelQ-${esc(p.id)}" data-prov-model-q="${esc(p.id)}" value="${esc(pm.filter || '')}" placeholder="${esc(tr("Filter live models"))}" aria-label="${esc(tr('Filter live models for {provider}').replace('{provider}', () => p.name))}">
          <button type="button" class="btn sm" data-act="provModelsRefresh" data-provider="${esc(p.id)}" data-key-id="${esc(chatKey.id)}" ${pm.loading ? 'disabled' : ''}>${esc(tr(pm.loading ? 'Refreshing…' : 'Refresh'))}</button>
        </div>
        ${pm.error ? `<div class="small warnline" role="status">${esc(tr(pm.error))}</div>` : pm.loading && !pm.models.length ? `<div class="small muted">${esc(tr("Loading live models…"))}</div>`
          : pmShown.length ? `<div class="small muted">${esc(trf(pmList.length > 60 ? '{n} of {total} models (showing first 60)' : pm.models.length === 1 ? '{n} of {total} model' : '{n} of {total} models', { n: pmList.length, total: pm.models.length }))}</div>
            <div class="prov-models-list">${pmShown.map(m => `<div class="prov-model-row"><span class="mono grow">${esc(m.id)}</span><span class="tag">${esc(m.free ? tr('$0 listed') : tr(GROUP_LABELS[m.priceClass] || 'Price unknown'))}</span><button type="button" class="btn sm" data-copy="${esc(m.id)}" data-i18n="Copy">Copy</button></div>`).join('')}</div>`
          : `<div class="small muted">${esc(tr(pm.models.length ? 'No models match that filter.' : 'No models reported by this provider.'))}</div>`}
      </div>` : '';
      return `
        <article class="card prov free-model-card" data-provider-card="${esc(p.id)}">
          <div class="row"><span aria-hidden="true" class="catalog-mark">${esc(Array.from(p.name).slice(0, 2).join(''))}</span><span class="name grow">${esc(tr(p.name))}</span>${statusPill}</div>
          ${p.defaultModel ? `<div class="small muted mono">${esc(p.defaultModel)}</div>` : ''}
          <div class="row small"><span class="tag">${esc(tr(p.category))}</span>${p.openaiBaseUrl ? '<span class="tag" data-i18n="chain-ready">chain-ready</span>' : ''}${p.check ? '<span class="tag" data-i18n="health check">health check</span>' : ''}${p.keyless ? '<span class="tag" data-i18n="no key needed">no key needed</span>' : ''}${!p.free ? '<span class="tag" data-i18n="paid">paid</span>' : ''}${p.source === 'freellmapi' ? '<span class="tag warn" title="Listed from the community freellmapi list and not reviewed by InfinityKeys. Your prompts and key go to this company." data-i18n-title="Listed from the community freellmapi list and not reviewed by InfinityKeys. Your prompts and key go to this company." data-i18n="unverified third party">unverified third party</span>' : ''}</div>
          <p class="small">${esc(tr(note))}</p>
          <div class="actions">${p.defaultModel ? `<button class="btn sm" data-copy="${esc(p.defaultModel)}" data-i18n="Copy model ID">Copy model ID</button>` : ''}${docsUrl ? `<button class="btn sm" data-open="${esc(docsUrl)}">${esc(tr(detail ? 'Limits & terms ↗' : 'Docs ↗'))}</button>` : ''}${detail?.compatibility ? `<button class="btn sm" data-open="${esc(detail.compatibility)}">${esc(tr("API compatibility ↗"))}</button>` : ''}${p.id === 'openrouter' ? `<button class="btn sm" data-act="loadFreeModels" data-jump="openrouterCatalog" ${freeModelCatalog.loading ? 'disabled' : ''}>${esc(tr(freeModelCatalog.loaded ? 'Refresh $0 models' : 'Browse $0 models'))}</button>` : ''}${chatKey ? `<button class="btn sm" data-act="provModels" data-provider="${esc(p.id)}" data-key-id="${esc(chatKey.id)}" aria-expanded="${!!pm?.expanded}" ${pm?.loading ? 'disabled' : ''}>${esc(tr(pm?.loading ? 'Loading models…' : pm?.expanded ? 'Hide models' : 'Browse models'))}</button>` : ''}</div>
          <div class="actions catalog-footer">${p.signupUrl ? `<button class="btn sm" data-open="${esc(p.signupUrl)}" data-i18n="Get key ↗">Get key ↗</button>` : ''}
            <button class="btn sm primary" data-act="insert" data-provider="${esc(p.id)}" data-i18n="Insert">Insert</button></div>
          ${pmDrawer}
        </article>
`;
    };
    const modalitySet = [...new Set(freeModelCatalog.models.flatMap(m => m.inputModalities || []))].sort();
    const modelQuery = freeModelFilter.q.trim().toLowerCase();
    const freeModels = freeModelCatalog.models.filter(m => (!modelQuery || `${m.name} ${m.id} ${m.description} ${m.provider}`.toLowerCase().includes(modelQuery))
      && (freeModelFilter.modality === 'all' || (m.inputModalities || []).includes(freeModelFilter.modality)));
    if (freeModelFilter.sort === 'context') freeModels.sort((a, b) => (b.contextLength || 0) - (a.contextLength || 0));
    else if (freeModelFilter.sort === 'newest') freeModels.sort((a, b) => (b.created || 0) - (a.created || 0));
    else freeModels.sort((a, b) => a.id.localeCompare(b.id));
    const modelCards = freeModels.map(m => `<article class="card free-model-card">
      <div class="row"><span class="name grow">${esc(m.name)}</span><span class="pill">${esc(tr("$0 listed"))}</span></div>
      <div class="small muted mono">${esc(m.id)}</div>
      <p class="small">${esc(m.description || tr('No model description provided.'))}</p>
      <div class="row small">${m.contextLength ? `<span class="tag">${esc(trf('{n} context', { n: fmtInt(m.contextLength) }))}</span>` : ''}${m.provider ? `<span class="tag">${esc(trf('Hosted by {provider}', { provider: m.provider }))}</span>` : ''}${(m.inputModalities || []).map(x => `<span class="tag">${esc(trf('in: {type}', { type: x }))}</span>`).join('')}${(m.outputModalities || []).map(x => `<span class="tag">${esc(trf('out: {type}', { type: x }))}</span>`).join('')}</div>
      <div class="actions"><button class="btn sm" data-copy="${esc(m.id)}" data-i18n="Copy model ID">Copy model ID</button>${m.url ? `<button class="btn sm" data-open="${esc(m.url)}" data-i18n="Open on OpenRouter ↗">Open on OpenRouter ↗</button>` : ''}</div>
    </article>`).join('');
    const openrouterCatalogSection = `<section class="free-alternatives" id="openrouterCatalog" aria-label="${esc(tr("OpenRouter live $0 model catalog"))}"><div class="panel free-model-intro"><div class="row"><div class="grow"><h2>${esc(tr("OpenRouter live $0 model catalog"))}</h2><p class="small muted">${esc(tr("Browse models OpenRouter currently lists at zero prompt and completion price. Only OpenRouter exposes a public no-key catalog with per-model pricing here; prices and free-tier availability can change. InfinityKeys reads the public catalog only—no key or prompt is sent."))}</p></div><button class="btn" data-open="https://openrouter.ai/models">${esc(tr("Browse all models ↗"))}</button><button class="btn" data-act="insert" data-provider="openrouter">${esc(tr("Add OpenRouter key"))}</button><button class="btn primary" data-act="loadFreeModels" ${freeModelCatalog.loading ? 'disabled' : ''}>${esc(tr(freeModelCatalog.loaded ? 'Refresh catalog' : 'Load free models'))}</button></div></div>
      ${freeModelCatalog.error ? `<div class="empty" role="status">${esc(tr(freeModelCatalog.error))}</div>` : ''}
      ${freeModelCatalog.loaded ? `<div class="row free-model-tools"><input class="search" id="freeModelQ" type="search" placeholder="${esc(tr("Search OpenRouter models"))}" value="${esc(freeModelFilter.q)}" aria-label="${esc(tr("Search OpenRouter models"))}"><select id="freeModelModality" aria-label="${esc(tr("Input modality"))}"><option value="all">${esc(tr("All input types"))}</option>${modalitySet.map(x => `<option value="${esc(x)}" ${x === freeModelFilter.modality ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select><select id="freeModelSort" aria-label="${esc(tr("Sort models"))}"><option value="name" ${freeModelFilter.sort === 'name' ? 'selected' : ''}>${esc(tr("Model name"))}</option><option value="newest" ${freeModelFilter.sort === 'newest' ? 'selected' : ''}>${esc(tr("Newest"))}</option><option value="context" ${freeModelFilter.sort === 'context' ? 'selected' : ''}>${esc(tr("Largest context"))}</option></select><span class="muted small">${esc(trf('{n} of {total} verified free listings', { n: freeModels.length, total: freeModelCatalog.models.length }))}${freeModelCatalog.fetchedAt ? ` · ${esc(trf('refreshed {time}', { time: new Date(freeModelCatalog.fetchedAt).toLocaleTimeString() }))}` : ''}</span></div>
      ${freeModels.length ? `<div class="grid free-model-grid">${modelCards}</div>` : `<div class="empty">${esc(tr("No models match those filters."))}</div>`}` : `<div class="empty">${esc(tr("Load the live catalog to browse OpenRouter models currently listed at $0."))}</div>`}</section>`;
    const modelList = list.filter(p => p.category === 'llm');
    const apiList = list.filter(p => p.category !== 'llm');
    return `
      <div class="head catalog-head"><h1 data-i18n="Free Providers">Free Providers</h1>
        <div class="row"><span class="small muted"><span data-i18n="List version">List version</span> ${esc(providers.version)} (${esc(tr(providers.origin))})</span>
        <button class="btn" data-act="provUpdate" data-i18n="Update list">Update list</button></div></div>
      ${vaultTabs('providers')}
      ${vaultKeyGroup('providers', savedProviderKeys(), 'Saved provider keys')}
      <div class="row catalog-tools">
        <input type="text" class="search" id="provQ" aria-label="Search providers" data-i18n-label="Search providers" placeholder="Search providers" data-i18n-placeholder="Search providers" value="${esc(provFilter.q)}">
        <select id="provCat" aria-label="Provider category" data-i18n-label="Provider category" data-style="width:auto"><option value="all">${esc(tr('All categories'))} (${pool.length + (sPool.length || 0)})</option>${cats.map(c => `<option value="${esc(c)}" ${c === provFilter.cat ? 'selected' : ''}>${esc(c)} (${catCount[c]})</option>`).join('')}${sPool.length ? `<option value="storage" ${storageOnly ? 'selected' : ''}>${esc(tr('cloud storage'))} (${sPool.length})</option>` : ''}</select>
        <select id="provSort" aria-label="${esc(tr('Sort providers'))}" data-style="width:auto"><option value="recommended" ${provFilter.sort === 'recommended' ? 'selected' : ''}>${esc(tr('Recommended'))}</option><option value="az" ${provFilter.sort === 'az' ? 'selected' : ''}>${esc(tr('A–Z'))}</option></select>
        <label class="check" data-style="margin:0"><input type="checkbox" id="provFree" ${provFilter.freeOnly ? 'checked' : ''}> <span data-i18n="Free only">Free only</span></label>
        <span class="muted small" role="status">${shown} <span data-i18n="shown">shown</span></span>
      </div>
      <div class="catalog-notice small"><b>${providers.providers.filter(p => p.free).length} <span data-i18n="providers with free API keys">providers with free API keys</span></b> · <span data-i18n="Get key opens signup. Insert saves a key in your vault. Check current limits on each site.">Get key opens signup. Insert saves a key in your vault. Check current limits on each site.</span>
        <div><b data-i18n="Unverified third parties">Unverified third parties</b> · <span data-i18n="Community listings may include resellers and proxies. They receive your prompts and key.">Community listings may include resellers and proxies. They receive your prompts and key.</span></div></div>
      ${storageOnly || list.length ? '' : `<div class="empty">${provFilter.freeOnly ? esc(tr('No providers match with Free only on. Untick it to include paid providers.')) : `${esc(tr('No providers match'))}.`}</div>`}
      ${storageOnly ? '' : provFilter.cat === 'all' ? `
        ${modelList.length ? `<h2 class="vault-group-h" data-i18n="Model providers">Model providers</h2><div class="grid free-model-grid">${modelList.map(provCard).join('')}</div>` : ''}
        ${apiList.length ? `<h2 class="vault-group-h" data-i18n="API providers">API providers</h2><div class="grid free-model-grid">${apiList.map(provCard).join('')}</div>` : ''}`
      : `<div class="grid free-model-grid">${list.map(provCard).join('')}</div>`}
      ${storageOnly || provFilter.cat === 'all' ? storageSection(q, sList) : ''}
      ${openrouterCatalogSection}`;
  },

  agents() {
    // The built-in chat, then what was the Agents & MCP page: MCP sits under Tools & Permissions, the rest under Advanced.
    return workspace.html({
      tools: `
      <section class="panel steel" id="remotePanel" aria-labelledby="remotePanelTitle">${remoteConnections.html()}</section>
      <div class="panel" id="mcpPanel" tabindex="-1"><div class="muted" data-i18n="Loading MCP config…">Loading MCP config…</div></div>
      <div class="panel">
        <h2 data-i18n="Raw secret access">Raw secret access</h2>
        <label for="secretMode"><span data-i18n="When an agent calls">When an agent calls</span> <span class="mono">get_secret</span></label>
        <select id="secretMode" data-style="width:auto">${[['ask', 'Ask me every time (recommended)'], ['off', 'Always refuse'], ['on', 'Always allow']]
          .map(([v, l]) => `<option value="${v}" ${state.settings.secretAccess === v ? 'selected' : ''} data-i18n="${esc(l)}">${esc(l)}</option>`).join('')}</select>
        <p class="small muted">${locale === 'fr-CA' ? `<b>Toujours me demander</b> affiche une fenêtre pour autoriser ou refuser chaque demande sur cet appareil. Sans réponse dans les 60 secondes, la demande est refusée. Cette option fonctionne seulement quand InfinityKeys est ouvert. Chaque demande est consignée au journal d’audit. Les agents peuvent généralement utiliser la clé universelle ou une clé à portée limitée sans voir vos clés de fournisseur.` : locale === 'es' ? `<b>Preguntarme siempre</b> muestra un cuadro de diálogo para permitir o denegar cada solicitud en este equipo. Si no respondes en 60 segundos, la solicitud se deniega. Solo funciona mientras InfinityKeys está abierto. Cada solicitud se registra en la auditoría. Los agentes suelen poder usar la clave universal o una clave con permisos limitados sin ver ningún secreto.` : `<b>Ask</b> shows an Allow / Deny dialog on ${thisMachine()} for each request, and denies it if you don't answer within 60 seconds. It only works while InfinityKeys is open. Every request is written to the audit trail. Agents can usually use the universal key or a scoped key instead and never see a real key.`}</p>
      </div>
      <div class="panel">
        <h2><label for="agentWriteMode" data-i18n="When an agent changes the vault">When an agent changes the vault</label></h2>
        <select id="agentWriteMode" data-style="width:auto">${[['ask', 'Ask before writes (recommended)'], ['on', 'Global broad access (legacy — replace with scoped grants)']]
          .map(([v, l]) => `<option value="${v}" ${state.settings.agentWriteAccess === v ? 'selected' : ''} data-i18n="${esc(l)}">${esc(l)}</option>`).join('')}</select>
        <div id="writeGrantsPanel">${writeGrantsPanelHTML()}</div>
      </div>
      <div class="panel">
        <h2 data-i18n="Linked servers from agents">Linked servers from agents</h2>
        <label class="check" data-style="margin-top:8px"><input type="checkbox" id="agentServerControl" ${state.settings.agentServerControl === true ? 'checked' : ''}> <span data-i18n="Let agents start and stop linked servers (MCP server_start / server_stop)">Let agents start and stop linked servers (MCP <span class="mono">server_start</span> / <span class="mono">server_stop</span>)</span></label>
        <p class="small muted">${locale === 'fr-CA' ? `Désactivé par défaut. Sur Thunder Compute, <b>Arrêter</b> supprime l’instance. Si vous activez cette option, tout agent MCP de ce profil pourra démarrer et arrêter les serveurs associés. Chaque appel est consigné au journal d’audit. La liste des serveurs reste accessible. L’agent ne peut ni modifier l’arrêt automatique en cas d’inactivité ni enregistrer d’instantanés.` : locale === 'es' ? `Apagado por defecto: <b>Stop</b> en Thunder Compute elimina la instancia, así que ningún agente debería poder hacerlo sin tu permiso. Encendido, cualquier agente MCP en este perfil puede iniciar y detener los servidores vinculados; cada llamada queda en la auditoría. Listar servidores siempre está permitido. El agente no puede cambiar el auto-stop por inactividad ni guardar instantáneas.` : `Off by default: <b>Stop</b> on Thunder Compute deletes the instance, so no agent should be able to do that uninvited. On, any MCP agent on this profile can start and stop the linked servers, and every call lands in the audit trail. Listing servers is always allowed. The agent cannot change the idle auto-stop or save snapshots.`}</p>
      </div>`,
      external: `
      <section class="connect-intro" aria-labelledby="connectionChoiceTitle">
        <h2 id="connectionChoiceTitle" class="sr-only">${esc(tr('Connect an Agent routes AI requests. MCP adds tools.'))}</h2>
        <div class="connect-jumps">
          <button type="button" class="connect-jump" data-act="ukJump" data-target="agentsPanel"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg><span><b data-i18n="Connect an agent">Connect an agent</b><span class="small muted" data-i18n="Route model requests through your local gateway.">Route model requests through your local gateway.</span></span></button>
          <button type="button" class="connect-jump" data-ws="tab" data-tab="tools"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 21 12l-9 9-9-9z"/></svg><span><b data-i18n="Add MCP tools">Add MCP tools</b><span class="small muted" data-i18n="Let a client use InfinityKeys tools with its existing model.">Let a client use InfinityKeys tools with its existing model.</span></span></button>
        </div>
        <details class="inline-details" id="connectAbout"><summary data-i18n="How the two differ">How the two differ</summary>
        <div class="connection-choices">
          <div>
            <h3>${esc(tr('Route model requests through InfinityKeys'))}</h3>
            <p>${esc(tr('Use an InfinityKeys key in Hermes, OpenCode, or another compatible client instead of handing it your provider keys. Your Universal Key settings determine which providers the gateway can use and when it can switch to a backup.'))}</p>
            <p class="small muted">${esc(tr('If a provider runs out of credits, InfinityKeys can try a configured backup without you swapping keys.'))}</p>
          </div>
          <div>
            <h3>${esc(tr('Give your agent InfinityKeys tools'))}</h3>
            <p>${esc(tr('MCP (Model Context Protocol) lets a compatible client call specific tools, such as checking provider health. It does not redirect the client’s AI requests or change which model answers.'))}</p>
            <p class="small muted">${esc(tr('Your agent can check provider health with MCP while keeping its current model connection. Raw secret access is controlled separately under Tools & Permissions.'))}</p>
          </div>
        </div>
        <p class="small connection-choice-note">${esc(tr('You can use either connection on its own, or set up both in a client that supports them.'))}</p>
        </details>
      </section>
      <div class="panel" id="agentsPanel" tabindex="-1"><div class="muted small" data-i18n="Loading agent setup…">Loading agent setup…</div></div>
      <div class="panel" id="migrationPanel">${migrationPanelHTML()}</div>
      <section class="panel" id="workflowPanel" tabindex="-1" aria-labelledby="workflowTitle"><h2 id="workflowTitle">${esc(tr('Connect a workflow tool'))}</h2><div class="muted small">${esc(tr('Loading…'))}</div></section>
      <section class="panel" id="guidedConnect" aria-labelledby="guidedConnectTitle">
        <h2 id="guidedConnectTitle">${esc(tr('Test your connection'))}</h2>
        <p class="small muted">${esc(tr('Choose a Universal Key to test on this computer.'))}</p>
        <div class="seg" role="group" aria-label="${esc(tr('Universal keys'))}">${state.universals.filter(x => x.slot === 1 || ukInUse(x) || x.slot === ukNow().slot).map(x => `<button type="button" data-act="ukSlot" data-i="${x.slot}" aria-pressed="${x.slot === ukNow().slot}">${esc(tr(x.name))}</button>`).join('')}</div>
        <div class="row"><button class="btn primary" data-act="checkClient" data-i18n="Test local connection">Test local connection</button><span class="small muted" data-i18n="No prompt is sent to a provider.">No prompt is sent to a provider.</span></div>
        <p class="small" id="connectResult" role="status"></p>
      </section>`,
    });
  },

  monitor() {
    const s = state.settings;
    return `
      <div class="head"><div><h1 data-i18n="Agent Monitor">Agent Monitor</h1><p class="sub">${esc(tr('An agent you pick reviews your keys and writes a report.'))}</p></div>
        <button class="btn primary" data-act="monitorRun" id="monBtn" data-i18n="Run now">Run now</button></div>
      ${activityTabs('monitor')}
      <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="sub">${esc(trf('Pick which agent reviews your keys. InfinityKeys checks every key, then hands the agent a snapshot with no secrets in it (health, fallback chain, gateway failovers, usage, reminders) and the agent writes the report. Subscription agents use the login already on {device}; InfinityKeys never touches their tokens.', { device: tr(thisMachine()) }))}</p></details>
      <p class="small muted" data-i18n="Privacy: the snapshot (key names, providers, chain layout, key states, status codes, usage totals) is sent to whichever model or company you pick below. It never contains a secret, a request URL or a provider's error message.">Privacy: the snapshot (key names, providers, chain layout, key states, status codes, usage totals) is sent to whichever model or company you pick below. It never contains a secret, a request URL or a provider's error message.</p>
      <details class="panel" id="monPreviewBox"><summary data-i18n="Preview what is sent">Preview what is sent</summary>
        <p class="small muted" data-i18n="This is the snapshot as it stands now. A run checks every key first, so states can change before it is sent.">This is the snapshot as it stands now. A run checks every key first, so states can change before it is sent.</p>
        <pre class="mono small" id="monPreviewOut" tabindex="0" data-style="max-height:360px;overflow:auto;white-space:pre-wrap">${esc(tr("Loading…"))}</pre></details>
      <div class="feature-grid">
        <div class="feature"><span class="feature-ic" aria-hidden="true">${routeIcon('M12 3 4 6v6c0 5 3.500 8 8 9 4.500-1 8-4 8-9V6zM9 12l2 2 4-4')}</span><b data-i18n="Secret-free snapshot">Secret-free snapshot</b><p>${esc(trf('Only health, chain, usage and reminders leave {device}. Your keys stay put.', { device: tr(thisMachine()) }))}</p></div>
        <div class="feature"><span class="feature-ic" aria-hidden="true">${routeIcon('M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c.8-4 4-6 8-6s7.200 2 8 6')}</span><b data-i18n="Your choice of agent">Your choice of agent</b><p data-i18n="Use the universal key, a subscription already signed in here, or a key you saved.">Use the universal key, a subscription already signed in here, or a key you saved.</p></div>
        <div class="feature"><span class="feature-ic" aria-hidden="true">${routeIcon('M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2')}</span><b data-i18n="Nothing automatic">Nothing automatic</b><p data-i18n="Runs when you press Run now, or on a schedule you switch on yourself.">Runs when you press Run now, or on a schedule you switch on yourself.</p></div>
      </div>
      <div class="panel" id="monPicker"><div class="muted small" data-i18n="Loading agents…">Loading agents…</div></div>
      <div class="panel"><div class="kv">
        <div class="muted small" data-i18n="Automatic runs">Automatic runs</div>
        <div><select id="monInterval" aria-label="${esc(tr('Automatic runs'))}" data-style="width:auto">${[[0, 'Off'], [60, 'Every hour'], [360, 'Every 6 hours'], [720, 'Every 12 hours'], [1440, 'Daily']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.monitorIntervalMin) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select>
          <span class="small muted" data-i18n="Each run is one model call with the agent picked above."> Each run is one model call with the agent picked above.</span></div>
      </div></div>
      <div class="panel" id="monLiveWrap" data-style="${monitorLive ? '' : 'display:none'}"><h2 data-i18n="Running…">Running…</h2><div class="report mono" id="monLive">${esc(monitorLive)}</div></div>
      <div id="reports"><div class="muted" data-i18n="Loading reports…">Loading reports…</div></div>`;
  },

  spend() {
    return `
      <div class="head"><div><h1 data-i18n="Usage">Usage</h1><p class="sub">${esc(tr('Tokens and estimated cost of every gateway request.'))}</p></div>
        <div class="row"><select id="spendPeriod" aria-label="${esc(tr('Period'))}" data-style="width:auto">${[['today', 'Today'], ['month', 'This month'], ['all', 'All time']].map(([v, l]) => `<option value="${v}" ${spendPeriod === v ? 'selected' : ''} data-i18n="${esc(l)}">${esc(l)}</option>`).join('')}</select></div></div>
      ${activityTabs('spend')}
      <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="sub" data-i18n="Tokens and estimated cost from every request that goes through the gateway, by provider, model, key and agent. Costs use approximate list prices (free-tier providers count as $0), so treat them as estimates, not a bill.">Tokens and estimated cost from every request that goes through the gateway, by provider, model, key and agent. Costs use approximate list prices (free-tier providers count as $0), so treat them as estimates, not a bill.</p></details>
      <div id="spendBody"><div class="panel muted" data-i18n="Loading…">Loading…</div></div>`;
  },

  team() {
    const provOpts = [...new Set(state.keys.map(k => k.provider))];
    const net = state.network || {};
    const remoteHost = (net.bound || []).find(h => !h.startsWith('127.') && !h.startsWith('[::1]') && h !== 'localhost');
    const baseUrl = remoteHost ? `http://${remoteHost}:${state.gateway?.port || 8790}/v1` : `http://127.0.0.1:${state.gateway?.port || 8790}/v1`;
    const remote = !!remoteHost;
    return `
      ${mintedKey?.member ? `<div class="panel swap-panel"><h2>${esc(tr("Send this to {name} now").replace('{name}', () => mintedKey.label))}</h2><p class="small muted" data-i18n="This key can't be shown again. Send the key and the base URL together, over a channel you trust.">This key can't be shown again. Send the key and the base URL together, over a channel you trust.</p>
        <div class="onekey">${esc(mintedKey.key)}</div>
        <div class="row" data-style="margin-top:8px"><button class="btn primary" data-copy="${esc(mintedKey.key)}" data-i18n="Copy key">Copy key</button><button class="btn" data-copy="${esc(mintedKey.baseUrl)}" data-i18n="Copy base URL">Copy base URL</button><button class="btn" data-act="mintDone" data-i18n="I've sent it">I've sent it</button></div>
        <p class="small muted" data-style="margin-top:10px">${esc(tr("Their gateway call looks like any OpenAI-compatible endpoint: base URL"))} <span class="mono">${esc(mintedKey.baseUrl)}</span>${esc(tr(", their key as"))} <span class="mono">Authorization: Bearer …</span></p></div>` : ''}
      <div class="head"><div><h1 data-i18n="Team Members">Team Members</h1><p class="sub">${esc(tr('Every agent, tool and person that uses InfinityKeys, each with its own key.'))}</p></div></div>
      <p class="small muted member-note">${esc(tr('These keys only send model requests, within the limits you set. They can’t read your provider keys, change the vault or use MCP tools. Tool access is set up separately in Agent Workspace.'))} <button type="button" class="btn sm link" data-goto="agents" data-workspace="tools">${esc(tr('Open Agent Workspace'))}</button></p>
      <section class="panel" id="memberConnect" aria-labelledby="memberConnectTitle"><h2 id="memberConnectTitle">${esc(tr('Connect an agent or workflow'))}</h2>
        <div class="muted small" id="memberConnectForm">${esc(tr('Loading…'))}</div></section>
      <section class="panel" id="memberAgents" aria-labelledby="memberAgentsTitle"><h2 id="memberAgentsTitle">${esc(tr('Connected agents'))}</h2><div class="muted small">${esc(tr('Loading…'))}</div></section>
      <h2 class="member-people">${esc(tr('People'))}</h2>
      <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="sub">${esc(tr("Give each person their own"))} <span class="mono">ik-</span> ${esc(tr("key to use {device}'s gateway from their own device — same limits as agent keys (providers, models, budget, expiry), revoke one person without touching anyone else, and every request lands in the audit trail. Only a hash is stored, so each key is shown once.").replace('{device}', () => tr(thisMachine())))}</p></details>
      ${net.enabled ? `<div class="panel"><h2 data-i18n="Connection for members">Connection for members</h2>
        <div class="kv">
          <div class="muted small">${esc(tr("Base URL"))}</div><div class="row"><span class="mono">${esc(baseUrl)}</span><button class="btn sm" data-copy="${esc(baseUrl)}" data-i18n="Copy">Copy</button>${remote ? '' : `<span class="small muted">${esc(tr("— loopback: works only on"))} ${esc(tr(thisMachine()))}</span>`}</div>
          <div class="muted small" data-i18n="Each member's key">Each member's key</div><div class="small">${esc(tr("Their own"))} <span class="mono">ik-</span> ${esc(tr("key, shown once when you create it. They pass it as"))} <span class="mono">Authorization: Bearer …</span></div>
        </div>
        <p class="small muted" data-style="margin:10px 0 0">${esc(tr("Members reach the gateway over Tailscale. The universal key stays loopback-only, and {device} keeps its own network access key — a member key can never read secrets or change the vault, only make model requests within its limits.").replace('{device}', () => tr(thisMachine())))}</p></div>`
      : `<div class="panel swap-panel team-warning"><h2 data-i18n="Remote members need network access">Remote members need network access</h2>
        <p class="small muted">${esc(tr("Tailscale network access is off, so member keys only work on {device}. Turn it on in Settings → Tailscale Settings, then member keys work from any device on your tailnet.").replace('{device}', () => tr(thisMachine())))}</p>
        <div class="row" data-style="margin-top:8px"><button class="btn" data-act="gotoNetwork" data-i18n="Open Tailscale settings">Open Tailscale settings</button></div></div>`}
      <div class="panel" id="teamList"><div class="muted" data-i18n="Loading…">Loading…</div></div>
      <div class="panel access-create"><h2 data-i18n="Add a member">Add a member</h2>
        <div class="formgrid">
          <div><label for="tmName" data-i18n="Name">Name</label><input type="text" id="tmName" placeholder="${esc(tr("e.g. Sam, PM"))}" maxlength="80"></div>
          <div><label for="tmProviders" data-i18n="Providers (comma separated, blank = all)">Providers (comma separated, blank = all)</label><input type="text" id="tmProviders" placeholder="${esc(provOpts.slice(0, 3).join(', ') || 'groq, google')}"></div>
          <div><label for="tmModels" data-i18n="Models (blank = all, * = prefix)">Models (blank = all, * = prefix)</label><input type="text" id="tmModels" placeholder="${esc(tr("e.g. llama-3.3*, ik:free"))}"></div>
          <div><label for="tmBudget" data-i18n="Estimated budget (USD, 0 = none)">Estimated budget (USD, 0 = none)</label><input type="number" id="tmBudget" min="0" step="0.5" value="0"></div>
          <div><label for="tmPeriod" data-i18n="Budget period">Budget period</label><select id="tmPeriod"><option value="monthly" data-i18n="Monthly">Monthly</option><option value="daily" data-i18n="Daily">Daily</option><option value="total" data-i18n="Total">Total</option></select></div>
          <div><label for="tmExpires" data-i18n="Expires (optional)">Expires (optional)</label><input type="date" id="tmExpires"></div>
        </div>
        <div class="row" data-style="margin-top:14px"><button class="btn primary" data-act="teamCreate" data-i18n="Create member key">Create member key</button>
          <span class="small muted">${esc(tr("Providers in your vault:"))} ${provOpts.length ? provOpts.map(p => `<span class="tag mono">${esc(p)}</span>`).join(' ') : esc(tr('none yet'))}</span></div>
      </div>
      <details class="panel" id="memberRevoked" hidden><summary></summary><div class="wf-grid"></div></details>
      <details class="panel" id="memberPlatforms"><summary>${esc(tr('Researched platforms (not supported)'))}</summary><div></div></details>`;
  },

  agentkeys(embedded = false) {
    const provOpts = [...new Set(state.keys.map(k => k.provider))];
    return `
      ${embedded ? `<p class="small muted">${esc(tr("Create a separate key per client on the same gateway URL. Each key has its own limits and can be revoked without rotating your main Universal Key."))}</p>` : `<div class="head"><div><h1 data-i18n="Unique Keys">Unique Keys</h1><p class="sub">${esc(tr('A separate key for each agent, with its own limits.'))}</p></div></div>
      <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="sub">${esc(tr("One"))} <span class="mono">ik-</span> ${esc(tr("key per agent, instead of the universal key. Limit it to certain providers or models, give it a budget and an expiry, and revoke it without touching anything else. Only a hash is stored, so the key is shown once."))}</p></details>`}      ${mintedKey && !mintedKey.member ? `<div class="panel swap-panel"><h2 data-i18n="Copy this key now">Copy this key now</h2><p class="small muted">"${esc(mintedKey.label)}" — <span data-i18n="InfinityKeys can't show it again.">InfinityKeys can't show it again.</span></p>
        <div class="onekey">${esc(mintedKey.key)}</div>
        <div class="row" data-style="margin-top:10px"><button class="btn primary" data-copy="${esc(mintedKey.key)}" data-i18n="Copy key">Copy key</button><button class="btn" data-act="mintDone" data-i18n="I've saved it">I've saved it</button></div></div>` : ''}
      <div class="panel" id="scopedList"><div class="muted" data-i18n="Loading…">Loading…</div></div>
      <div class="panel access-create"><h2 data-i18n="New unique key">New unique key</h2>
        <div class="formgrid">
          <div><label for="skLabel" data-i18n="Label">Label</label><input type="text" id="skLabel" placeholder="${esc(tr("e.g. Hermes, Cursor"))}" maxlength="80"></div>
          <div><label for="skTier" data-i18n="Tier">Tier</label><select id="skTier" aria-describedby="skTierHint">
            <option value="free" data-i18n="Free: automatic routing">Free: automatic routing</option>
            <option value="cheap" data-i18n="Cheap: free and cheap models">Cheap: free and cheap models</option>
            <option value="paid" data-i18n="Paid: any model, best first">Paid: any model, best first</option>
            <option value="" selected data-i18n="Custom: provider and model limits only">Custom: provider and model limits only</option></select>
            <p id="skTierHint" class="small muted" data-i18n="Free and Cheap keys refuse models outside their tier, even ones pinned in the chain. Paid keys can use any model.">Free and Cheap keys refuse models outside their tier, even ones pinned in the chain. Paid keys can use any model.</p></div>
          <div><label for="skProviders" data-i18n="Providers (comma separated, blank = all)">Providers (comma separated, blank = all)</label><input type="text" id="skProviders" placeholder="${esc(provOpts.slice(0, 3).join(', ') || 'groq, google')}"></div>
          <div><label for="skModels" data-i18n="Models (blank = all, * = prefix)">Models (blank = all, * = prefix)</label><input type="text" id="skModels" placeholder="${esc(tr("e.g. llama-3.3*, ik:free"))}"></div>
        </div>
        <h3 class="sub-h" data-i18n="Limits (optional)">Limits (optional)</h3>
        <div class="formgrid">
          <div><label for="skBudget" data-i18n="Estimated budget (USD, 0 = none)">Estimated budget (USD, 0 = none)</label><input type="number" id="skBudget" min="0" step="0.5" value="0"></div>
          <div><label for="skPeriod" data-i18n="Budget period">Budget period</label><select id="skPeriod"><option value="monthly" data-i18n="Monthly">Monthly</option><option value="daily" data-i18n="Daily">Daily</option><option value="total" data-i18n="Total">Total</option></select></div>
          <div><label for="skExpires" data-i18n="Expires (optional)">Expires (optional)</label><input type="date" id="skExpires"></div>
        </div>
        <label class="check"><input type="checkbox" id="skLocalWorkflows" aria-describedby="skLocalHint"> <span data-i18n="Allow local workflows (transcription and translation)">Allow local workflows (transcription and translation)</span></label>
        <p id="skLocalHint" class="small muted" data-i18n="Requires Ollama as the only provider, explicit tagged models (no wildcards), an enabled local pipeline, and a loopback connection. No extra cloud access is granted.">Requires Ollama as the only provider, explicit tagged models (no wildcards), an enabled local pipeline, and a loopback connection. No extra cloud access is granted.</p>
        <p class="small muted" data-style="margin:10px 0 0" data-i18n="The budget is an estimate from InfinityKeys’s price list, checked before each request. A request with no output limit (max_tokens) can still end a little over it. For a hard limit, also set one at the provider.">The budget is an estimate from InfinityKeys’s price list, checked before each request. A request with no output limit (max_tokens) can still end a little over it. For a hard limit, also set one at the provider.</p>
        <div class="row" data-style="margin-top:14px"><button class="btn primary" data-act="mintKey" data-i18n="Create key">Create key</button>
          <span class="small muted"><span data-i18n="Providers in your vault:">Providers in your vault:</span> ${provOpts.length ? provOpts.map(p => `<span class="tag mono">${esc(p)}</span>`).join(' ') : '<span data-i18n="none yet">none yet</span>'}</span></div>
      </div>`;
  },

  leaks() {
    const roots = leak.roots || [];
    const r = leak.running ? null : leak.result;
    const shown = r ? r.findings.filter(f => leak.filter === 'all' || (leak.filter === 'new' ? !f.vaultKey : !!f.vaultKey)) : [];
    const limit = 1000;
    const files = new Intl.Collator(locale, { numeric: true });
    const results = shown.sort((a, b) => files.compare(a.file, b.file)).slice(0, limit);
    return `
      <div class="head"><div><h1 data-i18n="Leak Scan">Leak Scan</h1><p class="sub">${esc(tr("Find exposed keys in local files and repositories. Scanning reads files only."))}</p></div></div>
      ${diagnosticsTabs('leaks')}
      <div class="panel scan-options">
        <h2>${esc(tr('Scan scope'))}</h2>
        <label for="leakRoots">${esc(tr("Folders to scan (one per line)"))}</label>
        <textarea id="leakRoots" rows="3" class="mono small">${esc(roots.map(x => (x.dotfilesOnly ? `${x.path}  (dotfiles only)` : x.path)).join('\n'))}</textarea>
        <label class="check"><input type="checkbox" id="leakICloud" ${leak.includeICloud ? 'checked' : ''}> ${esc(tr("Also scan my Obsidian iCloud vaults (if {device} has any)").replace('{device}', () => tr(thisMachine())))}</label>
        <label class="check"><input type="checkbox" id="leakGit" ${leak.includeGit ? 'checked' : ''}> ${esc(tr("Also search git history (last 300 commits per repo; slower)"))}</label>
        <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="small muted" data-style="margin-top:0">${esc(tr("Looks for API keys sitting in plain files: known key formats, plus any value that matches a key in your vault (compared by hash). Values are always masked. It only reads files; it never edits, moves or deletes anything."))}</p></details>
        <details class="context-note"><summary>${esc(tr('Scan exclusions'))}</summary><p class="small muted">${esc(tr("Skips node_modules, .git internals, build output, binaries and files over 1 MB. Folders you add are remembered. Add a line ending in \"(dotfiles only)\" (for example"))} <span class="mono">~  (dotfiles only)</span>${esc(tr(") to scan just the hidden files at the top of that folder (.zshrc, .env, .npmrc…); home-folder dotfiles are not scanned unless you add them."))}</p></details>
        <div class="row scan-actions">
          <span class="grow small muted" role="status">${esc(leak.running ? tr('Scanning…') : r ? trf('Findings: {n}', { n: fmtInt(r.findings.length) }) : leak.failed ? '' : tr('No scan results yet.'))}</span>
          <button class="btn primary" data-act="leakScan" ${leak.running ? 'disabled' : ''}>${esc(tr(leak.running ? 'Scanning…' : 'Scan now'))}</button></div>
      </div>
      ${leak.failed ? `<div role="alert" class="catalog-notice">${esc(tr('Scan failed. Check your folders and try again.'))}</div>` : ''}
      ${r ? `<div class="cards workspace-stats scan-stats">
          <div class="card stat"><div class="n">${fmtInt(r.stats.filesScanned)}</div><div class="l">${esc(tr("Files read"))}</div></div>
          <div class="card stat"><div class="n">${fmtInt(r.stats.filesSkipped)}</div><div class="l" data-i18n="Files skipped">Files skipped</div></div>
          <div class="card stat"><div class="n s-invalid">${r.findings.filter(f => !f.vaultKey).length}</div><div class="l">${esc(tr("Not in vault"))}</div></div>
          <div class="card stat"><div class="n s-rate_limited">${fmtInt(r.stats.inVault)}</div><div class="l">${esc(tr("Copies of vault keys"))}</div></div>
          <div class="card stat"><div class="n">${r.stats.repos}</div><div class="l">${esc(tr("Git repos"))}</div></div>
          <div class="card stat"><div class="n">${(r.stats.durationMs / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s</div><div class="l">${esc(tr("Took"))}</div></div></div>
        <div class="panel scan-results">
          <div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">${esc(tr("Findings"))}</h2>
            <select id="leakFilter" aria-label="${esc(tr('Show'))}">${[['new', 'Not in vault'], ['vault', 'Copies of vault keys'], ['all', 'All']].map(([v, l]) => `<option value="${v}" ${leak.filter === v ? 'selected' : ''}>${esc(tr(l))}</option>`).join('')}</select>
            <button class="btn primary sm" data-act="leakImport" ${leak.selected.size ? '' : 'disabled'}>${esc(tr("Import {n} selected").replace('{n}', () => leak.selected.size))}</button></div>
          ${shown.length > limit ? `<p class="catalog-notice" role="status">${esc(trf('Showing the first {n} of {total} matches.', { n: fmtInt(limit), total: fmtInt(shown.length) }))}</p>` : ''}
          ${shown.length ? `<div class="tablewrap" role="region" tabindex="0" aria-label="${esc(tr('Findings'))}"><table class="mini"><thead><tr><th></th><th>${esc(tr("File"))}</th><th>${esc(tr("Line"))}</th><th data-i18n="Provider">Provider</th><th>${esc(tr("Value"))}</th><th data-i18n="Status">Status</th><th></th></tr></thead><tbody>
            ${results.map(f => `<tr>
              <td>${f.vaultKey ? '' : `<input type="checkbox" id="leakFinding-${f.id}" data-leak-sel="${f.id}" ${leak.selected.has(f.id) ? 'checked' : ''} aria-label="${esc(tr("Select finding {n}").replace('{n}', () => f.id))}">`}</td>
              <td class="mono small" data-style="max-width:420px">${esc(f.file)}</td><td class="small">${esc(f.line)}</td>
              <td class="small">${esc(f.provider ? provName(f.provider) : '—')}</td><td class="mono">${esc(f.masked)}</td>
              <td>${f.vaultKey ? `<span class="badge s-rate_limited">${esc(tr("copy of"))} ${esc(f.vaultKey)}</span>` : `<span class="badge s-invalid">${esc(tr("not in vault"))}</span>`}${f.inGitHistory ? ' <span class="tag" data-i18n="git history">git history</span>' : ''}</td>
              <td>${f.inGitHistory ? '' : `<button class="btn sm" data-act="leakReveal" data-file="${esc(f.file)}">${esc(tr("Show in"))} ${fileManager()}</button>`}</td></tr>`).join('')}
          </tbody></table></div>` : `<div class="empty" role="status">${esc(tr(r.findings.length ? 'No findings match this filter.' : !r.stats.filesScanned && !r.stats.commitsScanned ? 'No files or commits were scanned.' : 'No keys detected in scanned content.'))}</div>`}
          <p class="small muted">${esc(tr("Importing copies the key into the vault. The file stays as it is; remove the key from it yourself once it's safe."))}</p>
        </div>` : ''}
      <div class="panel">
        <h2>${esc(tr("Honey tokens"))}</h2>
        <p class="catalog-notice small" data-i18n="These tokens are decoys. Keep them separate from working credentials.">These tokens are decoys. Keep them separate from working credentials.</p>
        <p class="small muted" data-style="margin-top:0">${esc(tr("Canary keys for catching leaks. Plant one where a leaker would look — a decoy"))} <span class="mono">.env</span>${esc(tr(", a shared note, an old config — like leaving marked bills in a drawer. They aren't real keys: the gateway never serves one. If anyone ever"))} <b>${esc(tr("tries"))}</b> ${esc(tr("one against your gateway, you get an instant notification with the source, it lands in the audit trail, and the caller only ever sees the same generic \"Invalid API key\" a wrong key gets — so they can't tell it was a tripwire."))}</p>
        ${honeyMinted ? `<div class="swap-panel" data-style="border:1px solid var(--line-strong);border-radius:12px;padding:12px;margin:10px 0"><b>${esc(tr("Plant this token now"))}</b><p class="small muted">"${esc(honeyMinted.label)}" — ${esc(tr("shown only this once. Paste it into the decoy file or note you want to monitor."))}</p>
          <div class="onekey">${esc(honeyMinted.token)}</div>
          <div class="row" data-style="margin-top:8px"><button class="btn primary" data-copy="${esc(honeyMinted.token)}">${esc(tr("Copy token"))}</button><button class="btn" data-act="honeyMintDone">${esc(tr("I've planted it"))}</button></div></div>` : ''}
        <div class="formgrid" data-style="margin-top:10px">
          <div><label for="hLabel">${esc(tr("Label (where you planted it)"))}</label><input type="text" id="hLabel" maxlength="80" placeholder="${esc(tr("e.g. decoy .env in shared folder"))}"></div>
          <div><label for="hNote">${esc(tr("Note (optional)"))}</label><input type="text" id="hNote" maxlength="300" placeholder="${esc(tr("e.g. planted 2026-11 in old-api.env"))}"></div>
        </div>
        <div class="row form-actions"><button class="btn primary" data-act="honeyAdd">${esc(tr("Create honey token"))}</button></div>
        <div id="honeyList" data-style="margin-top:12px"><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      </div>`;
  },

  audit() {
    return `
      <div class="head"><div><h1 data-i18n="Keys Audit">Keys Audit</h1><p class="sub">${esc(tr('Every gateway request and key change. It never contains secrets.'))}</p></div>
        <button class="btn" data-act="auditRefresh" data-i18n="Refresh">Refresh</button></div>
      ${activityTabs('audit')}
      <details class="context-note"><summary>${esc(tr('How it works'))}</summary><p class="sub" data-i18n="An append-only record of every gateway request (which agent or unique key, which provider and key, tokens, estimated cost, status), every raw-secret request, and unique-key changes. It never contains secrets. The log rotates at 5 MB and keeps one older file.">An append-only record of every gateway request (which agent or unique key, which provider and key, tokens, estimated cost, status), every raw-secret request, and unique-key changes. It never contains secrets. The log rotates at 5 MB and keeps one older file.</p></details>
      <div class="panel"><div class="formgrid audit-filters">
        <div><label for="auQ" data-i18n="Search">Search</label><input type="text" id="auQ" class="search" value="${esc(auditFilter.q)}" data-i18n-placeholder="Key, model or path…" placeholder="Key, model or path…"></div>
        <div><label for="auAgent" data-i18n="Agent">Agent</label><input type="text" id="auAgent" value="${esc(auditFilter.agent)}" data-i18n-placeholder="label or id" placeholder="label or id"></div>
        <div><label for="auProvider" data-i18n="Provider">Provider</label><input type="text" id="auProvider" value="${esc(auditFilter.provider)}" data-i18n-placeholder="e.g. groq" placeholder="e.g. groq"></div>
        <div><label for="auEvent" data-i18n="Event">Event</label><select id="auEvent">${[['', 'All'], ['request', 'Requests'], ['blocked', 'Blocked'], ['secret_access', 'Secret requests'], ['scoped_key_created', 'Key created'], ['scoped_key_changed', 'Key limits changed'], ['scoped_key_revoked', 'Key revoked']]
          .map(([v, l]) => `<option value="${v}" ${auditFilter.event === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select></div>
        <div><label for="auStatus" data-i18n="Outcome">Outcome</label><select id="auStatus">${[['', 'All'], ['ok', 'OK'], ['error', 'Errors']].map(([v, l]) => `<option value="${v}" ${auditFilter.status === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select></div>
      </div></div>
      <div class="panel" id="auditList"><div class="muted" data-i18n="Loading…">Loading…</div></div>`;
  },

  diagnostics() {
    return `
      <div class="head"><div><h1 data-i18n="Diagnostics">Diagnostics</h1><p class="sub" data-i18n="Local health only. Gateway log lines never include secrets.">Local health only. Gateway log lines never include secrets.</p></div>
        <button class="btn" data-act="diagRefresh" data-i18n="Refresh">Refresh</button></div>
      ${diagnosticsTabs('diagnostics')}
      <div class="panel" id="diagBody"><div class="muted" data-i18n="Loading…">Loading…</div></div>`;
  },

  settings() {
    const s = state.settings;
    const updates = updateControls(state, esc, tr);
    return `
      <div class="head"><div><h1 data-i18n="Settings">Settings</h1><div class="row settings-version small muted">InfinityKeys ${esc(state.version)}<details class="inline-details"><summary>${esc(tr('Data folder'))}</summary><span class="mono">${esc(state.home)}</span></details></div></div>
        <button type="button" class="btn" data-goto="localmodels" data-i18n="Local Models">Local Models</button></div>
      <div class="settings-layout">
        <div class="settings-index" role="navigation" data-i18n-label="Settings sections" aria-label="Settings sections">${SETTINGS_INDEX.map(([id, label]) => `<button type="button" data-act="ukJump" data-target="${id}" data-i18n="${label}">${label}</button>`).join('')}</div>
        <div class="settings-jump"><label for="settingsJump" data-i18n="Jump to setting">Jump to setting</label><select id="settingsJump">${SETTINGS_INDEX.map(([id, label]) => `<option value="${id}" data-i18n="${label}">${label}</option>`).join('')}</select></div>
        <div class="settings-form">
      <section class="panel settings-sec" id="languagePanel">
        <label for="desktopLanguage" data-i18n="Language">Language</label>
        <select id="desktopLanguage" data-style="width:auto" aria-describedby="languageCoverage">
          ${languageOptions()}
        </select>
        <p id="languageCoverage" class="small muted" data-i18n="Some screens and messages are still in English.">Some screens and messages are still in English.</p>
      </section>
      <section class="panel settings-sec" id="appearancePanel">${appearancePanel()}</section>
      <section class="panel settings-sec" id="generalPanel">${secH('general', 'General')}<div class="kv">
        <div class="muted small" data-i18n="Gateway">Gateway</div><div class="row small" id="gwStatus">${gatewayStatusHTML(state.gateway)}<button class="btn sm" data-act="gwRestart" data-i18n="Restart">Restart</button></div>
        <div class="muted small" data-i18n="Gateway port">Gateway port</div><div class="row"><input type="number" id="setPort" aria-label="${esc(tr('Gateway port'))}" value="${esc(s.gatewayPort)}" data-style="width:120px" min="1024" max="65535"></div>
        <div class="muted small" data-i18n="Auto health check">Auto health check</div><div><select id="setCheck" aria-label="${esc(tr('Auto health check'))}" data-style="width:auto">${[[0, 'Off'], [15, 'Every 15 min'], [60, 'Every hour'], [360, 'Every 6 hours'], [1440, 'Daily']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.checkIntervalMin) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select></div>
        <div class="muted small" data-i18n="Rotation reminders">Rotation reminders</div><div class="row"><input type="number" id="setLead" aria-label="${esc(tr('Rotation reminders'))}${tr(': ')}${esc(tr('days before a key expires or is due for rotation'))}" min="0" max="365" value="${esc(s.reminderLeadDays ?? 7)}" data-style="width:90px"><span class="small muted" data-i18n="days before a key expires or is due for rotation">days before a key expires or is due for rotation</span></div>
        <div class="muted small" data-i18n="Provider list feed">Provider list feed</div><div><input type="url" id="setFeed" aria-label="${esc(tr('Provider list feed'))}" data-i18n-placeholder="https://…/providers.json (optional)" placeholder="https://…/providers.json (optional)" value="${esc(s.providersFeedUrl)}"><div class="small muted" data-i18n="Refreshed daily. Leave blank to use the bundled list.">Refreshed daily. Leave blank to use the bundled list.</div><div id="pendingFeed">${pendingFeed.map(p => `<div class="row"><span class="small">${esc(p.name)} → ${esc([p.openaiBaseUrl, p.checkUrl].filter((u, i, arr) => u && arr.indexOf(u) === i).join(' · '))}</span><button class="btn" data-act="confirmFeed" data-id="${esc(p.id)}" data-pin="${esc(p.pin || '')}">${esc(tr('Confirm destination'))}</button></div>`).join('')}</div></div>
        ${updates.row}
      </div>
      <div class="row" data-style="margin-top:16px"><button class="btn primary" data-act="saveSettings" data-i18n="Save">Save</button>${updates.buttons}<button class="btn" data-act="openHome" data-i18n="Open data folder">Open data folder</button></div></section>
      <section class="panel settings-sec" id="networkPanel">${secH('tailscale', 'Tailscale Settings')}<div class="muted small" data-i18n="Loading network settings…">Loading network settings…</div></section>
      <section class="panel settings-sec" id="profilesPanel">${profilesPanel()}</section>
      <section class="panel settings-sec" id="securityPanel">${secH('security', 'Security')}<div class="kv">
        <div class="muted small" data-i18n="Auto-lock">Auto-lock</div><div class="row"><select id="setLock" aria-label="${esc(tr('Auto-lock'))}" data-style="width:auto">${[[0, 'Off'], [2, 'After 2 idle minutes'], [5, 'After 5 idle minutes'], [15, 'After 15 idle minutes'], [60, 'After 1 idle hour']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.security?.autoLockMin || 0) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select><span class="small muted" data-i18n="Hides keys until you unlock. The gateway keeps running.">Hides keys until you unlock. The gateway keeps running.</span></div>
        ${onMac() ? `<div class="muted small">Touch ID</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setTouch" ${s.security?.touchId ? 'checked' : ''}> <span data-i18n="Ask for Touch ID (or the app passcode) before showing or copying a secret">Ask for Touch ID (or the app passcode) before showing or copying a secret</span></label>
          <div class="small muted">${state.touchIdAvailable ? `${esc(tr("Turning security down (Touch ID off, longer auto-lock, agent secret access on, network access) always asks for Touch ID."))}` : s.security?.appPass ? `${esc(tr("This Mac has no Touch ID, so the app passcode is used instead."))}` : `${esc(tr("⚠ This Mac has no Touch ID and no app passcode is set, so the lock and this setting check nothing. Set an app passcode below."))}`}</div></div>` : ''}
        ${state.platform === 'win32' ? `<div class="muted small">Windows Hello</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setHello" ${s.security?.windowsHello ? 'checked' : ''} ${!s.security?.windowsHello && (!state.windowsHelloIncluded || !s.security?.appPass || state.profiles.length > 1) ? 'disabled' : ''}> <span data-i18n="Use Windows Hello to unlock InfinityKeys and approve sensitive actions">Use Windows Hello to unlock InfinityKeys and approve sensitive actions</span></label>
          <div class="small muted">${esc(tr(state.profiles.length > 1 ? 'Multiple profiles use their own app passcodes.' : !state.windowsHelloIncluded ? 'Windows Hello is unavailable in this build. Use an app passcode.' : !s.security?.appPass ? 'Set an app passcode below first. It is your fallback if Windows Hello is unavailable.' : 'Requires Windows 11 with Windows Hello set up. Your app passcode still works as a fallback.'))}</div></div>` : ''}
        <div class="muted small" data-i18n="App passcode">App passcode</div><div class="row"><input type="password" id="appPass" aria-label="${esc(tr('App passcode'))}" data-i18n-placeholder="${s.security?.appPass ? 'Change app passcode' : 'Set an app passcode (8+ characters)'}" autocomplete="new-password" data-style="max-width:240px">${pwShow('appPass')}
          <button class="btn sm" data-act="appPassSet" data-i18n="Save passcode">Save passcode</button>${s.security?.appPass ? '<button class="btn sm danger" data-act="appPassClear" data-i18n="Remove">Remove</button>' : ''}
          <span class="small muted">${onMac() ? `${esc(tr("Used to unlock and to approve security changes when Touch ID isn't available."))}` : `${esc(tr("Used to unlock and to approve security changes."))}`}</span></div>
        <div class="muted small" data-i18n="Vault passphrase">Vault passphrase</div><div>
          ${state.keyProtection === 'passphrase'
            ? `<div class="small"><span class="badge life-active" data-i18n="On">On</span> <span data-i18n="Encrypted. You enter the passphrase once each time the app starts.">Encrypted. You enter the passphrase once each time the app starts.</span></div>
               <div class="row" data-style="margin-top:6px"><input type="password" id="vpOld" data-i18n-placeholder="Current passphrase" placeholder="Current passphrase" autocomplete="current-password" data-i18n-label="Current vault passphrase" aria-label="Current vault passphrase" data-style="max-width:210px">${pwShow('vpOld')}
                 <input type="password" id="vpNew" data-i18n-placeholder="New passphrase (10+ characters)" placeholder="New passphrase (10+ characters)" autocomplete="new-password" data-i18n-label="New vault passphrase" aria-label="New vault passphrase" data-style="max-width:230px">${pwShow('vpNew')}
                 <button class="btn sm" data-act="vpChange" data-i18n="Change">Change</button><button class="btn sm danger" data-act="vpOff" data-i18n="Turn off">Turn off</button></div>`
            : state.keyProtection === 'dpapi'
            ? `<div class="small"><span class="badge life-active" data-i18n="Windows-protected">Windows-protected</span> <span data-i18n="The vault key is encrypted with Windows DPAPI for your user account. Malware running as you can still unlock it — a passphrase protects the keys even then.">The vault key is encrypted with Windows DPAPI for your user account. Malware running as you can still unlock it — a passphrase protects the keys even then.</span></div>
               <div class="row" data-style="margin-top:6px"><input type="password" id="vpNew" data-i18n-placeholder="Passphrase (10+ characters)" placeholder="Passphrase (10+ characters)" autocomplete="new-password" data-i18n-label="New vault passphrase" aria-label="New vault passphrase" data-style="max-width:230px">${pwShow('vpNew')}
                 <input type="password" id="vpNew2" data-i18n-placeholder="Repeat passphrase" placeholder="Repeat passphrase" autocomplete="new-password" data-i18n-label="Repeat vault passphrase" aria-label="Repeat vault passphrase" data-style="max-width:200px">${pwShow('vpNew2')}
                 <button class="btn sm primary" data-act="vpOn" data-i18n="Turn on">Turn on</button></div>`
            : `<div class="small muted" data-i18n="Off. Any process running as you can read the unencrypted vault key and open the vault. A passphrase encrypts that key. You enter it once at startup. The CLI and MCP server also need it (INFINITYKEYS_PASSPHRASE). If you forget it, only a recovery backup can restore your keys. Make one first.">Off. Any process running as you can read the unencrypted vault key and open the vault. A passphrase encrypts that key. You enter it once at startup. The CLI and MCP server also need it (INFINITYKEYS_PASSPHRASE). If you forget it, only a recovery backup can restore your keys. Make one first.</div>
               ${state.platform === 'win32' && state.keyProtection === 'file' ? `<div class="small muted" data-style="margin-top:4px" data-i18n="This vault was created before Windows key protection. The next time InfinityKeys opens the vault it moves the key into Windows-protected (DPAPI) storage automatically.">This vault was created before Windows key protection. The next time InfinityKeys opens the vault it moves the key into Windows-protected (DPAPI) storage automatically.</div>` : ''}
               <div class="row" data-style="margin-top:6px"><input type="password" id="vpNew" data-i18n-placeholder="Passphrase (10+ characters)" placeholder="Passphrase (10+ characters)" autocomplete="new-password" data-i18n-label="New vault passphrase" aria-label="New vault passphrase" data-style="max-width:230px">${pwShow('vpNew')}
                 <input type="password" id="vpNew2" data-i18n-placeholder="Repeat passphrase" placeholder="Repeat passphrase" autocomplete="new-password" data-i18n-label="Repeat vault passphrase" aria-label="Repeat vault passphrase" data-style="max-width:200px">${pwShow('vpNew2')}
                 <button class="btn sm primary" data-act="vpOn" data-i18n="Turn on">Turn on</button></div>`}
        </div>
        <div class="muted small" data-i18n="Clipboard auto-clear">Clipboard auto-clear</div><div class="row"><input type="number" id="setClipClear" aria-label="${esc(tr('Clipboard auto-clear'))}" min="0" max="600" value="${esc(s.security?.clipboardClearSec ?? 30)}" data-style="width:90px"><span class="small muted" data-i18n="seconds after copying a secret (0 = keep). Covers Copy, the universal key, cloud secrets and agent snippets.">seconds after copying a secret (0 = keep). Covers Copy, the universal key, cloud secrets and agent snippets.</span></div>
        <div class="muted small" data-i18n="Clipboard watcher">Clipboard watcher</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setClip" ${s.clipboardWatch ? 'checked' : ''}> <span data-i18n="When I copy something that looks like a new API key, offer to save it">When I copy something that looks like a new API key, offer to save it</span></label><div class="small muted" data-i18n="Off by default. Nothing is saved unless you click the notification and confirm.">Off by default. Nothing is saved unless you click the notification and confirm.</div></div>
        <div class="muted small" data-i18n="Alert webhook">Alert webhook</div><div><input type="url" id="setHook" aria-label="${esc(tr('Alert webhook'))}" placeholder="${esc(s.alerts?.webhookHost ? tr('Set (%s). Type a new URL to replace it').replace('%s', () => s.alerts.webhookHost) : tr('https://… (Discord, Telegram or generic; leave empty)'))}" value="">${s.alerts?.webhookHost ? '<button class="btn sm" data-act="hookRemove" data-style="margin-top:6px" data-i18n="Remove webhook">Remove webhook</button>' : ''}<div class="small muted">${esc(tr("Optional, empty by default, https only. Sent when every key in the chain fails, a usage cap is reached, or a key stops working. The payload has key names, providers and states only, never a secret. For Telegram, put ?chat_id=… in the URL."))}</div></div>
      </div><div class="row" data-style="margin-top:12px"><button class="btn primary" data-act="saveSecurity" data-i18n="Save security settings">Save security settings</button></div></section>
      <section class="panel settings-sec" id="exportPanel">${secH('export', 'Export &amp; Import Keys')}
        <p class="small muted" data-i18n="Saves every key (provider, name, label, note, tags, env variable name, value, created date) plus your cloud credentials and OAuth tokens to one file. Files are saved with owner-only permissions (600) and every export is written to the audit log.">Saves every key (provider, name, label, note, tags, env variable name, value, created date) plus your cloud credentials and OAuth tokens to one file. Files are saved with owner-only permissions (600) and every export is written to the audit log.</p>
        <h3 class="sub-h"><span data-i18n="Encrypted export">Encrypted export</span> <span class="tag" data-i18n="recommended">recommended</span></h3>
        <p class="small muted"><span data-i18n="A JSON file with a readable header and the keys encrypted under a password you choose (scrypt + AES-256-GCM). Use the same password to import it.">A JSON file with a readable header and the keys encrypted under a password you choose (scrypt + AES-256-GCM). Use the same password to import it.</span></p>
        <div class="row"><input type="password" id="exPass" aria-label="${esc(tr('Export password (10+ characters)'))}" data-i18n-placeholder="Export password (10+ characters)" placeholder="Export password (10+ characters)" autocomplete="new-password" data-style="max-width:240px">${pwShow('exPass')}
          <input type="password" id="exPass2" aria-label="${esc(tr('Repeat password'))}" data-i18n-placeholder="Repeat password" placeholder="Repeat password" autocomplete="new-password" data-style="max-width:200px">${pwShow('exPass2')}
          <button class="btn primary" data-act="exportEnc" data-i18n="Export encrypted…">Export encrypted…</button></div>
        <h3 class="sub-h" data-i18n="Unencrypted export">Unencrypted export</h3>
        <div class="warnline small" data-i18n="⚠ Anyone who opens this file can use every key in it. Use it only to move keys into another tool, then delete the file.">⚠ Anyone who opens this file can use every key in it. Use it only to move keys into another tool, then delete the file.</div>
        <div class="row" data-style="margin-top:8px"><select id="exPlainFmt" aria-label="${esc(tr('Export format'))}" data-style="width:auto"><option value="plain" data-i18n="Plain JSON (.json)">Plain JSON (.json)</option><option value="env" data-i18n=".env file (NAME=value)">.env file (NAME=value)</option></select>
          <button class="btn danger" data-act="exportPlain" data-i18n="Export without encryption…">Export without encryption…</button></div>
        <h3 class="sub-h"><span data-i18n="Key register">Key register</span> <span class="tag" data-i18n="no secrets">no secrets</span></h3>
        <p class="small muted">${esc(tr("A Markdown table of every key in this profile, with purpose, environment, how agents reach it, dates, dashboard link, status and last health. It never contains a key value, not even a masked one, so it's safe to keep in your notes. Agents can get the same table through the MCP key_register tool."))}</p>
        <div class="row"><button class="btn" data-act="exportRegister" data-i18n="Export key register…">Export key register…</button></div>
        <h3 class="sub-h" data-i18n="Import an export">Import an export</h3>
        <div class="row"><input type="password" id="imPass" aria-label="${esc(tr('Export password (blank for a plain file)'))}" data-i18n-placeholder="Export password (blank for a plain file)" placeholder="Export password (blank for a plain file)" autocomplete="off" data-style="max-width:280px">${pwShow('imPass')}
          <button class="btn" data-act="importExport" data-i18n="Import export file…">Import export file…</button><span class="small muted" data-i18n="Keys you already have are skipped.">Keys you already have are skipped.</span></div></section>
      <section class="panel settings-sec" id="recoveryBackup">${secH('backup', 'Recovery Backup')}
        <p class="small muted" data-i18n="Keep the encrypted backup file somewhere you can reach without this device. Save its backup passphrase separately. You need both to recover your keys; a Web Vault login reset cannot decrypt a backup.">Keep the encrypted backup file somewhere you can reach without this device. Save its backup passphrase separately. You need both to recover your keys; a Web Vault login reset cannot decrypt a backup.</p>
        <p class="small muted" data-i18n="Restore on a new device brings API keys, stored credentials, and fallback order into an empty profile. It keeps this device’s security settings and Universal Key. Set up device unlock again and review routing and spend limits before reconnecting your agents.">Restore on a new device brings API keys, stored credentials, and fallback order into an empty profile. It keeps this device’s security settings and Universal Key. Set up device unlock again and review routing and spend limits before reconnecting your agents.</p>
        <div class="row"><input type="password" id="bkPass" aria-label="${esc(tr('Backup passphrase'))}" data-i18n-placeholder="Backup passphrase (10+ characters)" placeholder="Backup passphrase (10+ characters)" autocomplete="new-password" data-style="max-width:300px">${pwShow('bkPass')}
          <button class="btn primary" data-act="backupCreate" data-i18n="Create backup…">Create backup…</button>
          <select id="bkMode" aria-label="${esc(tr('Restore mode'))}" data-style="width:auto"><option value="recover" data-i18n="Restore on a new device">Restore on a new device</option><option value="merge" data-i18n="Restore: merge into this vault">Restore: merge into this vault</option><option value="replace" data-i18n="Restore: replace this vault">Restore: replace this vault</option></select>
          <button class="btn" data-act="backupRestore" data-i18n="Restore…">Restore…</button></div></section>
      <section class="panel settings-sec" id="gitHookPanel">${secH('git', 'Git Pre-commit Hook')}
        <p class="small muted">${esc(tr("Blocks a commit when the staged files contain an API key, using the same detector as Leak Scan. Bypass once with git commit --no-verify. Existing hooks you wrote are never overwritten."))}</p>
        <button class="btn" data-act="hookInstall" data-i18n="Install in a repository…">Install in a repository…</button></section>
      <section class="panel settings-sec danger-zone" id="dangerPanel">${secH('danger', 'Danger zone')}
        <p class="small muted">${esc(tr("Remove every API key, cloud credential and OAuth token from the profile"))} <b>${esc(state.profile?.name || tr('Active profile'))}</b>. ${onMac() ? `${esc(tr("Your settings, passcodes and universal key stay. Review the list first, then confirm with Touch ID or your app passcode and type a phrase."))}` : `${esc(tr("Your settings, passcodes and universal key stay. Review the list first, then confirm with your app passcode (if set) and type a phrase."))}`} ${esc(tr("By default an encrypted safety copy is kept so you can undo it."))} <b>${esc(tr("That copy still holds the removed secrets"))}.</b> ${esc(tr("Older backups do too. Revoke keys at the provider if they must stop working."))}</p>
        <button class="btn danger" data-act="removeAll" data-i18n="Remove all data…">Remove all data…</button></section>
        </div>
      </div>`;
  }
};

// Keys the vault holds as API keys that are really tokens (a name like CLAUDE_CODE_OAUTH_TOKEN or DISCORD_BOT_TOKEN). The API-key
// checker reads them as "invalid", and one in the fallback chain would be sent to an LLM provider. One click moves them.
function tokenStrayPanel(strays, compact = false) {
  if (!strays.length) return '';
  return `<div class="panel swap-panel"><div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">${esc(tr(strays.length === 1 ? '1 key is really a token' : '{n} keys are really tokens').replace('{n}', strays.length))}</h2>
      <button class="btn sm primary" data-act="moveTokens" data-ids="${esc(strays.map(k => k.id).join(','))}">${esc(tr(strays.length === 1 ? 'Move it to Tokens' : 'Move all to Tokens'))}</button></div>
    <p class="small muted">${compact ? `${esc(tr("These are stored as API keys. They are not health-checked, and they are kept out of the fallback chain and every route."))} ` : ''}${esc(tr("Moving one stores its secret in Tokens and removes the API-key entry. The value itself is not changed."))}</p>
    ${strays.map(k => `<div class="swap-row"><div class="grow"><b>${esc(k.name)}</b> <span class="small muted">${esc(k.masked)}</span>${k.inChain ? ' <span class="pill" data-i18n="in fallback chain">in fallback chain</span>' : ''}</div>
      <button class="btn sm" data-act="moveTokens" data-ids="${esc(k.id)}" data-i18n="Move to Tokens">Move to Tokens</button></div>`).join('')}</div>`;
}

// "Version X is out" above every view, until the person downloads it or picks Not now for that version.
const UPDATE_DISMISSED = 'ik-update-dismissed';
function sidebarMode() {
  let dismissedVersion = null;
  try { dismissedVersion = languageStorage()?.getItem(UPDATE_DISMISSED); } catch {}
  return sidebarUpdateMode(state, dismissedVersion);
}
function renderSidebarUpdate(mode = sidebarMode()) {
  const gear = document.querySelector('.nav-bottom [data-view="settings"]');
  const button = $('#navUpdateBtn');
  gear?.classList.toggle('upd-glow', mode === 'download');
  if (!button) return;
  button.classList.toggle('upd-avail', mode === 'download' || mode === 'install');
  button.disabled = mode === 'locked';
  const tip = mode === 'install' ? tr('Restart & install')
    : mode === 'download' ? `${tr('Download')} (${state.update.version})`
    : mode === 'store' ? tr('Open Microsoft Store')
    : tr('Check for updates');
  button.title = tip;
  button.setAttribute('aria-label', tip);
}
function updateBanner() {
  if (sidebarMode() !== 'download') return '';
  const u = state.update;
  return `<div class="update-banner" role="status"><span class="grow"><b>${esc(tr('A new version of InfinityKeys is out:'))} ${esc(u.version)}</b> <span class="muted">${esc(tr('You have'))} ${esc(state.version || '')}.</span></span>
    <button class="btn sm primary" data-act="updDownloads" data-i18n="Download">Download</button><button class="btn sm" data-act="updDismiss" data-i18n="Not now">Not now</button></div>`;
}

function render() {
  if (!state) return;
  clearRevealedSecrets();
  if (view !== 'vault' || state.sealed || state.locked) vaultDetailOpen = false;
  const jumpToLocalModels = view === 'localmodels';
  if (jumpToLocalModels) { view = 'universal'; localModelsOpen = true; }
  // The Settings gear lives in .nav-bottom (outside #nav), so it is matched by data-view as well.
  for (const b of document.querySelectorAll('#nav button, .nav-bottom button[data-view]')) {
    const parent = vaultPage(view) ? 'vault'
      : view === 'diagnostics' ? 'leaks' : ACTIVITY_VIEWS.includes(view) ? 'activity' : view;
    const on = b.dataset.view === parent;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  renderSidebarUpdate();
  // A sealed (passphrase-protected, not yet unlocked) profile has no vault data to draw any view from.
  // Nothing is drawn behind the lock screen, and nothing else is loaded or asked for while locked.
  if (view !== 'universal' || state.sealed || state.locked) { localModelsOpen = false; clearLocalModels(); ukDraft = null; }
  if (state.sealed || state.locked) {
    agentSetupCache = null;
    mcpInfoCache = null;
    if (modal.open && modal.classList.contains('client-setup-dialog')) modal.close('cancel');
    main.innerHTML = ''; renderLock(); return;
  }
  const onTab = main.contains(document.activeElement) && document.activeElement.matches('[role="tab"]');
  const focusId = document.activeElement?.id; const pos = document.activeElement?.selectionStart;
  // A redraw must not drop the keyboard's place: a button without an id is found again by what it does.
  const at = main.contains(document.activeElement) && !focusId ? document.activeElement : null;
  const sameButton = focusSelector(at);
  if (document.activeElement?.closest?.('#ukGuided, #ukPolicy')) ukRefocus = focusSelector(document.activeElement);
  const inPane = at?.closest('#vaultDetail, #vaultList')?.id;
  const oldList = $('#vaultList'), listTop = oldList?.scrollTop || 0, listCat = oldList?.dataset.cat;
  if (!views[view]) view = 'vault';
  document.documentElement.setAttribute('data-view', view);
  const menuLabel = $('#navMenuLabel');
  if (menuLabel) menuLabel.textContent = view === 'settings' ? tr('Settings') : (document.querySelector('#nav button.active span:not(.ico)')?.textContent || '');
  main.innerHTML = views[view]();
  for (const [id, key] of [['vaultProtect', 'protect'], ['vaultMoreBroken', 'moreBroken'], ['vaultOther', 'other'], ['ukAbout', 'ukAbout'], ['ukKeySettings', 'ukKeySettings'], ['ukEndpoints', 'ukEndpoints'], ['ukTuning', 'ukTuning'], ['gwLogPanel', 'gwLogPanel'], ['connectAbout', 'connectAbout']]) {
    const d = $('#' + id);
    if (d && vaultOpen[key] && !d.open) d.open = true;
    d?.addEventListener('toggle', () => { if (d.isConnected) vaultOpen[key] = d.open; });
  }
  const extraKeys = $('#additionalGatewayKeys');
  extraKeys?.addEventListener('toggle', () => { if (extraKeys.isConnected) additionalGatewayKeysOpen = extraKeys.open; });
  main.querySelector('.head:has(h1)')?.insertAdjacentHTML('afterend', updateBanner());
  measureHead();
  if (view === 'settings') markSettingsSection();
  if (focusId && $('#' + focusId)) { const el = $('#' + focusId); el.focus(); if (pos != null && el.setSelectionRange) el.setSelectionRange(pos, pos); }
  else if (sameButton) main.querySelector(`${inPane ? `#${inPane} ` : ''}${sameButton}`)?.focus({ preventScroll: true });
  const list = $('#vaultList'); if (list && list.dataset.cat === listCat) list.scrollTop = listTop;
  // One Tab stop per tab strip; the arrow keys move inside it. Redrawing must not drop focus from the strip.
  for (const tab of main.querySelectorAll('[role="tab"]')) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
  if (onTab) (main.querySelector('[role="tab"][aria-selected="true"]') || main).focus({ preventScroll: true });
  if (view === 'universal') loadLog();
  if (view === 'home') {
    loadHome();
    // Use the same local readiness check as Chat. Discard late replies after navigation, lock or a profile switch.
    const status = $('#homeAgentStatus');
    workspace.readiness().then(reason => {
      if (!status?.isConnected) return;
      const label = reason ? ({ revoked: 'The agent is disconnected', 'no-key': 'Add a key to start', gateway: 'Gateway off', chatgpt: 'Sign in to ChatGPT again' }[reason] || 'Not checked') : 'Ready';
      status.innerHTML = `<span class="home-pill${reason ? ' warning' : ''}">${esc(tr(label))}</span>`;
    });
  }
  if (view === 'vault') {
    loadCloud();
    const picked = $('#vaultDetail [data-secret]')?.dataset.secret; if (picked) loadPerf(picked);
  }
  if (view === 'tokens') loadOAuth();
  const localPanel = $('#localModelsPanel');
  localPanel?.addEventListener('toggle', () => {
    if (!localPanel.isConnected || state.locked || state.sealed) return;
    localModelsOpen = localPanel.open;
    if (!localPanel.open) { clearLocalModels(); drawLocalModels(); }
    else if (!localModels.listing) loadLocalModels();
  });
  if (localPanel?.open) {
    if (!localModels.listing) loadLocalModels();
    else drawLocalModels();
    if (jumpToLocalModels) queueMicrotask(() => {
      if (!localPanel.isConnected) return;
      localPanel.scrollIntoView({ block: 'start' });
      localPanel.querySelector('summary')?.focus({ preventScroll: true });
    });
  }
  if (view === 'settings') loadNetwork();
  renderLock();
  if (view === 'agents') { workspace.mount(); loadAgents(); loadWorkflows(); loadMcp(); loadAccessPanels(); }
  if (view === 'monitor') loadReports();
  if (view === 'universal') { loadRoutes(); loadCombos(); loadResilience(); loadUkDraft(); }
  if (view === 'spend') loadSpend();
  if (view === 'agentkeys' || view === 'universal') loadScoped();
  if (view === 'team') loadTeam();
  if (view === 'leaks') loadHoney();
  if (view === 'leaks' && !leak.roots) call('leaks:defaults').then(r => { leak.roots = r.roots; leak.includeICloud = r.includeICloud; if (view === 'leaks') render(); });
  if (view === 'audit') loadAudit();
  if (view === 'diagnostics') loadDiagnostics();
}

// Local inventory is read-only; DSH is copied as a command, never executed by the renderer.
const localModels = { listId: 0, listing: false, loading: false, models: [], truncated: false, listError: false, captionId: 0, caption: null };
function clearLocalModels() {
  if (!localModels.listing && !localModels.caption) return;
  localModels.listId++; localModels.captionId++;
  Object.assign(localModels, { listing: false, loading: false, models: [], truncated: false, listError: false, caption: null });
}
function sizeOfLocalModel(size) {
  if (!Number.isFinite(size) || size <= 0) return '—';
  const unit = size >= 1e9 ? ['GB', 1e9] : size >= 1e6 ? ['MB', 1e6] : size >= 1e3 ? ['kB', 1e3] : ['B', 1];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(size / unit[1])} ${unit[0]}`;
}
function localDshCommand(model) {
  // Use a conservative grammar as well as quoting for shell/argument safety.
  return /^[A-Za-z0-9][A-Za-z0-9./_:-]{0,254}$/.test(model)
    ? `infinitykeys run dsh --local-model '${model}' -- --profile headless` : '';
}
function drawLocalModels() {
  const el = $('#localModelsResults'); if (!el) return;
  $('#localModelsRefresh').disabled = localModels.loading;
  if (localModels.loading) { el.innerHTML = '<p class="small muted" data-i18n="Loading…">Loading…</p>'; }
  else if (localModels.listError) {
    el.innerHTML = '<p class="small warnline" data-i18n="Local Ollama is unavailable. Start it on this computer, then refresh.">Local Ollama is unavailable. Start it on this computer, then refresh.</p>';
  } else if (!localModels.models.length) {
    el.innerHTML = '<p class="small muted" data-i18n="No installed models found. Manage your models in Ollama, then refresh.">No installed models found. Manage your models in Ollama, then refresh.</p>';
  } else {
    el.innerHTML = `${localModels.truncated ? '<p class="small muted" data-i18n="Only part of the installed model list is shown.">Only part of the installed model list is shown.</p>' : ''}
      <div class="grid">${localModels.models.map((m, idx) => {
        const caps = Array.isArray(m.capabilities) ? m.capabilities : [];
        const command = caps.includes('tools') ? localDshCommand(m.name) : '';
        return `<article class="card prov"><h2 class="name mono">${esc(m.name)}</h2>
          <div class="row small"><span class="muted">${esc(sizeOfLocalModel(m.size))}</span>
          ${caps.length ? caps.map(cap => `<span class="tag">${esc(cap)}</span>`).join(' ') : '<span class="muted" data-i18n="Capabilities not reported">Capabilities not reported</span>'}</div>
          ${caps.includes('vision') ? `<div class="actions"><button type="button" class="btn sm" data-act="localCaption" data-i="${idx}"${localModels.caption?.pending ? ' disabled' : ''} data-i18n="Caption an image">Caption an image</button></div>` : ''}
          ${command ? `<div class="small muted" data-i18n="DeepSeek Harness command">DeepSeek Harness command</div>
            <div class="codebox">${esc(command)}</div><div class="actions"><button type="button" class="btn sm" data-copy="${esc(command)}" data-i18n="Copy command">Copy command</button></div>` : ''}
        </article>`;
      }).join('')}</div>`;
  }
  const out = $('#localCaptionPanel');
  const result = localModels.caption;
  out.hidden = !result;
  if (!result) { out.replaceChildren(); return; }
  if (result.pending) out.innerHTML = '<p class="small muted" data-i18n="Waiting for image selection or caption…">Waiting for image selection or caption…</p>';
  else if (result.error) out.innerHTML = '<p class="small warnline" data-i18n="Could not caption the image. Check that Ollama and the vision model are available, then try again.">Could not caption the image. Check that Ollama and the vision model are available, then try again.</p>';
  else out.innerHTML = `<div class="row"><h2 class="grow" data-i18n="Image caption">Image caption</h2><span class="mono small">${esc(result.model)}</span>
    <button type="button" class="btn sm" data-act="localCaptionClear" data-i18n="Clear caption">Clear caption</button></div>
    <div class="codebox">${esc(result.text)}</div>`;
}
async function loadLocalModels() {
  if (localModels.loading || view !== 'universal' || !$('#localModelsPanel')?.open || state.locked || state.sealed) return;
  const request = ++localModels.listId;
  Object.assign(localModels, { listing: true, loading: true, listError: false });
  drawLocalModels();
  try {
    const data = await call('local-models:list');
    if (request !== localModels.listId) return;
    localModels.models = Array.isArray(data?.models) ? data.models.filter(m => typeof m?.name === 'string') : [];
    localModels.truncated = !!data?.truncated;
  } catch {
    if (request !== localModels.listId) return;
    localModels.listError = true;
  } finally {
    if (request === localModels.listId) { localModels.loading = false; drawLocalModels(); }
  }
}
async function captionLocalModel(index) {
  if (view !== 'universal' || !$('#localModelsPanel')?.open || state.locked || state.sealed || localModels.caption?.pending) return;
  const m = localModels.models[index];
  if (!Array.isArray(m?.capabilities) || !m.capabilities.includes('vision')) return;
  const request = ++localModels.captionId;
  localModels.caption = { pending: true };
  drawLocalModels();
  try {
    const data = await call('local-models:caption', m.name, locale);
    if (request !== localModels.captionId) return;
    localModels.caption = data ? { text: data.text, model: data.model || m.name } : null;
  } catch {
    if (request !== localModels.captionId) return;
    localModels.caption = { error: true };
  } finally {
    if (request === localModels.captionId) drawLocalModels();
  }
}

async function loadDiagnostics() {
  const el = $('#diagBody'); if (!el) return;
  const d = await safely(() => call('diagnostics:get')); if (!d || !$('#diagBody')) return;
  const c = d.health.counts || {};
  const agents = Object.entries(d.usage?.byAgent || {});
  el.innerHTML = `<div class="kv">
      <div class="muted small" data-i18n="Gateway">Gateway</div><div>${d.gateway.running ? `${esc(tr('on'))} :${esc(d.gateway.port)}` : `${esc(tr('off'))}${d.gateway.error ? ` — ${esc(tr(d.gateway.error))}` : ''}`}</div>
      <div class="muted small" data-i18n="Keystore">Keystore</div><div class="mono">${esc(d.keystore)}</div>
      <div class="muted small" data-i18n="Clipboard auto-clear">Clipboard auto-clear</div><div>${esc(d.clipboardClearSec)}s</div>
      <div class="muted small" data-i18n="Alert webhook">Alert webhook</div><div>${esc(tr(d.webhook ? 'set' : 'off'))}</div>
    </div>
    <div class="cards workspace-stats" data-style="margin-top:16px">${[['total','Keys'],['valid','Valid'],['invalid','Invalid'],['provider_down','Provider down'],['no_credits','No credits']].map(([k,l]) => `<div class="card stat"><div class="n">${c[k] ?? 0}</div><div class="l" data-i18n="${esc(l)}">${l}</div></div>`).join('')}</div>
    ${d.health.issues?.length ? `<ul class="issues small">${d.health.issues.map(i => `<li>${esc(tr(i))}</li>`).join('')}</ul>` : ''}
    <h2 data-i18n="Usage today by agent">Usage today by agent</h2>
    ${agents.length ? `<table class="mini"><thead><tr><th data-i18n="Agent">Agent</th><th class="num" data-i18n="Requests">Requests</th><th class="num" data-i18n="Est. cost">Est. cost</th></tr></thead><tbody>
      ${agents.map(([id, b]) => `<tr><td>${esc(id)}</td><td class="num">${fmtInt(b.requests)}</td><td class="num">${money(b.cost)}</td></tr>`).join('')}</tbody></table>` : '<p class="small muted" data-i18n="No gateway traffic today.">No gateway traffic today.</p>'}
    <h2 data-i18n="Recent gateway events">Recent gateway events</h2>
    ${(d.log || []).length ? `<div class="diag-events">${d.log.map(e => `<div class="small"><time class="muted">${esc(e.at || '')}</time><b>${esc(e.type || '')}</b><span>${esc(e.key || '')}</span><span class="mono">${esc(e.status || '')}</span></div>`).join('')}</div>` : '<p class="small muted" data-i18n="No events yet.">No events yet.</p>'}`;
}

const PALETTE = [
  ['home', 'Home'],
  ['vault', 'Vault'],
  ...VAULT_SECTIONS.map(({ id, label }) => [
    vaultPage(id) ? id : `vault:${id}`,
    `Vault › ${label}`
  ]),
  ['leaks', 'Security & Diagnostics › Leak Scan'], ['universal', 'Universal Key'], ['spend', 'Activity › Usage'], ['agentkeys', 'Unique Keys'], ['team', 'Team Members'],
  ['audit', 'Keys Audit'], ['agents', 'Agent Workspace'],
  ['monitor', 'Agent Monitor'], ['localmodels', 'Universal Key › Local Models'], ['diagnostics', 'Security & Diagnostics › Diagnostics'], ['settings', 'Settings'],
  ['settings#networkPanel', 'Settings › Tailscale Settings'], ['settings#exportPanel', 'Settings › Export & Import Keys'], ['settings#appearancePanel', 'Settings › Appearance']
];
// What Search can do besides opening a page. Each runs the same handler as its button, so every existing check and confirmation applies.
const PALETTE_ACTIONS = [['checkAll', 'Check all keys'], ['ukCopy', 'Copy universal key'], ['add', 'Add key'], ['import', 'Import files'], ['paste', 'Paste keys'], ['lockNow', 'Lock now']];
let paletteOpener = null;   // what had focus before Search opened, so Escape can go back to it
// Settings is one long page: mark the section being read. At the very bottom that is the last one, however short.
/** The page header's height and where the page starts, for the looks where it stays put while the page scrolls under it (steel.css). */
const headSize = new ResizeObserver(() => measureHead());
function measureHead() {
  const head = main.querySelector('.head:has(h1)');
  if (!head) return headSize.disconnect();
  if (measureHead.seen !== head) { headSize.disconnect(); headSize.observe(head); headSize.observe(main); measureHead.seen = head; }
  const style = document.documentElement.style;
  for (const [name, n] of [['--head-h', head.getBoundingClientRect().height], ['--main-at', main.getBoundingClientRect().top]]) {
    const px = `${+n.toFixed(3)}px`;
    if (style.getPropertyValue(name) !== px) style.setProperty(name, px);
  }
}
/** Where the readable part of the page starts: below the header when it stays put. */
const pageTop = () => main.getBoundingClientRect().top + (parseFloat(getComputedStyle(main).scrollPaddingTop) || 0);
let settingsJump = null;   // the section just jumped to, until the page is scrolled away from there
function markSettingsSection() {
  const index = main.querySelector('.settings-index'); if (!index) return;
  const top = pageTop() + 80, end = main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 2;
  const buttons = [...index.children].filter(b => document.getElementById(b.dataset.target));
  const read = buttons.filter(b => document.getElementById(b.dataset.target).getBoundingClientRect().top <= top);
  const jumped = settingsJump?.at === main.scrollTop && buttons.find(b => b.dataset.target === settingsJump.id);
  const now = jumped || (end ? buttons.at(-1) : read.at(-1)) || buttons[0];
  for (const b of index.children) if (b === now) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
}
main.addEventListener('scroll', () => { if (view === 'settings') requestAnimationFrame(markSettingsSection); }, { passive: true });
function openPalette() {
  if (!state || state.locked || state.sealed || document.querySelector('dialog[open]')) return;
  const box = $('#palette'); if (!box || !box.hidden) return;
  closeNavDrawer({ restoreFocus: true });
  paletteOpener = document.activeElement;
  box.hidden = false;
  $('#navPalBtn')?.setAttribute('aria-expanded', 'true');
  const input = $('#palQ');
  input.value = '';
  fillPalette('');
  input.focus();
}
function closePalette({ restoreFocus = false } = {}) {
  const box = $('#palette');
  if (!box || box.hidden) return;
  box.hidden = true;
  const button = $('#navPalBtn');
  button?.setAttribute('aria-expanded', 'false');
  // A refresh may have redrawn the page, so look the opener up again by id.
  const opener = paletteOpener?.isConnected ? paletteOpener : paletteOpener?.id ? document.getElementById(paletteOpener.id) : null;
  paletteOpener = null;
  if (restoreFocus) (opener && opener !== document.body ? opener : button)?.focus();
}
function fillPalette(q) {
  const list = $('#palList'); if (!list) return;
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = PALETTE.map(([id, label]) => [id, label.split(' › ').map(tr).join(' › ')])
    .filter(([, label]) => terms.every(term => label.toLowerCase().includes(term)));
  palIdx = 0;
  // Pages first, then actions, then saved keys by name. A key is listed by name, provider and K-number only; no secret
  // or masked value is put in the list. Destructive actions go through the same confirmation as their buttons.
  const item = (i, attrs, name, dest = '', icon = 'M5 12h14M13 6l6 6-6 6') => `<button type="button" role="option" id="palOpt${i}" aria-selected="${i === 0}" class="pal-item${i === 0 ? ' active' : ''}" ${attrs} ${i === 0 ? 'data-pal-first' : ''}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg>${dest ? `<span class="pal-dest">${esc(dest)} › </span>` : ''}<span class="pal-name">${esc(name)}</span></button>`;
  const matches = (text) => terms.every(term => text.toLowerCase().includes(term));
  const rows = hits.map(([id, l]) => { const path = l.split(' › '); const name = path.pop(); return { attrs: `data-pal="${esc(id)}"`, name, dest: path.join(' › ') }; });
  const bolt = 'M13 3 5 14h6l-1 7 8-11h-6z';
  const actions = terms.length ? PALETTE_ACTIONS.filter(([act]) => act !== 'ukCopy' || view === 'universal').map(([act, label]) => [act, act === 'ukCopy' ? `${tr(label)}${tr(': ')}${tr(ukNow()?.name || '')}` : tr(label)])
    .filter(([, label]) => matches(`${tr('Action')} ${label}`)) : [];
  for (const [act, label] of actions) rows.push({ group: 'Actions', attrs: `data-act="${act}"`, name: label, dest: tr('Action'), icon: bolt });
  const keyHits = terms.length ? (state?.keys || []).filter(k => matches([k.name, provName(k.provider), regLabel(k.regNo)].join(' '))).slice(0, 6) : [];
  for (const k of keyHits) {
    const dest = [regLabel(k.regNo), k.name].filter(Boolean).join(' ');
    const id = `data-id="${esc(k.id)}"`;
    rows.push({ group: 'Keys', attrs: `data-act="palKey" ${id}`, name: tr('Show in Vault'), dest, icon: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM16 16l4 4' });
    if (!(isBad(k) && !k.token)) rows.push({ attrs: `data-act="copy" ${id}`, name: tr('Copy'), dest, icon: bolt });
    if (keyHits.length <= 2) {
      if (!k.token && !isRetired(k)) rows.push({ attrs: `data-act="check" ${id}`, name: tr('Check'), dest, icon: bolt });
      rows.push({ attrs: `data-act="edit" ${id}`, name: tr('Edit'), dest, icon: bolt });
      if (isBad(k) && !k.token) rows.push({ attrs: `data-act="swap" ${id}`, name: tr('Swap key'), dest, icon: bolt });
      rows.push({ attrs: `data-act="delete" ${id}`, name: `${tr('Delete')}…`, dest, icon: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' });
    }
  }
  list.innerHTML = rows.map((r, i) => `${r.group ? `<div class="pal-group" role="presentation">${esc(tr(r.group))}</div>` : ''}${item(i, r.attrs, r.name, r.dest, r.icon)}`).join('') || `<div class="small muted" role="status">${esc(tr('No matches'))}</div>`;
  const hitCount = rows.length;
  list.scrollTop = 0;
  const input = $('#palQ');
  if (hitCount) input?.setAttribute('aria-activedescendant', 'palOpt0'); else input?.removeAttribute('aria-activedescendant');
}
document.addEventListener('click', e => {
  const searchToggle = e.target.closest?.('[data-provider-search-toggle]');
  if (searchToggle) {
    const id = searchToggle.dataset.providerSearchToggle;
    const menu = document.querySelector(`[data-provider-search-menu="${CSS.escape(id)}"]`);
    if (menu) {
      menu.hidden = !menu.hidden; searchToggle.setAttribute('aria-expanded', String(!menu.hidden));
      if (!menu.hidden) { drawProviderSearch(id, $('#' + id + 'Search')?.value || ''); $('#' + id + 'Search')?.focus(); }
    }
    return;
  }
  const searchOption = e.target.closest?.('[data-provider-search-option]');
  if (searchOption) {
    const id = searchOption.dataset.providerSearchOption, select = $('#' + id);
    if (select) { select.value = searchOption.dataset.providerValue; select.dispatchEvent(new Event('change', { bubbles: true })); }
    const menu = document.querySelector(`[data-provider-search-menu="${CSS.escape(id)}"]`);
    if (menu) menu.hidden = true;
    document.querySelector(`[data-provider-search-toggle="${CSS.escape(id)}"]`)?.setAttribute('aria-expanded', 'false');
    return;
  }
  if (!e.target.closest?.('.provider-search-picker')) {
    document.querySelectorAll('.provider-search-menu:not([hidden])').forEach(menu => menu.hidden = true);
    document.querySelectorAll('.provider-search-trigger[aria-expanded="true"]').forEach(button => button.setAttribute('aria-expanded', 'false'));
  }
  if (e.target.closest?.('#navMenuBtn')) { if (document.querySelector('.sidebar.nav-open')) closeNavDrawer({ restoreFocus: true }); else openNavDrawer(); return; }
  if (e.target.closest?.('#nav button, .nav-bottom button, #navScrim') || !e.target.closest?.('.sidebar')) closeNavDrawer({ restoreFocus: !!e.target.closest('#navScrim'), toMain: !!e.target.closest?.('#nav button, .nav-bottom button[data-view], #navProfilePill') });
  for (const menu of document.querySelectorAll('.row-more[open]')) if (!menu.contains(e.target)) menu.open = false;
  if (e.target.closest?.('#navPalBtn')) { if ($('#palette').hidden) openPalette(); else closePalette({ restoreFocus: true }); return; }
  if (!e.target.closest?.('#palette')) closePalette();
  // An action chosen in Search closes it; the action itself runs in the main click handler below.
  if (e.target.closest?.('#palette [data-act]')) closePalette();
  if (e.target.closest?.('#navProfilePill')) { view = 'settings'; render(); $('#profilesPanel')?.scrollIntoView({ block: 'start' }); return; }
  const vc = e.target.closest?.('[data-vault-cat]');
  if (vc) { vaultCategoryFilter = vc.dataset.vaultCat; vaultDetailOpen = false; view = 'vault'; render(); return; }
  const item = e.target.closest?.('[data-pal]');
  if (item) {
    const [destination, anchor] = item.dataset.pal.split('#');
    const [page, category] = destination.split(':');
    if (page === 'vault') vaultCategoryFilter = category || 'regular';
    view = page; if (ACTIVITY_VIEWS.includes(view)) lastActivity = view;
    closePalette(); render(); main.scrollTop = 0; main.focus({ preventScroll: true });
    if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 60);
  }
});

function breakdown(title, map, names = {}) {
  const rows = Object.entries(map || {}).sort((a, b) => b[1].cost - a[1].cost || b[1].requests - a[1].requests).slice(0, 25);
  const allRequests = Object.values(map || {}).reduce((n, b) => n + (b.requests || 0), 0);
  const share = (b) => (allRequests ? Math.round((b.requests / allRequests) * 100) : 0);
  return `<div class="panel"><h2>${esc(tr(title))}</h2>${rows.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th></th><th class="num" data-i18n="Requests">Requests</th><th class="num" data-i18n="Tokens in">Tokens in</th><th class="num" data-i18n="Tokens out">Tokens out</th><th class="num" data-i18n="Est. cost">Est. cost</th></tr></thead><tbody>
    ${rows.map(([id, b]) => `<tr><td>${esc(names[id] || (onChatgptPlan(id) ? id.replace('chatgpt-plan', tr('ChatGPT plan')) : id))}${b.unpriced && !onChatgptPlan(id) ? ` <span class="tag" title="Requests with no known price" data-i18n-title="Requests with no known price">${b.unpriced} <span data-i18n="unpriced">unpriced</span></span>` : ''}${b.cached ? ` <span class="tag">${b.cached} <span data-i18n="cached">cached</span></span>` : ''}
        <div class="share"><div class="meter" aria-hidden="true"><span data-style="width:${share(b)}%"></span></div><span class="small muted">${share(b)}% <span data-i18n="of requests">of requests</span></span></div></td>
      <td class="num">${fmtInt(b.requests)}</td><td class="num">${fmtInt(b.tokensIn)}</td><td class="num">${fmtInt(b.tokensOut)}</td><td class="num">${onChatgptPlan(id) ? '—' : money(b.cost)}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="muted small" data-i18n="No requests in this period.">No requests in this period.</div>'}</div>`;
}

function capMeter(label, st, period) {
  const cap = period === 'daily' ? st.dailyUsd : st.monthlyUsd; const sp = period === 'daily' ? st.spentToday : st.spentMonth;
  if (!cap) return '';
  const pct = Math.min(100, (sp / cap) * 100);
  const cls = sp >= cap ? 'over' : pct >= (state._warnAt || 80) ? 'warn' : '';
  return `<div class="small"><div class="row"><span class="grow">${esc(label)} · ${esc(tr(period))}</span><span class="num">${money(sp)} / ${money(cap)}</span></div><div class="meter ${cls}"><span data-style="width:${pct.toFixed(1)}%"></span></div></div>`;
}

const ms = (v) => (v == null ? '—' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(v < 10000 ? 1 : 0)} s`);

/** Response times per provider: median and p95, until the first byte and for the whole answer. */
function speedPanel(speed = [], names = {}) {
  return `<div class="panel" id="speedPanel"><h2 data-i18n="Response times">Response times</h2>
    ${speed.length ? `<table class="mini"><thead><tr><th data-i18n="Provider">Provider</th><th class="num" data-i18n="Answers timed">Answers timed</th><th class="num" data-i18n="First byte, median">First byte, median</th><th class="num" data-i18n="First byte, p95">First byte, p95</th><th class="num" data-i18n="Whole answer, median">Whole answer, median</th><th class="num" data-i18n="Whole answer, p95">Whole answer, p95</th></tr></thead><tbody>
      ${speed.map(r => `<tr><td>${esc(names[r.provider] || r.provider)}</td><td class="num">${fmtInt(r.measured)}</td><td class="num">${ms(r.firstByteMs.p50)}</td><td class="num">${ms(r.firstByteMs.p95)}</td><td class="num">${ms(r.totalMs.p50)}</td><td class="num">${ms(r.totalMs.p95)}</td></tr>`).join('')}
    </tbody></table>
    <p class="small muted" data-i18n="p95: 95% of answers came at least this fast. First byte is how long until the provider starts answering; whole answer includes streaming the reply. Successful, uncached gateway requests only.">p95: 95% of answers came at least this fast. First byte is how long until the provider starts answering; whole answer includes streaming the reply. Successful, uncached gateway requests only.</p>`
    : '<div class="small muted" data-i18n="No timed gateway requests in this period yet.">No timed gateway requests in this period yet.</div>'}</div>`;
}

/** What it cost when conversations moved to another key or model and lost the prompt cache of the last one. */
function switchPanel(s = {}) {
  const note = 'When a chat moves to another key or model, the new one has to read the prompt again without a cache. This is what that added.';
  return `<div class="panel" id="switchPanel"><h2 data-i18n="Provider switches">Provider switches</h2>
    ${s.count ? `<table class="mini"><thead><tr><th class="num" data-i18n="Switches">Switches</th><th class="num" data-i18n="Tokens read again">Tokens read again</th><th class="num" data-i18n="Extra cost (est.)">Extra cost (est.)</th></tr></thead><tbody>
      <tr><td class="num">${fmtInt(s.count)}</td><td class="num">${s.unknown === s.count && !s.tokens ? '—' : fmtInt(s.tokens)}</td><td class="num">${s.unknown === s.count ? '—' : money(s.cost)}${s.unknown ? `<div class="small muted">${esc(tr('{n} with unknown cost').replace('{n}', fmtInt(s.unknown)))}</div>` : ''}</td></tr>
    </tbody></table>
    <p class="small muted">${esc(tr(note))}</p>` : '<div class="small muted" data-i18n="No provider switches in this period.">No provider switches in this period.</div>'}</div>`;
}

async function loadSpend() {
  const [u, c] = await Promise.all([call('usage:summary', spendPeriod), call('cache:stats')]);
  const el = $('#spendBody'); if (!el || view !== 'spend') return;
  const s = u.summary; const caps = u.caps; const cfg = u.capsConfig || {};
  state._warnAt = caps.warnAtPct;
  const hit = c.stats.hits + c.stats.misses ? `${Math.round(c.stats.hitRate * 100)}%` : '—';
  const lost = s.repaired && s.repaired.from !== 'memory' && Date.now() - Date.parse(s.repaired.at) < 30 * 86400_000 ? s.repaired : null;
  el.innerHTML = `${lost ? `<div class="panel s-rate_limited" id="usageRepaired" role="status">${esc(trf(lost.from === 'copy'
    ? 'The usage file was damaged on {date} and was put back from a copy made at {time}. Spending between the two is missing. The damaged file is kept as {file}.'
    : 'The usage file was damaged on {date} and there was no copy. Spending counts from zero since then, so check your caps and budgets. The damaged file is kept as {file}.',
  { date: stamp(lost.at), time: stamp(lost.copyAt), file: lost.kept }))}</div>` : ''}
    <div class="cards cards-spend">
      <div class="card stat"><div class="n">${money(s.total.cost)}</div><div class="l" data-i18n="Est. cost">Est. cost</div></div>
      <div class="card stat"><div class="n">${fmtInt(s.total.requests)}</div><div class="l" data-i18n="Requests">Requests</div></div>
      <div class="card stat"><div class="n">${fmtInt(s.total.tokensIn + s.total.tokensOut)}</div><div class="l" data-i18n="Tokens">Tokens</div></div>
      <div class="card stat"><div class="n ${s.total.errors ? 's-invalid' : ''}">${fmtInt(s.total.errors)}</div><div class="l" data-i18n="Failed">Failed</div></div>
      <div class="card stat"><div class="n">${hit}</div><div class="l" data-i18n="Cache hit rate">Cache hit rate</div></div>
      <div class="card stat" title="${esc(tr("Cache: what cache hits would have cost. Free tiers: what free answers would have cost at the same model's list price, where one is known."))}"><div class="n">${money(s.saved?.total || 0)}</div><div class="l" data-i18n="Saved">Saved</div><div class="small muted"><span data-i18n="cache">cache</span> ${money(s.saved?.cache || 0)} · <span data-i18n="free tiers">free tiers</span> ${money(s.saved?.freeTier || 0)}</div></div>
    </div>
    <div class="panel"><div class="row" data-style="margin-bottom:8px"><h2 class="grow" data-style="margin:0" data-i18n="Usage caps">Usage caps</h2>
      ${caps.global.state === 'over' ? `<span class="badge s-invalid">${esc(tr('cap reached'))} · ${esc(tr(caps.action === 'block' ? 'paid requests blocked' : 'free keys only'))}</span>` : caps.global.state === 'warn' ? '<span class="badge s-rate_limited" data-i18n="near cap">near cap</span>' : ''}</div>
      <div class="split" data-style="margin-bottom:12px">${capMeter(tr('All keys'), caps.global, 'daily')}${capMeter(tr('All keys'), caps.global, 'monthly')}
        ${Object.entries(caps.keys).map(([id, st]) => capMeter(u.keyNames[id] || id, st, 'daily') + capMeter(u.keyNames[id] || id, st, 'monthly')).join('')}</div>
      <div class="formgrid">
        <div><label for="capDaily" data-i18n="Daily cap, all keys (USD, 0 = none)">Daily cap, all keys (USD, 0 = none)</label><input type="number" id="capDaily" min="0" step="0.5" value="${esc(cfg.dailyUsd || 0)}"></div>
        <div><label for="capMonthly" data-i18n="Monthly cap, all keys (USD)">Monthly cap, all keys (USD)</label><input type="number" id="capMonthly" min="0" step="1" value="${esc(cfg.monthlyUsd || 0)}"></div>
        <div><label for="capWarn" data-i18n="Warn at (% of cap)">Warn at (% of cap)</label><input type="number" id="capWarn" min="1" max="100" value="${esc(cfg.warnAtPct || 80)}"></div>
        <div><label for="capAction" data-i18n="When a cap is hit">When a cap is hit</label><select id="capAction"><option value="fallback" ${cfg.action !== 'block' ? 'selected' : ''} data-i18n="Use free-tier keys only">Use free-tier keys only</option><option value="block" ${cfg.action === 'block' ? 'selected' : ''} data-i18n="Block requests">Block requests</option></select></div>
      </div>
      <details ${Object.keys(cfg.perKey || {}).length ? 'open' : ''}><summary data-i18n="Per-key caps">Per-key caps</summary>
        ${state.keys.length ? `<table class="mini"><thead><tr><th data-i18n="Key">Key</th><th data-i18n="Daily USD">Daily USD</th><th data-i18n="Monthly USD">Monthly USD</th></tr></thead><tbody>${state.keys.map(k => `<tr><td>${esc(k.name)}${providerBit(k.name, provName(k.provider)) ? ` <span class="muted small">${esc(providerBit(k.name, provName(k.provider)))}</span>` : ''}</td>
          <td><input type="number" min="0" step="0.5" data-capkey="${esc(k.id)}" data-capfield="dailyUsd" value="${esc(cfg.perKey?.[k.id]?.dailyUsd || 0)}" data-style="width:110px" aria-label="${esc(tr("Daily cap for"))} ${esc(k.name)}"></td>
          <td><input type="number" min="0" step="1" data-capkey="${esc(k.id)}" data-capfield="monthlyUsd" value="${esc(cfg.perKey?.[k.id]?.monthlyUsd || 0)}" data-style="width:110px" aria-label="${esc(tr("Monthly cap for"))} ${esc(k.name)}"></td></tr>`).join('')}</tbody></table>` : '<div class="small muted" data-i18n="Add keys first.">Add keys first.</div>'}
      </details>
      <div class="row" data-style="margin-top:14px"><button class="btn primary" data-act="saveCaps" data-i18n="Save caps">Save caps</button><span class="small muted" data-i18n="You get a Mac notification at the warning level and again when a cap is reached.">You get a Mac notification at the warning level and again when a cap is reached.</span></div>
    </div>
    <div class="split">${breakdown('By provider', s.byProvider, Object.fromEntries(providers.providers.map(p => [p.id, p.name])))}${breakdown('By model', s.byModel)}</div>
    ${s.byProvider?.['chatgpt-plan'] ? `<p class="small muted">${esc(tr('Chats with a ChatGPT model use your ChatGPT plan. You can manage usage in ChatGPT settings.'))} <button type="button" class="btn link sm" data-open="https://chatgpt.com/settings/usage">${esc(tr('Manage usage'))}</button></p>` : ''}
    ${speedPanel(s.speed, Object.fromEntries(providers.providers.map(p => [p.id, p.name])))}
    ${switchPanel(s.switches)}
    <div class="split">${breakdown('By key', s.byKey, u.keyNames)}${breakdown('By agent', s.byAgent, u.agentNames)}</div>
    <div class="panel"><h2 data-i18n="Response cache">Response cache</h2>
      <div class="formgrid">
        <div><label class="check" data-style="margin:0"><input type="checkbox" id="cacheOn" ${c.settings?.enabled ? 'checked' : ''}> <span data-i18n="Cache identical requests">Cache identical requests</span></label></div>
        <div><label for="cacheTtl" data-i18n="Keep for (seconds)">Keep for (seconds)</label><input type="number" id="cacheTtl" min="10" value="${esc(c.settings?.ttlSeconds || 3600)}"></div>
        <div><label for="cacheMax" data-i18n="Size limit (MB)">Size limit (MB)</label><input type="number" id="cacheMax" min="1" value="${esc(c.settings?.maxMb || 50)}"></div>
      </div>
      <p class="small muted">${locale === 'fr-CA' ? `Désactivé par défaut. Seules les réponses aux requêtes identiques d’un même agent, sans diffusion en continu, sont réutilisées. Les réponses en cache coûtent 0 $. Pour ignorer le cache, ajoutez <span class="mono">Cache-Control: no-store</span> ou <span class="mono">x-infinitykeys-cache: off</span>. État actuel : entrées : ${fmtInt(c.stats.entries)}, taille : ${(c.stats.bytes / 1048576).toLocaleString(locale,{maximumFractionDigits:1})} Mo, requêtes servies par le cache : ${fmtInt(c.stats.hits)}, autres : ${fmtInt(c.stats.misses)}.` : locale === 'es' ? `Desactivada por defecto. Solo se reutilizan solicitudes idénticas sin transmisión del mismo agente. Las respuestas en caché cuestan $0. Un cliente puede omitir la caché para una solicitud con <span class="mono">Cache-Control: no-store</span> o <span class="mono">x-infinitykeys-cache: off</span>. Ahora: ${fmtInt(c.stats.entries)} entradas, ${(c.stats.bytes / 1048576).toFixed(1)} MB, ${fmtInt(c.stats.hits)} aciertos / ${fmtInt(c.stats.misses)} fallos.` : `Off by default. Only identical, non-streaming requests from the same agent are reused, and cached answers cost $0. A client can skip the cache for one request with <span class="mono">Cache-Control: no-store</span> or <span class="mono">x-infinitykeys-cache: off</span>. Now: ${fmtInt(c.stats.entries)} entries, ${(c.stats.bytes / 1048576).toFixed(1)} MB, ${fmtInt(c.stats.hits)} hits / ${fmtInt(c.stats.misses)} misses.`}</p>
      <div class="row"><button class="btn primary" data-act="saveCache" data-i18n="Save cache settings">Save cache settings</button><button class="btn danger" data-act="clearCache" data-i18n="Clear cache">Clear cache</button></div>
    </div>
    <div class="panel"><h2 data-i18n="Price overrides">Price overrides</h2>
      <p class="small muted">${locale === 'fr-CA' ? `Les estimations utilisent les prix courants approximatifs en dollars américains par million de jetons. Pour remplacer un prix, indiquez le début du nom du modèle, au besoin sous la forme <span class="mono">provider/model</span>. Exemple : <span class="mono">{"gpt-5": {"in": 1.25, "out": 10}}</span>. Si votre forfait gratuit couvre tous les modèles d’un fournisseur, mettez-les tous à zéro : <span class="mono">{"groq/": {"in": 0, "out": 0}}</span>` : locale === 'es' ? `Las estimaciones se basan en precios de lista aproximados en USD por millón de tokens. Puedes fijar un precio por prefijo del nombre del modelo, opcionalmente con el formato <span class="mono">provider/model</span>. Ejemplo: <span class="mono">{"gpt-5": {"in": 1.25, "out": 10}}</span>. Si tu nivel gratuito cubre todos los modelos de un proveedor, ponlos a 0: <span class="mono">{"groq/": {"in": 0, "out": 0}}</span>` : `Estimates use approximate list prices in USD per 1M tokens. Override any model by name prefix, optionally as <span class="mono">provider/model</span>. Example: <span class="mono">{"gpt-5": {"in": 1.25, "out": 10}}</span>. If your free tier covers every model of a provider, set them all to 0: <span class="mono">{"groq/": {"in": 0, "out": 0}}</span>`}</p>
      <textarea id="priceOverrides" aria-label="${esc(tr('Price overrides'))}" rows="4" class="mono small">${esc(JSON.stringify(state.settings.pricingOverrides || {}, null, 2))}</textarea>
      <div class="row" data-style="margin-top:8px"><button class="btn" data-act="savePrices" data-i18n="Save prices">Save prices</button></div>
    </div>`;
}

const TIER_LABELS = { free: 'Free', cheap: 'Cheap', paid: 'Paid' };
const tierBadge = tier => (TIER_LABELS[tier] ? ` <span class="badge tier-badge">${esc(tr(TIER_LABELS[tier]))}</span>` : '');

async function loadScoped() {
  const list = await call('scoped:list');
  const el = $('#scopedList'); if (!el || !['agentkeys', 'universal'].includes(view)) return;
  el.innerHTML = accessInventory(list, false);
}

function accessInventory(list, member) {
  const title = tr(member ? 'Members' : 'Unique keys');
  const empty = member ? 'No members yet. Create a member key below and send it (with the base URL) to one person over a channel you trust — it is shown only once.' : 'No unique keys yet. Create one below and give it to a single agent.';
  return `<h2>${esc(title)} <span class="small muted">${list.length}</span></h2>${list.length ? `<div class="tablewrap"><table class="mini access-table"><thead><tr><th>${esc(tr(member ? 'Member' : 'Label'))}</th><th data-i18n="Allowed">Allowed</th><th data-i18n="Est. budget">Est. budget</th><th data-i18n="Expires">Expires</th><th data-i18n="Status">Status</th><th></th></tr></thead><tbody>
    ${list.map(k => `<tr><td><b>${esc(k.label)}</b>${tierBadge(k.tier)}<div class="small muted mono">${esc(k.hint)}</div></td>
      <td class="small">${k.providers.length ? k.providers.map(p => `<span class="tag">${esc(p)}</span>`).join(' ') : '<span data-i18n="all providers">all providers</span>'}${k.models.length ? `<div>${k.models.map(m => `<span class="tag mono">${esc(m)}</span>`).join(' ')}</div>` : ''}</td>
      <td class="small">${k.budgetUsd ? `${money(k.spentUsd)} / ${money(k.budgetUsd)} ${esc(tr(k.budgetPeriod))}<div class="meter ${k.spentUsd >= k.budgetUsd ? 'over' : ''}"><span data-style="width:${Math.min(100, (k.spentUsd / k.budgetUsd) * 100).toFixed(1)}%"></span></div>` : `${money(k.spentUsd)} · <span data-i18n="no budget">no budget</span>`}</td>
      <td class="small">${esc(dateOnly(k.expiresAt))}<div class="small muted"><span data-i18n="Last used">Last used</span> · ${esc(ago(k.lastUsedAt))}</div>${k.month?.requests ? `<div class="small muted">${esc(tr('{n} requests this month').replace('{n}', k.month.requests))}${k.speed ? ` · ${esc(durationText(k.speed.totalMs.p50))} ${esc(tr('typical'))}` : ''}</div>` : ''}</td>
      <td>${k.state === 'active' ? '<span class="badge s-valid" data-i18n="active">active</span>' : k.state === 'expired' ? '<span class="badge s-rate_limited" data-i18n="expired">expired</span>' : '<span class="badge s-invalid" data-i18n="revoked">revoked</span>'}</td>
      <td>${k.state === 'revoked' ? '' : `${member ? `<button class="btn sm" data-act="memberLimits" data-id="${esc(k.id)}" aria-label="${esc(`${tr('Edit limits')}${tr(': ')}${k.label}`)}">${esc(tr('Edit limits'))}</button> ` : ''}<button class="btn sm danger" data-act="${member ? 'revokeMember' : 'revokeScoped'}" data-id="${esc(k.id)}" data-i18n="Revoke">Revoke</button>`}</td></tr>`).join('')}
  </tbody></table></div>` : `<div class="empty">${esc(tr(empty))}</div>`}`;
}

async function loadHoney() {
  const list = await call('honey:list').catch(() => []);
  const el = $('#honeyList'); if (!el || view !== 'leaks') return;
  el.innerHTML = list.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th data-i18n="Label">Label</th><th data-i18n="Token">Token</th><th data-i18n="Note">Note</th><th data-i18n="Created">Created</th><th data-i18n="Triggered">Triggered</th><th data-i18n="Last source">Last source</th><th></th></tr></thead><tbody>
    ${list.map(h => `<tr><td><b>${esc(h.label)}</b></td><td class="mono">${esc(h.hint)}</td><td class="small muted">${esc(h.note || '—')}</td>
      <td class="small">${esc(dateOnly(h.createdAt))}</td>
      <td>${h.triggeredAt ? `<span class="badge s-invalid">${esc(tr("used"))} ×${h.triggerCount}</span><div class="small muted">${esc(ago(h.triggeredAt))}</div>` : '<span class="badge s-valid" data-i18n="untouched">untouched</span>'}</td>
      <td class="small mono">${esc(h.lastSource || '—')}</td>
      <td><button class="btn sm danger" data-act="honeyRemove" data-id="${esc(h.id)}" data-i18n="Remove">Remove</button></td></tr>`).join('')}
  </tbody></table></div>` : '<p class="small muted" data-i18n="No honey tokens yet. Create one above and paste it into a decoy file, an old config, or any note a leaker would find.">No honey tokens yet. Create one above and paste it into a decoy file, an old config, or any note a leaker would find.</p>';
}

let memberData = null;   // the last members:list answer, for the limits dialog
async function loadTeam(focus = '') {
  const epoch = sessionEpoch, [list, r] = await Promise.all([call('team:list'), call('members:list')]);
  const el = $('#teamList'); if (!el || view !== 'team' || !sessionActive(epoch)) return;
  memberData = r;
  const extra = new Map(r.people.map(p => [p.keyId, p]));
  el.innerHTML = accessInventory(list.map(k => ({ ...k, ...(extra.has(k.id) ? { month: extra.get(k.id).month, speed: extra.get(k.id).speed } : {}) })), true);
  const open = new Set([...document.querySelectorAll('#memberAgents details[open]')].map(d => d.dataset.tool));
  const card = m => { const setup = r.connections.find(c => c.id === m.connectionId) || null;
    return memberCard(m, { tr, esc, when, money, dateOnly, mark: m.tool ? clientMark(m.tool) : initialOf(m.name), said: workflowSays[m.connectionId || m.keyId], setup, open: open.has(m.connectionId) }); };
  // The form is drawn once, so reloading the list never clears what is being typed.
  const form = $('#memberConnectForm');
  if (!form.querySelector('#mbTool')) {
    const groups = [['framework', 'Agent frameworks'], ['workflow', 'Workflow tools'], ['coding', 'Coding agents']];
    form.className = '';
    form.innerHTML = `<div class="formgrid"><div><label for="mbTool">${esc(tr('Agent or tool'))}</label><select id="mbTool">${groups.map(([k, l]) => `<optgroup label="${esc(tr(l))}">${r.tools.filter(t => t.kind === k).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select></div>
        <div><label for="mbName">${esc(tr('Name (optional)'))}</label><input type="text" id="mbName" maxlength="60" placeholder="${esc(tr('e.g. Research crew'))}"></div></div>
      <p class="small" id="mbNeeds"></p>
      <details class="inline-details" id="mbLimits"><summary>${esc(tr('Limits (optional)'))}</summary>${limitFields('mb', {}, { tr, esc, providers: [...new Set(state.keys.map(k => k.provider))] })}</details>
      <div class="row form-actions"><button type="button" class="btn primary" data-act="memberConnect">${esc(tr('Create key and connect'))}</button><span class="small muted">${esc(tr('Makes a key for this tool only, then checks it here. No prompt is sent to a provider.'))}</span></div>`;
    showNeeds();
  }
  form.querySelector('[data-act="memberConnect"]').disabled = !r.running;
  $('#memberAgents').innerHTML = `<h2 id="memberAgentsTitle">${esc(tr('Connected agents'))} <span class="small muted">${r.agents.length}</span></h2>
    ${r.running ? '' : `<p class="small warnline">${esc(tr('Start the gateway first.'))}</p>`}
    ${r.agents.length ? `<div class="wf-grid">${r.agents.map(card).join('')}</div>` : `<div class="empty">${esc(tr('Nothing is connected yet. Choose a tool above to give it its own key.'))}</div>`}`;
  const gone = $('#memberRevoked'), revoked = r.revoked.filter(m => m.kind !== 'person'); gone.hidden = !revoked.length;   // revoked people stay in their own table
  gone.querySelector('summary').textContent = `${tr('Revoked keys')} (${revoked.length})`; gone.querySelector('.wf-grid').innerHTML = revoked.map(card).join('');
  $('#memberPlatforms > div').innerHTML = platformList(r.platforms, { tr, esc });
  if (focus) document.querySelector(focus)?.focus({ preventScroll: true });
}
function showNeeds() {
  const t = memberData?.tools.find(x => x.id === $('#mbTool')?.value); if (!t) return;
  $('#mbNeeds').innerHTML = `${esc(tr(t.needs))} <a href="#" class="keylink" data-open="${esc(t.docs)}">${esc(tr('Official setup guide'))} ↗</a>`;
}
function limitsDialog(m) {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'pass-dialog limits-dialog'; d.setAttribute('aria-labelledby', 'limitsTitle');
    d.innerHTML = `<form method="dialog"><h2 id="limitsTitle">${esc(tr('Limits'))}${tr(': ')}${esc(m.name)}</h2><p class="small muted">${esc(tr('The key stays the same. The next request follows the new limits.'))}</p>
      ${limitFields('ml', m.limits, { tr, esc, providers: [...new Set(state.keys.map(k => k.provider))] })}
      <div class="row" data-style="margin-top:14px;justify-content:flex-end"><button class="btn" value="cancel" formnovalidate>${esc(tr('Cancel'))}</button><button class="btn primary" value="ok">${esc(tr('Save limits'))}</button></div></form>`;
    applyDataStyles(d); document.body.appendChild(d);
    d.addEventListener('close', () => { const v = d.returnValue === 'ok' ? readLimits(d, 'ml', m.limits) : null; d.remove(); resolve(v); });
    d.showModal(); d.querySelector('input').focus();
  });
}
/** Reload whichever page shows the connections. */
const reloadConnections = focus => (view === 'team' ? loadTeam(focus) : loadWorkflows(focus));

let routeCache = [];
async function loadRoutes() {
  const [routes, groups] = await Promise.all([call('routes:get'), call('chain:options').catch(() => [])]);
  routeCache = routes;
  const el = $('#routesPanel'); if (!el || view !== 'universal') return;
  const provOpts = groups.map(g => {
    // Discover with one saved key for this provider, preferring a healthy key already in the chain.
    const key = [...g.keys].sort((a, b) => Number(b.state === 'valid') - Number(a.state === 'valid')
      || (a.chainPosition ?? Infinity) - (b.chainPosition ?? Infinity))[0];
    return `<option value="${esc(g.provider)}" data-catalog-key="${esc(key?.id || '')}">${esc(g.providerName)} (${esc(tr(g.keys.length === 1 ? '1 key' : '{n} keys').replace('{n}', g.keys.length))})</option>`;
  }).join('');
  const explicitAlias = 'ik:uncensored';
  const exactKeys = groups.flatMap(g => g.keys.map(key =>
    `<option value="${esc(key.id)}" data-provider="${esc(g.provider)}" data-catalog-key="${esc(key.id)}">${esc(g.providerName)} · ${esc(key.name)}</option>`)).join('');
  const desc = { [explicitAlias]: 'Opt-in only. Choose a saved endpoint and the exact model it serves. This alias does not change guardrails or use the ordinary fallback chain.', 'ik:free': 'Only models known to be free. If your free tier covers another model, set its price to 0 under Usage.', 'ik:cheap': 'Lowest estimated price first', 'ik:fast': 'Free models first, then the fastest providers', 'ik:best': 'Most capable models first, free models win ties' };
  el.innerHTML = `<h2 data-i18n="Smart routing">Smart routing</h2>
    <p class="small muted" data-i18n="Moderation labels describe catalog metadata, not model behavior or InfinityKeys guardrails.">Moderation labels describe catalog metadata, not model behavior or InfinityKeys guardrails.</p>
    <p class="small muted" data-i18n="Choose a provider, click Choose model, then select a model and click Add to save it to that route.">Choose a provider, click Choose model, then select a model and click Add to save it to that route.</p>
    <p class="small muted">${esc(tr("Send one of these as the model and the gateway picks a healthy key and model for you, then falls back down the list like the chain does. Leave an alias on automatic, or pick providers you have saved keys for, in the order you want."))}</p>
    ${routes.map(r => `<div class="route-row"><div><span class="pill mono">${esc(r.alias)}</span></div><div>
      <div class="small muted">${esc(tr(desc[r.alias] || ''))}</div>
      <div class="row" data-style="margin-top:6px">${r.entries.length ? r.entries.map((e, i) => `<span class="tag">${i + 1}. ${esc(e.keyName || provName(e.provider))}${e.model ? ` · <span class="mono">${esc(e.model)}</span>` : ''}
          ${i ? `<button class="btn sm" data-act="routeUp" data-alias="${esc(r.alias)}" data-i="${i}" aria-label="${esc(tr("Move up"))}">↑</button>` : ''}<button class="btn sm" data-act="routeDel" data-alias="${esc(r.alias)}" data-i="${i}" aria-label="${esc(tr("Remove"))}">✕</button></span>`).join('')
          + ` <button class="btn sm" data-act="routeAuto" data-alias="${esc(r.alias)}">${esc(tr(r.alias === explicitAlias ? 'Disable route' : 'Back to automatic'))}</button>` : `<span class="small muted">${esc(tr(r.alias === explicitAlias ? 'Off until configured' : 'Automatic'))}</span>`}</div>
      ${groups.length ? `<div class="route-editor">
        <div class="row">
          <select data-route-prov="${esc(r.alias)}" aria-label="${esc(tr(r.alias === explicitAlias ? 'Saved key' : 'Provider'))}">${r.alias === explicitAlias ? exactKeys : provOpts}</select>
          <button type="button" class="btn sm primary" data-act="routeChooseModel">${esc(tr('Choose model'))}</button>
          <button type="button" class="btn sm" data-act="routeRefreshModels">${esc(tr('Refresh models'))}</button>
          <label class="check small route-free-filter"><input type="checkbox" data-route-free disabled ${r.alias === 'ik:free' ? 'checked' : ''}> ${esc(tr('Free only'))}</label>
          <select data-route-picker aria-label="${esc(tr('Available models'))}" disabled>
            <option value="">${esc(tr('Catalog not loaded'))}</option>
          </select>
        </div>
        <div data-route-status class="small muted" role="status"></div>
        <div class="row">
          <input type="text" data-route-model="${esc(r.alias)}" aria-label="${esc(tr('Model'))}"
            placeholder="${esc(tr(r.alias === explicitAlias ? 'Exact model ID (required)' : 'model (blank = chain/provider default)'))}" class="mono small grow" autocomplete="off" spellcheck="false">
          <button type="button" class="btn sm" data-act="routeAdd" data-alias="${esc(r.alias)}">${esc(tr('Add'))}</button>
        </div>
      </div>` : '<div class="small muted" data-i18n="Save a key first to pick providers here.">Save a key first to pick providers here.</div>'}
      <div class="route-targets">${r.targets.length ? r.targets.slice(0, 8).map((t, i) => `<span class="tag">${i + 1}. ${esc(t.keyName)} · <span class="mono">${esc(t.model)}</span></span>`).join('') : '<span class="small muted" data-i18n="No matching keys yet.">No matching keys yet.</span>'}</div>
    </div></div>`).join('')}`;
}

// Ignore results from an old provider selection, even if the user switches away and back.
const routeModelLoads = new WeakMap();
const routeModelLists = new WeakMap();
function showRouteModels(editor) {
  const models = routeModelLists.get(editor) || [];
  const filter = editor.querySelector('[data-route-free]');
  const picker = editor.querySelector('[data-route-picker]');
  const selected = editor.querySelector('[data-route-model]').value;
  const shown = filter.checked ? models.filter(model => model.priceClass === 'free') : models;
  const hint = shown.length ? 'Choose a model…' : !routeModelLists.has(editor)
    ? 'Catalog not loaded' : !models.length ? 'No models reported' : 'No free models reported';
  const dollars = new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 6
  });
  const format = n => n > 0 && n < 0.000001 ? `<${dollars.format(0.000001)}` : dollars.format(n);
  // Grouped by price label (Free, Cheap, Discounted, Full price, Price unknown), newest first within each group.
  picker.replaceChildren(new Option(tr(hint), ''), ...groupModels(shown).map(group => {
    const og = document.createElement('optgroup');
    og.label = tr(group.label);
    og.append(...group.models.map(model => {
      const { id, price, priceClass } = model;
      const rates = price && priceClass !== 'free' ? ` · ${format(price.input)} / ${format(price.output)}` : '';
      return new Option(`${id}${rates} · ${tr(moderationLabel(model))}`, id);
    }));
    return og;
  }));
  picker.value = shown.some(model => model.id === selected) ? selected : '';
  picker.disabled = !shown.length;
  filter.disabled = !models.length;
}
async function chooseRouteModel(btn) {
  const editor = btn.closest('.route-editor');
  const picker = editor.querySelector('[data-route-picker]');
  if (!routeModelLists.has(editor) && !await refreshRouteModels(editor)) return;
  if (!picker.disabled) {
    picker.focus();
    try { picker.showPicker?.(); } catch {} // Async catalog loads may end the click's user activation.
  }
}
async function refreshRouteModels(editor) {
  const provider = editor.querySelector('[data-route-prov]');
  const keyId = provider.selectedOptions[0]?.dataset.catalogKey;
  if (!keyId) return false;
  const controls = editor.querySelectorAll('[data-act="routeChooseModel"], [data-act="routeRefreshModels"]');
  const status = editor.querySelector('[data-route-status]');
  const request = {};
  routeModelLoads.set(editor, request);
  const current = () => editor.isConnected && !state?.locked && routeModelLoads.get(editor) === request;
  controls.forEach(button => { button.disabled = true; });
  status.textContent = tr('Loading models…');
  try {
    const models = await call('models:list', keyId, true);
    if (!current()) return false;
    routeModelLists.set(editor, models);
    showRouteModels(editor);
    status.textContent = models.length
      ? models.some(model => model.price)
        ? tr("Provider rates: input / output per 1M tokens. Labels do not enforce a spending limit; tier keys use InfinityKeys' own price list.")
        : tr('Newest first. Without provider rates, labels use approximate list prices and do not enforce a spending limit.')
      : tr('No models reported. You can still enter a model ID.');
    return true;
  } catch {
    if (current()) status.textContent = !routeModelLists.get(editor)?.length
      ? tr('Could not load models. Retry or enter a model ID.')
      : tr('Could not refresh models. Showing the previous list.');
    return false;
  } finally {
    if (current()) controls.forEach(button => { button.disabled = false; });
  }
}

// ---- Provider health: circuit breaker and per-model lockout (src/core/breaker.js)
const secs = (n) => (n >= 90 ? `${Math.ceil(n / 60)} min` : `${n} s`);
async function loadResilience() {
  const r = await call('gateway:resilience').catch(() => null); if (!r) return;
  const el = $('#resiliencePanel'); if (!el || view !== 'universal') return;
  const any = r.circuits.length || r.lockouts.length;
  el.innerHTML = `<div class="row" data-style="margin-bottom:6px"><h2 class="grow" data-style="margin:0" data-i18n="Provider health">Provider health</h2>
      ${any ? '<button class="btn sm" data-act="resReset" data-i18n="Reset all">Reset all</button>' : ''}</div>
    <p class="small muted" data-style="margin:0 0 10px">${esc(tr("When a provider fails 3 times in a row (server errors, timeouts, dropped connections), all its keys step back for 30 s, doubling up to 5 min while it keeps failing; then one request is let through to test it. When a provider says a model doesn't exist or your key can't use it, only that key and model step back, for 15 min. Keys that stepped back are still tried last if nothing else answers."))}</p>
    ${any ? '' : '<div class="small s-valid" data-i18n="Every provider is answering normally.">Every provider is answering normally.</div>'}
    ${r.circuits.map(c => `<div class="row small res-row"><b>${esc(c.providerName)}</b>
      <span class="grow">${c.state === 'open' ? `<span class="s-rate_limited">${esc(tr("paused"))}</span>, ${esc(tr('{time} left').replace('{time}', secs(c.secondsLeft)))}` : c.state === 'half' ? esc(tr('on trial: the next request decides')) : `${esc(tr(c.recentFailures === 1 ? '1 failure in a row' : '{n} failures in a row').replace('{n}', c.recentFailures))}`}${c.opens > 1 ? ` <span class="muted">(${esc(tr('paused {n} times').replace('{n}', c.opens))})</span>` : ''}</span>
      <button class="btn sm" data-act="resResetCircuit" data-id="${esc(c.id)}" data-i18n="Reset">Reset</button></div>`).join('')}
    ${r.lockouts.map(l => `<div class="row small res-row"><b>${esc(l.keyName)}</b> <span class="mono">${esc(l.model)}</span>
      <span class="grow"><span class="s-invalid">${esc(tr("model locked out"))}</span>, ${esc(tr('{time} left').replace('{time}', secs(l.secondsLeft)))} <span class="muted">(${esc(l.providerName)} · ${esc(l.status)})</span></span>
      <button class="btn sm" data-act="resResetLock" data-id="${esc(l.keyId)}" data-model="${esc(l.model)}" data-i18n="Reset">Reset</button></div>`).join('')}`;
}

// ---- Combos: named model lists sent as the "model", each with a routing strategy
let comboCache = { combos: [], strategies: {} };
async function loadCombos() {
  const r = await call('combos:get').catch(() => null); if (!r) return;
  comboCache = r;
  const el = $('#combosPanel'); if (!el || view !== 'universal') return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:6px"><h2 class="grow" data-style="margin:0" data-i18n="Combos">Combos</h2>
      <button class="btn sm primary" data-act="comboNew" data-i18n="New combo">New combo</button></div>
    <p class="small muted" data-style="margin:0 0 12px">${locale === 'fr-CA' ? `Une combinaison est une liste de clés et de modèles que vous nommez. Envoyez son nom comme valeur de <span class="mono">model</span> sur <span class="mono">/v1</span> ou <span class="mono">/anthropic</span>. La stratégie détermine le premier choix. En cas d’échec, les autres prennent le relais pour la même requête.` : locale === 'es' ? 'Una combinación es una lista de claves y modelos que tú nombras. Envía el nombre como <span class="mono">model</span> (en <span class="mono">/v1</span> o <span class="mono">/anthropic</span>). La estrategia elige la primera opción; si falla, las demás se prueban en la misma solicitud.' : 'A combo is your own list of keys and models with a name. Send the name as the <span class="mono">model</span> (on <span class="mono">/v1</span> or <span class="mono">/anthropic</span>) and its strategy picks which one goes first; the others take over in the same request if it fails.'}</p>
    ${r.combos.length ? r.combos.map((c, ci) => `<div class="route-row combo-row"><div><span class="pill mono">${esc(c.name)}</span></div><div>
      <div class="row small"><b>${esc(tr(c.strategyLabel))}</b><span class="muted grow">${esc(tr(r.strategies[c.strategy]?.about || ''))}</span>
        <button class="btn sm" data-copy="${esc(c.name)}" data-i18n="Copy name">Copy name</button>
        <button class="btn sm" data-act="comboEdit" data-i="${ci}" data-i18n="Edit">Edit</button>
        <button class="btn sm danger" data-act="comboDelete" data-i="${ci}" data-i18n="Delete">Delete</button></div>
      <div class="route-targets">${c.targets.map((t, i) => `<span class="tag${t.missing || t.usable === false ? ' off' : ''}">${i + 1}. ${esc(t.keyName)}${t.shownModel || t.model ? ` · <span class="mono">${esc(t.model || t.shownModel)}</span>` : ''}${c.strategy === 'weighted' ? ` · ×${esc(t.weight)}` : ''}${c.strategy === 'context-fit' && t.contextTokens ? ` · ${esc(trf('{n} tokens', { n: fmtInt(t.contextTokens) }))}` : ''}${t.missing ? ` (${tr('deleted')})` : t.usable === false ? ` (${tr('retired')})` : ''}</span>`).join('')}</div>
    </div></div>`).join('')
    : `<div class="empty"><span data-i18n="No combos yet.">No combos yet.</span> <button class="btn sm primary" data-act="comboNew" data-i18n="New combo">New combo</button></div>`}`;
}

let comboDraft = null;
function comboSync() {
  if (!comboDraft || !modal.open) return;
  comboDraft.name = $('#cmbName')?.value ?? comboDraft.name;
  comboDraft.strategy = $('#cmbStrategy')?.value ?? comboDraft.strategy;
  comboDraft.targets = [...modalForm.querySelectorAll('.combo-target')].map(row => ({
    keyId: row.querySelector('[data-cmb-key]').value, model: row.querySelector('[data-cmb-model]').value.trim(),
    weight: Number(row.querySelector('[data-cmb-weight]').value) || 1,
    contextTokens: row.querySelector('[data-cmb-context]')?.value || undefined }));
}
async function comboModal(existing = null) {
  const groups = await safely(() => call('chain:options')); if (!groups) return;
  comboDraft = existing
    ? { previousName: existing.name, name: existing.name, strategy: existing.strategy, targets: existing.targets.filter(t => !t.missing).map(t => ({ keyId: t.keyId, model: t.model, weight: t.weight, contextTokens: t.contextTokens })), groups }
    : { previousName: '', name: '', strategy: 'priority', targets: [], groups };
  if (modal.open) modal.close('cancel');
  modal.classList.add('wide');
  renderComboModal();
  modal.showModal();
  modal.onclose = () => { modal.onclose = null; comboDraft = null; };
}
function renderComboModal() {
  const d = comboDraft; const st = comboCache.strategies || {};
  const keyOpts = (sel) => [...d.groups].sort((x, y) => x.providerName.localeCompare(y.providerName, undefined, { sensitivity: 'base', numeric: true })).map(g => `<optgroup label="${esc(g.providerName)}">${[...g.keys].sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true })).map(k => `<option value="${esc(k.id)}" ${k.id === sel ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</optgroup>`).join('');
  const weighted = d.strategy === 'weighted';
  const contextFit = d.strategy === 'context-fit';
  modalForm.innerHTML = `<h2>${esc(tr(d.previousName ? 'Edit combo' : 'New combo'))}</h2>
    <label for="cmbName" data-i18n="Name (send this as the model)">Name (send this as the model)</label>
    <input type="text" id="cmbName" class="mono" maxlength="64" placeholder="my-coding-combo" value="${esc(d.name)}" autocomplete="off" spellcheck="false">
    <label for="cmbStrategy" data-i18n="Strategy">Strategy</label>
    <select id="cmbStrategy">${Object.entries(st).map(([id, s]) => `<option value="${esc(id)}" ${id === d.strategy ? 'selected' : ''}>${esc(tr(s.label))}</option>`).join('')}</select>
    <p class="small muted" id="cmbAbout">${esc(tr(st[d.strategy]?.about || ''))}</p>
    <label data-i18n="Keys and models">Keys and models</label>
    ${d.groups.length ? '' : '<div class="empty" data-i18n="No saved keys can be used yet. Add a key first.">No saved keys can be used yet. Add a key first.</div>'}
    <div class="combo-targets">${d.targets.map((t, i) => `<div class="row combo-target">
      <span class="chain-pos">${i + 1}</span>
      <select data-cmb-key aria-label="${esc(tr('Key'))} ${i + 1}">${keyOpts(t.keyId)}</select>
      <input type="text" data-cmb-model class="mono small grow" placeholder="model (blank = chain/provider default)" data-i18n-placeholder="model (blank = chain/provider default)" value="${esc(t.model)}" aria-label="${esc(tr('Model'))} ${i + 1}">
      ${weighted ? `<label class="small combo-weight" title="Share of first picks (1–100)" data-i18n-title="Share of first picks (1–100)"><span data-i18n="Weight">Weight</span> <input type="number" data-cmb-weight min="1" max="100" class="fbwait" value="${esc(t.weight || 1)}" aria-label="${esc(tr('Weight'))} ${i + 1}"></label>` : `<input type="hidden" data-cmb-weight value="${esc(t.weight || 1)}">`}
      ${contextFit ? `<label class="small combo-weight" title="Use the model's context window from its provider documentation" data-i18n-title="Use the model's context window from its provider documentation"><span data-i18n="Context tokens">Context tokens</span> <input type="number" min="1" max="10000000" step="1" data-cmb-context value="${esc(t.contextTokens || '')}" placeholder="e.g. 32768" data-i18n-placeholder="e.g. 32768" aria-label="${esc(tr('Context tokens'))} ${i + 1}"></label>` : `<input type="hidden" data-cmb-context value="${esc(t.contextTokens || '')}">`}
      <button type="button" class="btn sm" data-act="comboUp" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(tr("Move up"))}" data-i18n-label="Move up">↑</button>
      <button type="button" class="btn sm" data-act="comboDown" data-i="${i}" ${i === d.targets.length - 1 ? 'disabled' : ''} aria-label="Move down" data-i18n-label="Move down">↓</button>
      <button type="button" class="btn sm danger" data-act="comboDel" data-i="${i}" aria-label="${esc(tr("Remove"))}" data-i18n-label="Remove">✕</button></div>`).join('')}</div>
    ${d.groups.length ? '<button type="button" class="btn sm" data-act="comboAddTarget" data-i18n="Add a key">Add a key</button>' : ''}
    <p class="small muted" data-i18n="The same key can appear more than once with different models. Keys that are cooling down or marked invalid are still tried, but last.">The same key can appear more than once with different models. Keys that are cooling down or marked invalid are still tried, but last.</p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button type="button" class="btn primary" data-act="comboSave" data-i18n="Save combo">Save combo</button></div>`;
  $('#cmbStrategy').addEventListener('change', () => { comboSync(); renderComboModal(); });
}

/** Marks an answer that came from another key or model than the turn before. The amount is left out when it isn't known. */
const switchTag = (e) => (e.switched ? ` <span class="tag" data-switched title="${esc([e.switchFrom?.provider, e.switchFrom?.key, e.switchFrom?.model].filter(Boolean).join(' · '))}">${esc(tr('switched'))}${e.rebuildCost == null ? '' : ` +${money(e.rebuildCost)}`}</span>` : '');

async function loadAudit() {
  const el = $('#auditList'); if (!el || view !== 'audit') return;
  const query = { ...auditFilter };
  const list = await call('audit:search', { ...query, limit: 300 });
  if (!el.isConnected || Object.keys(query).some(k => query[k] !== auditFilter[k])) return;
  el.innerHTML = list.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th data-i18n="When">When</th><th data-i18n="Event">Event</th><th data-i18n="Agent">Agent</th><th data-i18n="Provider · key">Provider · key</th><th data-i18n="Model">Model</th><th class="num" data-i18n="Tokens">Tokens</th><th class="num" data-i18n="Cost">Cost</th><th data-i18n="Status">Status</th></tr></thead><tbody>
    ${list.map(e => `<tr class="audit-row ${e.ok ? '' : 'err'}"><td class="small" data-style="white-space:nowrap">${esc(new Date(e.at).toLocaleString(locale))}</td>
      <td class="small">${esc(e.event)}${e.cached ? ' <span class="tag" data-i18n="cached">cached</span>' : ''}${e.estimated ? ' <span class="tag" data-i18n-title="Tokens estimated from text length" title="Tokens estimated from text length" data-i18n="est.">est.</span>' : ''}${switchTag(e)}</td>
      <td class="small">${esc(e.agentLabel || e.agent || '')}</td><td class="small">${esc([e.provider, e.keyName || e.label].filter(Boolean).join(' · '))}</td>
      <td class="small mono">${esc(e.model || '')}</td><td class="num">${e.tokensIn != null ? `${fmtInt(e.tokensIn)} / ${fmtInt(e.tokensOut)}` : ''}</td>
      <td class="num">${e.event === 'request' ? (onChatgptPlan(e.provider) ? '—' : e.priced === false && e.ok && !e.cached ? '<span class="muted" data-i18n="unpriced">unpriced</span>' : money(e.cost)) : ''}</td>
      <td class="small">${e.ok ? `<span class="s-valid">${esc(tr('ok'))}</span>` : `<span class="s-invalid">${esc(tr(String(e.reason || e.status || 'error')))}</span>`}${e.status && e.event === 'request' && (e.ok || e.reason) ? ` <span class="muted">${esc(e.status)}</span>` : ''}</td></tr>`).join('')}
  </tbody></table></div>` : `<div class="empty" role="status">${esc(tr(Object.values(query).some(Boolean) ? 'No entries match these filters.' : 'No audit entries yet.'))}</div>`;
}

// Home reads the same gateway log and usage summary as Universal Key and Activity. Nothing is sent to a provider.
async function loadHome() {
  const profile = state?.profile?.id;
  const [log, usage] = await Promise.all([call('gateway:log', 200), call('usage:summary', 'today')]);
  // The profile may have been switched or locked while this was loading; its numbers belong to that profile only.
  if (view !== 'home' || state?.locked || state?.sealed || state?.profile?.id !== profile) return;
  // Today's entries need only the time; older ones say which day.
  const time = (e) => { const d = new Date(e.at); return esc(d.toLocaleString(locale, { ...(d.toDateString() === new Date().toDateString() ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' })); };
  const answer = $('#homeAnswer');
  const last = log.find(e => e.type === 'served' || e.type === 'failover_served');
  if (answer) {
    const where = last?.provider && providerBit(last.key, provName(last.provider)) ? ` (${esc(provName(last.provider))})` : '';
    answer.hidden = !last;
    answer.innerHTML = last
      ? `<p class="home-title">${esc(tr('Last answered by'))} <b>${esc(last.key)}</b>${where}</p><p class="small muted home-when">${time(last)}${last.type === 'failover_served' ? `, ${esc(tr('after a failover'))}` : ''}</p>`
      : `<p class="small muted home-when">${esc(tr('No request has been answered yet in this log.'))}</p>`;
    document.querySelectorAll('.route-stop').forEach(x => x.classList.toggle('is-last', x.dataset.routeKey === last?.key));
  }
  const spend = $('#homeSpendBody');
  if (spend) {
    const t = usage.summary.total;
    const fig = (n, label, cls = '') => `<div class="home-fig"><div class="n ${cls}">${n}</div><div class="l">${esc(tr(label))}</div></div>`;
    spend.innerHTML = fig(money(t.cost), 'Est. cost today', 'home-lead') + fig(fmtInt(t.requests), 'Requests today') + fig(fmtInt(t.errors), 'Failed today', t.errors ? 's-invalid' : '');
  }
  const summary = $('#homeProviders');
  if (summary) {
    const top = Object.entries(usage.summary.byProvider || {}).sort((a,b) => b[1].requests - a[1].requests).slice(0,3);
    summary.hidden = !top.length;
    summary.innerHTML = top.length ? `<b>${esc(tr('Requests today'))}</b> ${top.map(([id, bucket]) => `<span>${esc(provName(id))} <b>${fmtInt(bucket.requests)}</b></span>`).join('')}` : esc(tr('Connect an agent to use your gateway.'));
  }
  const fail = $('#homeFailovers');
  if (fail) {
    const tried = (e) => (e.attempts || []).map(a => `${esc(a.key)} (${esc(tr(String(a.status ?? a.error)))})`).join(', ');
    const rows = log.filter(e => e.type === 'served' || e.type === 'failover_served' || e.type === 'circuit_open' || (e.type === 'all_failed' && !e.probe)).slice(0, 6);
    fail.innerHTML = rows.length ? `<ul class="home-events">${rows.map(e => `<li class="${e.type === 'all_failed' ? 'ev-bad' : e.type === 'served' ? 'ev-ok' : 'ev-warn'}"><time class="small muted" datetime="${esc(e.at)}">${time(e)}</time><span>${
      e.type === 'served' ? `${esc(tr('Served by'))} <b>${esc(e.key)}</b>`
      : e.type === 'failover_served' ? `<b>${esc(e.key)}</b> ${esc(tr('answered after'))} ${tried(e)}`
      : e.type === 'circuit_open' ? `<b>${esc(provName(e.provider))}</b> ${esc(tr('paused for'))} ${esc(secs(e.seconds))}`
      : `<b>${esc(tr('Every key failed'))}</b>${tr(': ')}${tried(e)}`}</span></li>`).join('')}</ul>`
      : `<p class="small muted">${esc(tr('No requests in the recent log.'))}</p>`;
  }
}

async function loadLog() {
  const log = await call('gateway:log', 60);
  const el = $('#gwLog'); if (!el) return;
  el.innerHTML = log.length ? log.map(e => `<div><span class="muted">${esc(new Date(e.at).toLocaleTimeString(locale))}</span> ${
    e.type === 'test_prompt' ? `<span class="s-valid">${esc(tr("test prompt"))}</span> ${esc(tr("by"))} <b>${esc(e.key)}</b>`
    : e.type === 'test_prompt_failed' ? `<span class="s-invalid">${esc(tr("test prompt failed"))}</span>`
    : e.type === 'served' ? `<span class="s-valid">${esc(tr("served"))}</span> ${esc(tr("by"))} <b>${esc(e.key)}</b>`
    : e.type === 'failover_served' ? `<span class="s-rate_limited">${esc(tr("failover"))}</span> → <b>${esc(e.key)}</b> ${esc(tr("after"))} ${e.attempts.map(a => `${esc(a.key)} (${esc(tr(String(a.status ?? a.error)))})`).join(', ')}`
    : e.type === 'all_failed' && e.probe ? `<span class="muted">${esc(tr("not served"))}</span> (${esc(tr("not a model request, no alert"))}): ${(e.attempts || []).map(a => `${esc(a.key)} (${esc(tr(String(a.status ?? a.error)))})`).join(', ')}`
    : ['guardrail', 'infinitykeys_guardrail'].includes(e.type) ? `<span class="${e.type === 'infinitykeys_guardrail' ? 's-invalid' : 'muted'}">${esc(tr("guardrails"))}${tr(': ')}${e.type === 'infinitykeys_guardrail' ? esc(tr('blocked')) : esc(tr(e.action))}</span> · ${Number(e.secrets) || 0} ${esc(tr("secrets"))}, ${Number(e.pii) || 0} ${esc(tr("personal info"))}, ${Number(e.injection) || 0} ${esc(tr("prompt injection"))}`
    : e.type === 'circuit_open' ? `<span class="s-rate_limited">${esc(tr("provider paused"))}</span> <b>${esc(provName(e.provider))}</b> ${esc(tr('for {time} after repeated failures').replace('{time}', secs(e.seconds)))}`
    : e.type === 'model_locked' ? `<span class="s-invalid">${esc(tr("model locked out"))}</span> <b>${esc(e.key)}</b> · <span class="mono">${esc(e.model)}</span> ${esc(tr('for {n} min (the provider refused the model)').replace('{n}', e.minutes))}`
    : e.type === 'all_failed' ? `<span class="s-invalid">${esc(tr("all keys failed"))}</span>${tr(': ')}${(e.attempts || []).map(a => `${esc(a.key)} (${esc(tr(String(a.status ?? a.error)))})`).join(', ')}`
    : `<span class="s-invalid">${esc(e.type)}</span>`} <span class="muted mono">${esc(e.path || '')}</span></div>`).join('')
    : '<div class="muted" data-i18n="No requests yet. Point an agent at the base URL above.">No requests yet. Point an agent at the base URL above.</div>';
}

let mcpInfoCache = null;
let agentSetupCache = null;
let agentTestKey = '';
let agentTestModel = '';
let agentTestResult = null;
let agentTestBusy = false;
const MCP_CLIENTS = [
  { id: 'claudeCode', name: 'Claude Code', where: 'One command' },
  { id: 'json', name: 'Claude Desktop', where: 'mcpServers JSON' },
  { id: 'codexToml', name: 'Codex CLI', where: '~/.codex/config.toml (merge in)' },
  { id: 'opencode', name: 'OpenCode', where: 'opencode.json (merge under mcp)' },
  { id: 'gemini', name: 'Gemini CLI', where: '~/.gemini/settings.json (merge under mcpServers)' },
  { id: 'grokToml', name: 'Grok Build', where: '~/.grok/config.toml (merge in)' },
  { id: 'hermesYaml', name: 'Hermes Agent', where: "~/.hermes/config.yaml (copy it in yourself; InfinityKeys never edits Hermes's config)" },
  { id: 'openclaw', name: 'OpenClaw', where: '~/.openclaw/openclaw.json (merge under mcp.servers)' },
  { id: 'dshYaml', name: 'DeepSeek Harness / DSH', where: 'Add as an MCP-client plugin entry' },
  { id: 'cursorJson', name: 'Cursor', snippetId: 'json', where: 'mcpServers JSON' },
  { id: 'antigravity', name: 'Antigravity', where: '~/.gemini/config/mcp_config.json' },
  { id: 'zcode', name: 'ZCode / Z.ai', where: '~/.zcode/cli/config.json (merge under mcp.servers)' },
  // Clients below read the same mcpServers JSON as Claude Desktop, so they reuse that snippet. Where it goes differs.
  { id: 'cline', name: 'Cline', snippetId: 'json', where: 'Cline → MCP Servers → Configure → cline_mcp_settings.json (merge under mcpServers)' },
  { id: 'rooCode', name: 'Roo Code', snippetId: 'json', where: 'Roo Code → MCP → Edit Global MCP (mcp_settings.json), or .roo/mcp.json in a project (merge under mcpServers)' },
  { id: 'continue', name: 'Continue', snippetId: 'json', where: 'Save as a .json file in .continue/mcpServers/ in your workspace' },
  { id: 'kiro', name: 'Kiro', snippetId: 'json', where: '~/.kiro/settings/mcp.json (merge under mcpServers)' },
  { id: 'lmStudio', name: 'LM Studio', snippetId: 'json', where: 'Program tab → Install → Edit mcp.json (merge under mcpServers)' },
  { id: 'qwenCode', name: 'Qwen Code', snippetId: 'json', where: '~/.qwen/settings.json (merge under mcpServers)' },
  { id: 'copilotCli', name: 'GitHub Copilot CLI', snippetId: 'json', where: '~/.copilot/mcp-config.json (merge under mcpServers)' },
  { id: 'amazonQ', name: 'Amazon Q Developer CLI', snippetId: 'json', where: '~/.aws/amazonq/mcp.json (merge under mcpServers)' },
  { id: 'warp', name: 'Warp', snippetId: 'json', where: 'Settings → Agents → MCP servers → Add, then paste' },
  { id: 'jetbrains', name: 'JetBrains AI Assistant', snippetId: 'json', where: 'Settings → Tools → AI Assistant → Model Context Protocol (MCP) → Add → As JSON' }
];

const MCP_OTHER = { id: 'otherMcp', name: 'Connect another MCP client', snippetId: 'json',
  where: 'Merge into your client’s mcpServers configuration.',
  note: 'For Windsurf and other apps that run custom MCP servers locally over stdio. This is not a public HTTPS connector.' };

function clientMark(id) {
  const mark = clientBrand(id);
  return mark.src
    ? `<img class="client-mark" src="${mark.src}" width="28" height="28" alt="" aria-hidden="true">`
    : `<span class="client-mark client-mark-fallback" aria-hidden="true">${mark.text}</span>`;
}

// One keyboard-accessible grid per panel. Configuration is only mounted inside the dialog.
function clientPicker(action, clients) {
  return `<div class="mcp-client-grid">
    ${orderClientCards(clients, locale).map(c => `<button type="button" class="mcp-client-btn" data-act="${action}" data-client="${esc(c.id)}">${clientMark(c.id)}<b>${esc(c.name)}</b></button>`).join('')}
  </div>`;
}

function otherClientButton(action, client, description, descriptionId) {
  return `<button type="button" class="mcp-client-btn mcp-other-btn" data-act="${action}" data-client="${esc(client.id)}" aria-label="${esc(tr(client.name))}" aria-describedby="${descriptionId}">
      ${clientMark(client.id)}<span><b>${esc(tr(client.name))}</b> <span id="${descriptionId}" class="small muted mcp-other-description">${esc(tr(description))}</span></span>
    </button>`;
}

function setupModal({ title, clientId, where, snippet, notes = [], copyButton, afterSetup = '' }) {
  if (state?.locked || state?.sealed || modal.open || !snippet) return;
  modal.classList.remove('wide');
  modal.classList.add('client-setup-dialog');
  modal.setAttribute('aria-labelledby', 'clientSetupTitle');
  modal.returnValue = 'cancel';
  modal.onclose = () => {
    if (!modal.classList.contains('client-setup-dialog') || modal.open) return;
    modalForm.replaceChildren();
    modal.classList.remove('client-setup-dialog');
    modal.removeAttribute('aria-labelledby');
    modal.onclose = null;
  };
  modalForm.innerHTML = `
    <h2 id="clientSetupTitle" class="client-setup-title">${clientMark(clientId)}<span>${esc(title)}</span></h2>
    <p class="small muted">${esc(tr(where))}</p>
    <div class="codebox small-code">${esc(snippet)}</div>
    ${notes.filter(Boolean).map(note => `<p class="small muted">${esc(tr(note))}</p>`).join('')}
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr('Close'))}</button>${copyButton}</div>
    ${afterSetup}`;
  applyDataStyles(modalForm);
  modal.showModal();
}

function mcpModal(clientId) {
  const c = clientId === MCP_OTHER.id ? MCP_OTHER : MCP_CLIENTS.find(x => x.id === clientId);
  if (!c || !mcpInfoCache) return;
  const snippet = mcpInfoCache.snippets?.[c.snippetId || c.id] || '';
  setupModal({ title: `${tr(c.name)} · MCP`, clientId: c.id, where: c.where, snippet,
    notes: [c.note, `${tr('A ready-made config also lives at')} ${mcpInfoCache.configPath}.`],
    copyButton: `<button type="button" class="btn primary" data-copy="${esc(snippet)}">${esc(tr('Copy MCP config'))}</button>` });
}

const HERMES_CHECK_PROMPT = 'Reply with the single word: ready';

function hermesConnectionCheck() {
  return `<section class="panel" aria-labelledby="hermesCheckTitle">
    <h3 id="hermesCheckTitle">${esc(tr('Confirm in Hermes'))}</h3>
    <p class="small muted">${esc(tr('After applying the setup above, start a new Hermes chat on this computer using the InfinityKeys provider. Paste this prompt there and send it.'))}</p>
    <div class="codebox small-code" id="hermesCheckPrompt">${esc(HERMES_CHECK_PROMPT)}</div>
    <button type="button" class="btn sm" data-copy="${esc(HERMES_CHECK_PROMPT)}">${esc(tr('Copy Hermes test prompt'))}</button>
    <p id="agentConnected" role="status">${esc(tr('Waiting for a reply through InfinityKeys…'))}</p>
  </section>`;
}

async function agentModal(clientId) {
  const epoch = sessionEpoch;
  const r = agentSetupCache;
  const a = r?.agents.find(x => x.id === clientId);
  if (!a) return;
  if (['opencode', 'hermes'].includes(clientId) && agentTestResult?.reply !== undefined) {
    const prepared = await call('agents:prepare', { client: clientId, keyId: agentTestKey, model: agentTestModel });
    if (!sessionActive(epoch)) return;
    const isHermes = clientId === 'hermes';
    setupModal({ title: `${a.name} · ${tr('Agent setup')}`, clientId: a.id, where: a.where, snippet: prepared.text,
      notes: [!isHermes && 'Send this prompt in your agent: Reply with the single word: ready', 'This setup address stays on the selected provider and is saved with this IK profile.'],
      copyButton: `<button type="button" class="btn primary" data-act="agentCopyPrepared" data-session="${esc(prepared.id)}">${esc(tr('Copy setup'))}</button><button type="button" class="btn" data-act="agentDisconnect" data-session="${esc(prepared.id)}">${esc(tr('Disconnect setup'))}</button>`,
      afterSetup: isHermes ? hermesConnectionCheck() : `<p id="agentConnected" role="status">${esc(tr('Waiting for your agent’s first reply…'))}</p>` });
    const connectedStatus = modalForm.querySelector('#agentConnected');
    if (!connectedStatus) return;
    const poll = setInterval(async () => {
      if (!modal.open || !connectedStatus.isConnected || state?.locked || state?.sealed) { clearInterval(poll); return; }
      try {
        const result = await call('agents:connectionStatus', prepared.id);
        if (result.connected || result.expired) { connectedStatus.textContent = tr(result.connected ? (isHermes ? 'Connected to InfinityKeys' : 'Connected') : 'Setup expired. Connect this agent again.'); clearInterval(poll); }
      } catch { clearInterval(poll); }
    }, 1000);
    return;
  }
  const key = r.keyKind === 'universal key' ? tr('Universal key 1') : tr(r.keyKind);
  setupModal({ title: `${a.name} · ${tr('Agent setup')}`, clientId: a.id, where: a.where, snippet: a.text,
    notes: [`${tr('The key is masked here. Copy setup fills in the real key:')} ${key}.`, a.note, 'After setup, send this prompt in your agent: Reply with the single word: ready'],
    copyButton: `<button type="button" class="btn primary" data-act="agentCopy" data-agent="${esc(a.id)}" data-base-url="${esc(r.baseUrl)}">${esc(tr('Copy setup'))}</button>` });
}

async function loadMcp() {
  const el = $('#mcpPanel'); if (!el) return;
  const info = await call('mcp:info');
  if (!el.isConnected || state?.locked || state?.sealed) return;
  mcpInfoCache = info;
  const zaiKeys = (state.keys || []).filter(k => k.provider === 'zhipu' && (k.lifecycle || 'active') === 'active');
  const zaiKeyId = state.settings?.zaiMcpKeyId || (zaiKeys.length === 1 ? zaiKeys[0].id : '');
  el.innerHTML = `
    <h2>${esc(tr('Connect via MCP'))}</h2>
    <p class="small muted">${esc(tr('Choose a client to add InfinityKeys tools without changing its model connection.'))}</p>
    ${clientPicker('mcpPick', MCP_CLIENTS)}
    ${otherClientButton('mcpPick', MCP_OTHER, 'Windsurf and other clients that support local MCP servers', 'mcp-other-description')}
    <section class="panel" data-style="margin-top:16px"><h2>${esc(tr("Z.ai MCP tools"))}</h2><p class="small muted">${esc(tr("Make Z.ai Web Search, Web Reader, and Vision tools available through the local InfinityKeys MCP server. Uses a selected Z.ai key already stored in this profile."))}</p>
      <label for="zaiMcpKeyId">${esc(tr("Z.ai key"))}</label><div class="row"><select id="zaiMcpKeyId" ${zaiKeys.length ? '' : 'disabled'}><option value="">${esc(tr(zaiKeys.length > 1 ? 'Choose a Z.ai key' : 'No Z.ai key selected'))}</option>${zaiKeys.map(k => `<option value="${esc(k.id)}"${k.id === zaiKeyId ? ' selected' : ''}>${esc(k.name)} · ${esc(k.masked || '')}</option>`).join('')}</select>${!zaiKeys.length ? '<button class="btn sm" data-goto="providers" data-i18n="Add Z.ai key">Add Z.ai key</button>' : ''}</div>
      <p class="small muted">${esc(tr("Requires access to Z.ai’s MCP services. Restart your MCP client after selecting a key. Vision analyzes files the connected agent asks it to inspect."))}</p></section>
    <p class="small muted">${esc(tr("Other clients: Ollama, Obsidian, Grok, Grok Bot, OpenWhispr and OpenMouseBot have no InfinityKeys-specific snippet above. If yours accepts custom stdio MCP servers, use Connect another MCP client for the mcpServers JSON (Obsidian: through an MCP client plugin; bots that run through Hermes, including Grok Bot profiles: use the Hermes snippet). Apps without MCP client support (Ollama, Grok chat, OpenWhispr) reach InfinityKeys through the gateway instead — see Connect an agent above. Grok chat's Connectors page and Grok Bot's Add a custom connector ask for a public HTTPS MCP URL, and Grok Bot's Command option runs on its own cloud computer, not this Mac: the InfinityKeys MCP server runs locally over stdio and serves nothing on the network, so there is no address or command to paste there. The supported Grok connection is Grok Build on this computer."))}</p>
    <details><summary data-i18n="Tools exposed">Tools exposed (36)</summary>
      <div class="row small" data-style="margin-top:8px">${['list_keys', 'get_universal_endpoint', 'get_secret', 'add_key', 'check_key', 'check_all_keys', 'get_fallback_chain', 'set_fallback_chain', 'list_free_providers', 'import_keys_from_text', 'health_report', 'gateway_activity', 'gateway_doctor',
        'usage_summary', 'list_scoped_keys', 'create_scoped_key', 'revoke_scoped_key', 'scan_for_leaks', 'import_leaked_key', 'key_reminders', 'set_key_rotation', 'get_model_routes', 'set_model_routes', 'list_combos', 'set_combo', 'delete_combo', 'cache_stats', 'configure_cache', 'configure_guardrails', 'search_audit', 'import_keys_from_file', 'list_cloud_credentials', 'get_cloud_credential', 'list_servers', 'server_start', 'server_stop']
        .map(t => `<span class="tag mono">${t}</span>`).join(' ')}</div>
    </details>`;
}

async function loadReports() {
  const [reports, opts, running] = await Promise.all([call('monitor:reports'), call('monitor:options'), call('monitor:running')]);
  if (view !== 'monitor') return;
  monOpts = opts;
  renderMonPicker();
  $('#monBtn').disabled = running || !monitorReady(opts);
  if (running) $('#monBtn').textContent = tr('Running…');
  $('#reports').innerHTML = reports.length ? reports.map(r => `
    <div class="panel"><div class="row" data-style="margin-bottom:8px"><b class="grow">${esc(new Date(r.finishedAt).toLocaleString(locale))}</b><span class="small muted">${esc(r.agent || '')}${r.model ? ` · ${esc(r.model)}` : ''}</span>${r.ok ? '<span class="badge s-valid" data-i18n="completed">completed</span>' : '<span class="badge s-invalid" data-i18n="failed">failed</span>'}</div>
    <div class="report">${esc(r.output)}</div></div>`).join('')
    : '<div class="panel empty"><span data-i18n="No reports yet. Click Run now.">No reports yet. Click Run now.</span></div>';
}

// ---------------------------------------------------------------- modal
// Custom keys and self-hosted gateways (OmniRoute) need to know where they are served, so the base URL sits up front for them.
const needsBase = (prov, key) => !!key?.baseUrl || !prov || prov.id === 'custom' || !!prov.selfHosted || !!prov.baseUrlRequired;
const baseHint = (prov) => prov?.selfHosted
  ? tr('Where your {provider} runs. Blank uses {url}, the address on this computer.').replace('{provider}', () => prov.name).replace('{url}', () => prov.baseUrlHint || prov.openaiBaseUrl)
  : prov?.id === 'runpod' ? tr('Account key (starts with rpa_): leave this blank. Key for a model on a pod: enter the pod\'s address.')
  : prov?.accountBaseUrl ? tr('Filled in from your account ID. The universal-key fallback chain sends this key\'s requests here.')
  : prov?.baseUrlRequired ? tr('Needed to use this key in the universal-key fallback chain: {url}, with your own account ID in place of <ACCOUNT_ID>.').replace('{url}', () => prov.baseUrlHint)
  : tr('Optional. With it the key can be health-checked and used in the universal-key fallback chain.');
// Providers whose address carries the account (Cloudflare Workers AI): an Account ID field builds the base URL.
const ACCOUNT_ID = /[0-9a-f]{32}/i;
const accountUrl = (prov, id) => prov.accountBaseUrl.replace('{accountId}', id.toLowerCase());
const accountOf = (prov, url) => {
  if (!prov?.accountBaseUrl || !url) return '';
  const [pre, post] = prov.accountBaseUrl.split('{accountId}');
  const id = url.startsWith(pre) && url.endsWith(post) ? url.slice(pre.length, url.length - post.length) : '';
  return /^[0-9a-f]{32}$/i.test(id) ? id : '';
};

const vaultOnlyProvider = id => id === 'openwhispr';
const notChatProvider = id => id === 'typesafe' || id === 'cloudflare-api' || vaultOnlyProvider(id);   // saved, never in a fallback chain
// The intake IPC can append to slot 1 only. Other slots use Add from saved keys on their own page.
const canAppendPrimary = () => view === 'universal' && ukSlot === 1;
function keyModal({ key = null, provider = '', category = key?.category || '' } = {}) {
  const optOf = (p) => `<option value="${esc(p.id)}" ${p.id === (key?.provider || provider) ? 'selected' : ''}>${esc(p.id === 'custom' ? tr(p.name) : p.name)}</option>`;
  // Providers that already have keys in the vault come first (A→Z), so the ones you use are one
  // click away; the unused rest follows (A→Z). A newly added key's provider tops the list next time.
  const used = new Set(state.keys.map(k => k.provider));
  const az = providersAZ().sort((a, b) => (used.has(b.id) - used.has(a.id))
    || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const opts = `<optgroup label="${esc(tr('Model providers'))}">${az.filter(p => p.category === 'llm').map(optOf).join('')}</optgroup><optgroup label="${esc(tr('API providers'))}">${az.filter(p => p.category !== 'llm').map(optOf).join('')}</optgroup>`;
  const prov = providers.providers.find(p => p.id === (key?.provider || provider));
  modalForm.innerHTML = `
    <h2>${esc(tr(key ? 'Edit key' : 'Add key'))}</h2>
    <div class="key-modal-fields">
    ${prov?.signupUrl && !key ? `<p class="small muted">${esc(tr("Need a key?"))} <a href="#" data-open="${esc(prov.signupUrl)}">${esc(tr('Get one from {provider} ↗').replace('{provider}', () => prov.name))}</a></p>` : ''}
    <label for="fSecret">${esc(tr('API key'))}${key ? esc(tr(' (leave blank to keep current)')) : ''}</label>
    <div class="entry-secret"><input type="password" id="fSecret" autocomplete="off" spellcheck="false" ${key ? '' : 'required'} aria-describedby="fSecretHelp" placeholder="Paste the key" data-i18n-placeholder="Paste the key">
      <button type="button" class="btn" aria-controls="fSecret" id="fToggleSecret">${esc(tr('Show'))}</button></div>
    ${key ? `<div class="row" data-style="margin-top:6px"><button type="button" class="btn sm" id="fLoadSecret" data-i18n="Show current key to fix a typo">Show current key to fix a typo</button></div>` : ''}
    <div class="small muted field-help" id="fSecretHelp">${esc(tr('Formatting is fixed and the provider is detected for you.'))}</div>
    <div id="fFix" class="small"></div>
    <label for="fProvider" data-i18n="Provider">Provider</label><div class="provider-pick-wrap"><select id="fProvider" required aria-describedby="fProviderNote fDetection fUrl"><option value="" disabled hidden ${prov ? '' : 'selected'}>${esc(tr('Choose a provider'))}</option>${opts}</select>${providerSearchPicker('fProvider')}</div>
    <div id="fProviderNote" class="small warnline" role="status" data-i18n="Provider not recognized. Choose one: the key is sent there to be checked." hidden>Provider not recognized. Choose one: the key is sent there to be checked.</div>
    <div id="fDetection" class="small" role="status" hidden></div>
    <div id="fUrl" class="small muted" hidden><span data-i18n="Requests go to">Requests go to</span> <span class="mono" id="fUrlValue"></span></div>
    <div id="fProviderHelp" class="small muted" data-style="margin-top:4px">${esc(tr("Not listed? Pick Custom API key under API providers."))}</div>
    <div id="fAcctWrap" ${prov?.accountBaseUrl ? '' : 'hidden'}>
      <label for="fAcct" data-i18n="Account ID">Account ID</label><input type="text" id="fAcct" autocomplete="off" spellcheck="false" value="${esc(accountOf(prov, key?.baseUrl))}" placeholder="32 letters and digits" data-i18n-placeholder="32 letters and digits">
      <div class="small muted" id="fAcctHint" data-style="margin-top:4px">${esc(tr(prov?.accountIdHint || ''))}</div>
    </div>
    <div id="fBaseWrap" ${needsBase(prov, key) ? '' : 'hidden'}>
      <label for="fBase" data-i18n="Base URL (the provider's OpenAI-compatible /v1 address)">Base URL (the provider's OpenAI-compatible /v1 address)</label><input type="url" id="fBase" value="${esc(key?.baseUrl || '')}" placeholder="${esc(prov?.baseUrlHint || 'https://api.example.com/v1')}">
      <div class="small muted" id="fBaseHint" data-style="margin-top:4px">${esc(baseHint(prov))}</div>
    </div>
    <label for="fName" data-i18n="Name">Name</label><input type="text" id="fName" value="${esc(key?.name || '')}" placeholder="${esc(tr("e.g. Groq personal"))}">
    ${key ? '' : canAppendPrimary() ? `<label class="check" data-style="margin-top:14px"><input type="checkbox" id="fChain" ${prov?.openaiBaseUrl ? 'checked' : ''}> <span data-i18n="Add to universal-key fallback chain">Add to universal-key fallback chain</span></label>` : `<label for="fModel">${esc(tr('Model'))}</label>`}
    ${key ? '' : `<input type="text" id="fModel" aria-label="${esc(tr('Model'))}" data-style="margin-top:6px">`}
    <details id="fMore" ${key || category ? 'open' : ''}><summary data-i18n="More options">More options</summary>
      <div id="fCatWrap" ${key?.token ? 'hidden' : ''}>
        <label for="fCategory" data-i18n="Category">Category</label>
        <select id="fCategory" aria-label="${esc(tr('Which tab this key is filed under'))}">
          <option value="" ${!category ? 'selected' : ''} data-i18n="Automatic">Automatic</option>
          ${FILEABLE_CATEGORIES.map(c => `<option value="${c.id}" ${category === c.id ? 'selected' : ''}>${esc(tr(c.label))}</option>`).join('')}
        </select>
        <div class="small muted" data-style="margin-top:4px" data-i18n="Automatic files the key by its name, provider and tags; a choice here always wins.">Automatic files the key by its name, provider and tags; a choice here always wins.</div>
      </div>
    <label class="check" data-style="margin-top:10px"><input type="checkbox" id="fUncensored" ${isUncensored(key) ? 'checked' : ''} ${namedUncensored(key?.name) ? 'disabled' : ''}> <span data-i18n="Uncensored model (shows in the Uncensored section)">Uncensored model (shows in the Uncensored section)</span></label>
    <label for="fTags" data-i18n="Tags (comma separated)">Tags (comma separated)</label><input type="text" id="fTags" value="${esc((key?.tags || []).join(', '))}">
    <div class="small muted" data-style="margin-top:4px" data-i18n="Tags scraper, ssh, secret or token file this key under that tab in the vault.">Tags scraper, ssh, secret or token file this key under that tab in the vault.</div>
    <label for="fNotes" data-i18n="Notes">Notes</label><textarea id="fNotes" rows="2">${esc(key?.notes || '')}</textarea>
    </details>
    <details ${key?.expiresAt || key?.rotateEveryDays ? 'open' : ''}><summary data-i18n="Rotation">Rotation</summary>
      <div class="formgrid">
        <div><label for="fExpires" data-i18n="Expires on">Expires on</label><input type="date" id="fExpires" value="${esc(key?.expiresAt ? key.expiresAt.slice(0, 10) : '')}"></div>
        <div><label for="fRotate" data-i18n="Rotate every (days, 0 = never)">Rotate every (days, 0 = never)</label><input type="number" id="fRotate" min="0" max="3650" value="${esc(key?.rotateEveryDays || 0)}"></div>
      </div>
      ${key?.rotatedAt ? `<div class="small muted" data-style="margin-top:6px"><span data-i18n="Last rotated">Last rotated</span> ${esc(dateOnly(key.rotatedAt))}</div>` : ''}
    </details>
    <details ${key?.purpose || key?.environment || key?.issuedAt || isRetired(key) ? 'open' : ''}><summary><span data-i18n="Register">Register</span>${key?.regNo ? ` · ${esc(regLabel(key.regNo))}` : ''}</summary>
      <p class="small muted" data-style="margin:6px 0 0" data-i18n="For the key register (Settings → Export → Key register). Superseded and revoked keys leave the fallback chain and are never used or checked.">For the key register (Settings → Export → Key register). Superseded and revoked keys leave the fallback chain and are never used or checked.</p>
      <label for="fPurpose" data-i18n="Purpose (which app or agent uses it)">Purpose (which app or agent uses it)</label><input type="text" id="fPurpose" maxlength="200" value="${esc(key?.purpose || '')}" placeholder="${esc(tr("e.g. Hermes research crew"))}">
      <div class="formgrid">
        <div><label for="fEnv" data-i18n="Environment">Environment</label><input type="text" id="fEnv" list="envList" maxlength="40" value="${esc(key?.environment || '')}" placeholder="${esc(tr("personal / school / work / prod / test"))}">
          <datalist id="envList">${['personal', 'school', 'work', 'prod', 'test'].map(e => `<option value="${e}">`).join('')}</datalist></div>
        <div><label for="fIssued" data-i18n="Issued by the provider on">Issued by the provider on</label><input type="date" id="fIssued" value="${esc(key?.issuedAt || '')}"></div>
      </div>
      ${key ? `<div class="formgrid">
        <div><label for="fLife" data-i18n="Status">Status</label><select id="fLife">${['active', 'superseded', 'revoked'].map(l => `<option value="${l}" ${(key.lifecycle || 'active') === l ? 'selected' : ''}>${esc(tr(LIFE_LABEL[l]))}</option>`).join('')}</select></div>
        <div><label for="fReplaced" data-i18n="Replaced by">Replaced by</label><select id="fReplaced"><option value="">—</option>${state.keys.filter(x => x.id !== key.id).map(x => `<option value="${esc(x.id)}" ${key.replacedBy === x.id ? 'selected' : ''}>${esc(regLabel(x.regNo) ? `${regLabel(x.regNo)} · ` : '')}${esc(x.name)}</option>`).join('')}</select></div>
      </div>` : ''}
    </details>
    <details ${key?.managementKey === 'marked' ? 'open' : ''}><summary data-i18n="Advanced">Advanced</summary>
      <label class="check"><input type="checkbox" id="fMgmt" aria-describedby="fMgmtHint" ${key?.managementKey ? 'checked' : ''} ${key?.managementKey === 'detected' ? 'disabled' : ''}> <span data-i18n="Management key: store only, never use for AI requests">Management key: store only, never use for AI requests</span></label>
      <p id="fMgmtHint" class="small muted" data-i18n="For admin, billing or provisioning keys. OpenAI and Anthropic admin keys and Cloudflare tokens are recognised on their own.">For admin, billing or provisioning keys. OpenAI and Anthropic admin keys and Cloudflare tokens are recognised on their own.</p>
      <label for="fKeyPage" data-i18n="API key page URL (used by Swap)">API key page URL (used by Swap)</label><input type="url" id="fKeyPage" value="${esc(key?.keyPageUrl || '')}" placeholder="${esc(prov?.signupUrl || 'https://provider.example/api-keys')}">
      <label for="fCheck" data-i18n="Custom health-check URL">Custom health-check URL</label><input type="url" id="fCheck" value="${esc(key?.check?.url || '')}" placeholder="GET request; key sent as Bearer token" data-i18n-placeholder="GET request; key sent as Bearer token">
    </details>
    ${key?.history?.length ? `<details><summary><span data-i18n="History">History</span> (${key.history.length})</summary>
      <p class="small muted" data-style="margin:6px 0 6px" data-i18n="Earlier secrets of this key, newest first (up to 20 are kept). Restoring archives the current secret, so a restore can be undone the same way. A replaced secret may still work at the provider: revoke it there, and delete old versions you no longer need.">Earlier secrets of this key, newest first (up to 20 are kept). Restoring archives the current secret, so a restore can be undone the same way. A replaced secret may still work at the provider: revoke it there, and delete old versions you no longer need.</p>
      ${[...key.history].reverse().map(h => `<div class="ver-row"><span class="small muted">${esc(dateOnly(h.at))} ${esc(new Date(h.at).toLocaleTimeString(locale))}</span><span class="mono small">${esc(h.masked)}</span><button type="button" class="btn sm" data-act="verRestore" data-id="${esc(key.id)}" data-at="${esc(h.at)}" data-i18n="Restore">Restore</button></div>`).join('')}
      <button type="button" class="btn sm danger" data-act="verClear" data-id="${esc(key.id)}" data-i18n="Delete old versions">Delete old versions</button>
    </details>` : ''}
    </div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="save" id="fSave">${esc(tr(key ? 'Save' : 'Add & check'))}</button></div>`;
  // The checkbox is a view of the name and the "uncensored" tag: a name that says so cannot be unticked.
  const syncUncensored = () => {
    const named = namedUncensored($('#fName').value);
    $('#fUncensored').disabled = named;
    $('#fUncensored').checked = named || isUncensored({ tags: $('#fTags').value.split(',') });
  };
  $('#fUncensored').addEventListener('change', e => { $('#fTags').value = tagUncensored($('#fTags').value, e.target.checked); });
  for (const id of ['#fName', '#fTags']) $(id).addEventListener('input', syncUncensored);
  const secretEl = $('#fSecret');
  const toggle = $('#fToggleSecret');
  const maskEntry = hidden => {
    secretEl.type = hidden ? 'password' : 'text';
    toggle.textContent = tr(hidden ? 'Show' : 'Hide');
  };
  toggle.addEventListener('click', () => maskEntry(secretEl.type !== 'password'));
  $('#fLoadSecret')?.addEventListener('click', async () => {
    const secret = await safely(() => call('keys:reveal', key.id));
    if (typeof secret !== 'string' || !secretEl.isConnected || !modal.open) return;
    secretEl.value = secret; maskEntry(false); secretEl.focus();
    secretEl.dispatchEvent(new Event('input'));
    $('#fLoadSecret').remove();
  });
  let generatedUrl = accountOf(prov, key?.baseUrl) ? key.baseUrl : '';
  const syncAccount = (p, id) => {
    const field = $('#fBase');
    if (field.value && field.value !== generatedUrl) return;
    generatedUrl = p?.accountBaseUrl && id ? accountUrl(p, id) : '';
    field.value = generatedUrl;
  };
  const syncBase = () => {
    const p = providers.providers.find(x => x.id === $('#fProvider').value);
    syncAccount(p, $('#fAcct').value.trim().match(/^[0-9a-f]{32}$/i)?.[0]);
    if (!key) $('#fModel').placeholder = !$('#fChain') ? p?.defaultModel || tr('provider default') : tr('Model for the chain (blank = {model})').replace('{model}', () => p?.defaultModel || tr('provider default'));
    $('#fAcctWrap').hidden = !p?.accountBaseUrl;
    $('#fAcctHint').textContent = tr(p?.accountIdHint || '');
    $('#fBaseWrap').hidden = (!p || !needsBase(p, key)) && !$('#fBase').value;
    $('#fBase').placeholder = p?.baseUrlHint || 'https://api.example.com/v1';
    $('#fBaseHint').textContent = baseHint(p);
    $('#fCheck').disabled = vaultOnlyProvider(p?.id);
    if (!key) $('#fModel').disabled = notChatProvider(p?.id);
    if (!key) $('#fSave').textContent = tr(vaultOnlyProvider(p?.id) ? 'Add to vault' : 'Add & check');
    if (notChatProvider(p?.id)) {
      $('#fBaseWrap').hidden = true;
      if ($('#fChain')) { $('#fChain').checked = false; $('#fChain').disabled = true; }
    } else if ($('#fChain') && !$('#fSecret').value) {
      $('#fChain').disabled = false;
      $('#fModel').disabled = false;
    }
  };
  $('#fProvider').addEventListener('change', syncBase);
  syncBase();
  // Account ID -> base URL. A pasted dashboard address works: the ID is the 32-character part of it.
  let chainTouched = false;
  $('#fChain')?.addEventListener('change', () => { chainTouched = true; });
  $('#fAcct').addEventListener('input', () => {
    const p = providers.providers.find(x => x.id === $('#fProvider').value);
    if (!p?.accountBaseUrl) return;
    const raw = $('#fAcct').value.trim(), id = (raw.match(ACCOUNT_ID) || [])[0];
    const hint = $('#fAcctHint');
    if (id) {
      if (raw !== id) $('#fAcct').value = id;
      syncAccount(p, id);
      hint.textContent = tr(p.accountIdHint || ''); hint.className = 'small muted';
      const chain = $('#fChain');
      if (chain && !chainTouched && !chain.disabled) chain.checked = true;
    } else {
      syncAccount(p, '');
      hint.textContent = raw ? tr('That isn\'t an account ID: it is 32 letters (a to f) and digits.') : (tr(p.accountIdHint || ''));
      hint.className = raw ? 'small warnline' : 'small muted';
    }
  });
  let corrected = '';
  // Adding: is it an API key or a token? Re-checked when the key, its name or the provider changes. A token is saved under
  // Tokens (never health-checked or chained) unless "It is an API key" is ticked.
  let token = null, asKey = false, seq = 0, wasTok = false, chainWas = false;
  const chainEl = $('#fChain');
  const showKind = () => {
    if (key) return;
    const tok = !!token && !asKey;
    const providerId = $('#fProvider').value;
    if (!chainEl) $('#fModel').disabled = tok || notChatProvider(providerId) || $('#fMgmt').checked || isManagementSecret(corrected || secretEl.value.trim());
    if (chainEl && (notChatProvider(providerId) || $('#fMgmt').checked || isManagementSecret(corrected || secretEl.value.trim()))) {
      chainEl.checked = false;
      chainEl.disabled = true;
      $('#fModel').disabled = true;
    } else if (chainEl && (tok !== wasTok || (chainEl.disabled && !tok))) {   // only when the verdict flips, so the user's own tick is kept
      if (tok) chainWas = chainEl.checked;
      chainEl.disabled = tok; chainEl.checked = tok ? false : chainWas; $('#fModel').disabled = tok;
    }
    wasTok = tok;
    $('#fCatWrap').hidden = !!tok;   // a token is filed by the app, not by hand
    $('#fSave').textContent = tr(tok ? 'Add to Tokens' : vaultOnlyProvider(providerId) ? 'Add to vault' : 'Add & check');
  };
  // A key is sent to its provider to be checked, so an unrecognised one waits for you to pick (a token is only stored).
  // The address is shown, never filled in: a Base URL of your own always wins.
  const showProvider = () => {
    const p = providers.providers.find(x => x.id === $('#fProvider').value), secret = secretEl.value.trim(), tok = !!token && !asKey;
    const detected = providers.providers.find(x => x.id === detectedId);
    const note = $('#fDetection');
    const conflict = detected && p && detected.id !== p.id && !(p.id === 'cloudflare' && detected.id === 'cloudflare-api');
    note.hidden = !secret || !detected || tok || !p;
    note.classList.toggle('warnline', !!conflict);
    note.textContent = note.hidden ? '' : tr('Detected provider') + ' · ' + detected.name
      + (conflict ? ' — ' + tr('Selected provider') + ' · ' + p.name : '');
    $('#fProviderHelp').hidden = !!p || tok;
    $('#fProvider').required = !tok;
    $('#fProviderNote').hidden = !!p || tok || (!key && !secret);
    const stored = tok || notChatProvider(p?.id) || $('#fMgmt').checked || isManagementSecret(corrected || secret);
    $('#fUrlValue').textContent = p?.openaiBaseUrl || '';
    $('#fUrl').hidden = !p?.openaiBaseUrl || stored || !!$('#fBase').value.trim();
  };
  $('#fBase').addEventListener('input', () => { generatedUrl = ''; showProvider(); });
  $('#fAcct').addEventListener('input', showProvider);
  let detectedId = '';
  $('#fName').addEventListener('input', () => { autoName = ''; });
  let chosen = !!prov, autoName = '';   // chosen: you picked the provider; autoName: the name the app filled in
  $('#fProvider').addEventListener('change', () => { chosen = true; showProvider(); });
  // fromPaste: the key itself changed, so a recognised shape may pick the provider. A provider you choose yourself is kept.
  const recheck = async ({ fillName = false, fromPaste = false } = {}) => {
    const mine = ++seq;
    if (fromPaste) { corrected = ''; detectedId = ''; }
    if (fromPaste && !key) {   // what the last key was recognised as says nothing about this one
      if (!chosen) $('#fProvider').value = '';
      if (autoName && $('#fName').value === autoName) $('#fName').value = '';
    }
    const n = await call('keys:normalize', { secret: secretEl.value, name: $('#fName').value, provider: $('#fProvider').value });
    if (mine !== seq || !secretEl.isConnected || !modal.open) return;
    corrected = n.value;
    detectedId = n.provider || '';
    if (fromPaste && !chosen && detectedId) $('#fProvider').value = detectedId;
    if (fromPaste) syncBase();
    if (fillName && !$('#fName').value && (n.varName || n.provider)) $('#fName').value = autoName = n.varName || provShort($('#fProvider').value || n.provider);
    token = key ? null : n.token;
    $('#fFix').innerHTML = !secretEl.value ? ''
      : `${n.fixes.length ? `<div class="fixline">✦ ${esc(tr("Will fix:"))} ${n.fixes.map(f => esc(tr(f))).join(' · ')} → <span class="mono">${esc(n.value.slice(0, 6))}…${esc(n.value.slice(-4))}</span></div>` : ''}${
        n.warnings.map(w => `<div class="warnline">⚠ ${esc(tr(w))}</div>`).join('')}${
        token ? `<div class="fixline">✦ ${esc(token.provider === 'custom' ? tr('This looks like a token, not an API key.') : tr('This is a {provider} token, not an API key.').replace('{provider}', () => token.providerName))} ${esc(tr('It will be saved under Tokens, where it is never health-checked or added to the fallback chain.'))}</div>
          <label class="check"><input type="checkbox" id="fAsKey" ${asKey ? 'checked' : ''}> ${esc(tr("It is an API key: save it as a key"))}</label>` : ''}`;
    showKind(); showProvider();
  };
  secretEl.addEventListener('input', () => recheck({ fillName: true, fromPaste: true }));
  $('#fMgmt').addEventListener('change', () => { showKind(); showProvider(); });
  showProvider();
  if (!key) {
    $('#fName').addEventListener('input', () => { if (secretEl.value) recheck(); });
    $('#fProvider').addEventListener('change', () => { if (secretEl.value) recheck(); });
    $('#fFix').addEventListener('change', e => { if (e.target.id === 'fAsKey') { asKey = e.target.checked; showKind(); showProvider(); } });
  }
  modal.classList.remove('wide');
  modal.showModal();
  (key ? $('#fProvider') : secretEl).focus({ preventScroll: true });
  modal.onclose = async () => {
    const secret = corrected || secretEl.value.trim();
    secretEl.value = corrected = '';
    if (modal.returnValue !== 'save' || !secretEl.isConnected) return;
    const payload = {
      provider: $('#fProvider').value, name: $('#fName').value.trim(),
      category: $('#fCategory')?.value || '',   // '' = Automatic: the heuristics file the key
      tags: $('#fTags').value.split(',').map(s => s.trim()).filter(Boolean),
      baseUrl: $('#fBase').value.trim(), notes: $('#fNotes').value, keyPageUrl: $('#fKeyPage').value.trim(),
      check: $('#fCheck').value.trim() ? (key?.check?.url === $('#fCheck').value.trim() ? key.check : { url: $('#fCheck').value.trim(), auth: 'bearer', method: 'GET' }) : null,
      expiresAt: $('#fExpires').value ? new Date($('#fExpires').value + 'T12:00:00').toISOString() : null,
      rotateEveryDays: Math.max(0, Number($('#fRotate').value) || 0),
      purpose: $('#fPurpose').value.trim(), environment: $('#fEnv').value.trim(), issuedAt: $('#fIssued').value || null,
      ...($('#fMgmt').disabled ? {} : { management: $('#fMgmt').checked })
    };
    if (key) {
      if (secret) payload.secret = secret;
      let life = $('#fLife').value;
      if (life !== (key.lifecycle || 'active') && life !== 'active' && key.inChain
        && !confirm(tr("Mark \"{name}\" as {status}? It will be removed from the fallback chain and the gateway will stop using it.").replace('{status}', locale === 'en' ? life : tr(LIFE_LABEL[life])).replace('{name}', () => key.name))) life = key.lifecycle || 'active';
      payload.lifecycle = life;
      payload.replacedBy = life === 'active' ? null : ($('#fReplaced').value || null);
      await safely(() => call('keys:update', key.id, payload), tr('Key updated'));
      const recheck = (payload.secret !== undefined && payload.secret !== '') || payload.provider !== key.provider
        || (payload.baseUrl ?? '') !== (key.baseUrl ?? '') || (key.provider !== 'typesafe' && payload.provider === 'typesafe') || (payload.management !== undefined && payload.management !== !!key.managementKey);
      if (recheck) await safely(() => call('keys:check', key.id));
    } else {
      const r = await safely(() => call('keys:add', { ...payload, secret, asKey, addToChain: canAppendPrimary() && !!$('#fChain')?.checked, model: $('#fModel').value.trim() }));
      if (r && !r.savedAsToken) { agentTestKey = r.id; agentTestModel = $('#fModel').value.trim(); agentTestResult = null; }
      toast(r?.savedAsToken ? tr('Saved under Tokens: {name}').replace('{name}', () => r.name) : r?.provider === 'nous' ? tr('Nous Portal key added (it spends Nous credits when used)') : r?.provider === 'openwhispr' ? tr('OpenWhispr key saved to vault') : tr('Key added — checking…'));
    }
    refresh();
  };
}

// ---------------------------------------------------------------- remove all data (Settings → Danger zone)
async function removeAllModal() {
  const p = await safely(() => call('data:removePreview')).catch(() => null); if (!p) return;
  const nothing = !p.keys && !p.credentials && !p.oauthTokens && !p.chain && !p.remoteConnections;
  const s = (n, one, many) => `<b>${n}</b> ${esc(tr(n === 1 ? one : many))}`;
  if (modal.open) modal.close('cancel');
  modal.classList.remove('wide');
  modalForm.innerHTML = `
    <h2 class="danger-h">${esc(tr("Remove all data"))}</h2>
    ${nothing ? `<p class="muted">${esc(tr("There are no keys or credentials in {profile} to remove.").replace('{profile}', () => p.profile))}</p>` : `
    <p>${esc(tr("This permanently removes from {profile}:").replace('{profile}', () => p.profile))}</p>
    <ul class="rm-list"><li>${s(p.keys, 'API key', 'API keys')}</li><li>${s(p.credentials, 'cloud credential', 'cloud credentials')}</li><li>${s(p.oauthTokens || 0, 'OAuth token', 'OAuth tokens')}</li><li>${esc(tr("the fallback chain"))} (${s(p.chain, 'entry', 'entries')})</li>${p.remoteConnections ? `<li>${s(p.remoteConnections, 'remote connection', 'remote connections')}</li>` : ''}</ul>
    <p class="small muted">${esc(tr("Settings, passcodes and the universal key stay as they are."))}</p>
    <label class="check"><input type="checkbox" id="rmScoped"> ${esc(tr('Also remove the {keys} (agents using them stop working)')).replace('{keys}', () => s(p.scopedKeys, 'unique key', 'unique keys'))}</label>
    <label class="check"><input type="checkbox" id="rmHistory"> ${esc(tr("Also clear history: usage metering, audit trail, gateway log, monitor reports and the response cache"))}</label>
    <label class="check"><input type="checkbox" id="rmCopy" checked> ${esc(tr("Keep an encrypted safety copy so I can undo this"))}</label>
    <p class="small muted">${esc(tr("The copy is saved in the data folder as vault.enc.bak-pre-removeall-…. To undo, quit InfinityKeys and copy it back over vault.enc. It still holds your keys (encrypted), so delete it yourself once you're sure."))}</p>
    <label for="rmPhrase">${esc(tr('Type {word} to confirm')).replace('{word}', () => '<b>' + esc(p.phrase) + '</b>')}</label>
    <input type="text" id="rmPhrase" autocomplete="off" spellcheck="false" placeholder="${esc(p.phrase)}">`}
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr(nothing ? 'Close' : 'Cancel'))}</button>
      ${nothing ? '' : '<button class="btn danger" value="remove" id="rmGo" data-i18n="Remove everything" disabled>Remove everything</button>'}</div>`;
  const go = $('#rmGo'); const ph = $('#rmPhrase');
  if (ph) ph.addEventListener('input', () => { go.disabled = ph.value !== p.phrase; });
  modal.showModal(); ph?.focus();
  modal.onclose = async () => {
    if (modal.returnValue !== 'remove' || !ph) return;
    const r = await safely(() => call('data:removeAll', { confirm: ph.value, scopedKeys: $('#rmScoped').checked, history: $('#rmHistory').checked, keepSafetyCopy: $('#rmCopy').checked })).catch(() => null);
    if (!r) return refresh();
    toast(tr('Removed: {keys} key(s), {creds} credential(s), {tokens} OAuth token(s).')
      .replace('{keys}', r.removed.keys).replace('{creds}', r.removed.credentials).replace('{tokens}', r.removed.oauthTokens || 0)
      + (r.safetyCopy ? ' ' + tr('Safety copy: {file}').replace('{file}', () => r.safetyCopy) : ''));
    return refresh();
  };
}

// ---------------------------------------------------------------- swap a bad key
let swapPoll = null;

async function swapModal(id, { alreadyOpened = false } = {}) {
  const k = state.keys.find(x => x.id === id);
  if (!k) return;
  if (looksOAuth(k.name)) return oauthModal(null, { provider: oauthProviderFor(k.provider), name: k.name });
  if (k.keyPage && !alreadyOpened) call('keys:openKeyPage', id).catch(() => {});
  modal.classList.remove('wide');
  modalForm.innerHTML = `
    <h2><span data-i18n="Swap">Swap</span> ${esc(k.name)}</h2>
    <div class="small muted" data-style="margin-bottom:6px">${badge(k.status?.state, k.id)} ${checking.has(k.id) ? '' : esc(statusText(k.status?.message))}</div>
    <p class="small swap-context">${esc(tr('Only the key value changes. Your name, tags and routing settings stay in place.'))}</p>
    <ol class="steps">
      <li>${k.keyPage ? `${esc(tr("The API key page for {provider} is open in your browser.").replace('{provider}', () => provName(k.provider)))} <a href="#" data-open="${esc(k.keyPage)}" data-i18n="Open it again ↗">Open it again ↗</a>`
        : `${esc(tr("No key page is known for this provider. Set one under Edit → Advanced."))}`}</li>
      <li>${esc(tr("Create a new key there and copy it. InfinityKeys picks it up from your clipboard automatically, or paste it below."))}</li>
      <li data-i18n="Save. The new key is fixed up, stored and health-checked right away.">Save. The new key is fixed up, stored and health-checked right away.</li>
    </ol>
    <label for="sSecret" data-i18n="New key">New key</label>
    <input type="password" id="sSecret" autocomplete="off" spellcheck="false" required placeholder="${esc(tr("Paste the new {provider} key").replace('{provider}', () => provShort(k.provider)))}">
    <div id="sFix" class="small"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="save" id="sSave" data-i18n="Save &amp; check">Save &amp; check</button></div>`;
  const input = $('#sSecret');
  const showFix = async (from) => {
    if (!input.value) { $('#sFix').innerHTML = ''; return; }
    const value = input.value;
    const n = await call('keys:normalize', value);
    if (!input.isConnected || !modal.open || input.value !== value) return;
    $('#sFix').innerHTML = `${from ? `<div class="fixline">✦ ${esc(tr("Picked up from your clipboard"))}</div>` : ''}${
      n.fixes.length ? `<div class="fixline">✦ ${esc(tr('Will fix:'))} ${n.fixes.map(f => esc(tr(f))).join(' · ')}</div>` : ''}${
      n.provider && n.provider !== k.provider ? `<div class="warnline">⚠ ${esc(tr('This looks like a {actual} key, not {expected}').replace('{actual}', () => provShort(n.provider)).replace('{expected}', () => provShort(k.provider)))}</div>` : ''}${
      n.warnings.map(w => `<div class="warnline">⚠ ${esc(tr(w))}</div>`).join('')}`;
  };
  input.addEventListener('input', () => showFix(false));
  const peek = async () => {
    if (!modal.open || input.value) return;
    const hit = await call('clipboard:peekKey', id).catch(() => null);
    if (hit && modal.open && input.isConnected && !input.value) { input.value = hit.value; showFix(true); $('#sSave').focus(); }
  };
  clearInterval(swapPoll);
  swapPoll = setInterval(peek, 1500);
  window.addEventListener('focus', peek);
  modal.showModal();
  input.focus();
  modal.onclose = async () => {
    clearInterval(swapPoll); window.removeEventListener('focus', peek);
    const value = input.value;
    input.value = '';
    if (modal.returnValue !== 'save' || !input.isConnected) return;
    const r = await safely(() => call('keys:replace', id, value));
    toast(r.status.state === 'valid' ? trf('✓ {name} swapped. New key works.', { name: k.name }) : trf('New key saved but it is {state}: {message}', { state: oneKeyState(r.status.state), message: tr(r.status.message) }));
    refresh();
  };
}

// ---------------------------------------------------------------- import
let imp = null;

function importModal() {
  imp = null;
  modal.classList.add('wide');
  modalForm.innerHTML = `
    <h2>${esc(tr('Import keys from files'))}</h2>
    <p class="small muted">${trb("Drop any file that has keys in it: **PDF**, **Word**, **Excel**, **PowerPoint**, OpenDocument, RTF, **screenshots and photos** (read on-device with Apple's text recognition), zip archives, `.env`, JSON, YAML, CSV, shell scripts or plain notes. InfinityKeys finds the API keys, identifies each provider and fixes broken formatting. Spreadsheet password columns are never imported. Nothing is saved until you click Import.")}</p>
    <div id="drop" class="drop" role="button" tabindex="0">${ikMark('ik-mark ik-mark-sm')}<b>${esc(tr('Drop files here'))}</b><span class="small muted">${esc(tr('or click to choose · up to 25 MB each'))}</span>
      <input type="file" id="fileInput" multiple hidden></div>
    <div id="impResult"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Close">Close</button></div>`;
  const drop = $('#drop'); const input = $('#fileInput');
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => handleFiles([...input.files]));
  if (!modal.open) modal.showModal();
  modal.onclose = () => { imp = null; };
}

async function handleFiles(files) {
  if (!files.length) return;
  if (!modal.open || !$('#drop')) importModal();
  const out = $('#impResult');
  const ocrLikely = files.some(f => /^image\//.test(f.type) || /\.pdf$/i.test(f.name));
  out.innerHTML = `<div class="muted small" data-style="margin-top:12px">${esc(trf('Scanning files: {n}…', { n: files.length }))}${ocrLikely ? ` ${esc(tr('Reading images and scans can take a few seconds.'))}` : ''}</div>`;
  const payload = []; const tooBig = [];
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) { tooBig.push({ skipped: true, file: f.name, reason: 'File is larger than 25 MB' }); continue; }
    payload.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  if (!out.isConnected || !modal.open) return;
  const result = payload.length ? await safely(() => call('import:scan', payload)) : { scanId: null, candidates: [] };
  if (!out.isConnected || !modal.open || !result) return;
  imp = result;
  imp.candidates.push(...tooBig);
  renderImport();
}

function renderImport() {
  const out = $('#impResult'); if (!out || !imp) return;
  const rows = imp.candidates.filter(c => !c.skipped);
  const skipped = imp.candidates.filter(c => c.skipped);
  if (!rows.length) { out.innerHTML = `<div class="empty">${esc(tr('No API keys found in those files.'))}${skipped.map(s => `<div class="small">${esc(s.file)}${tr(': ')}${esc(tr(s.reason))}</div>`).join('')}</div>`; return; }
  const opts = (sel) => providersAZ().map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(tr(p.name))}</option>`).join('');
  const nSel = rows.filter(r => r.selected).length;
  const clouds = rows.filter(r => r.kind === 'cloud');
  const oauths = rows.filter(r => r.kind === 'oauth');
  out.innerHTML = `
    <div class="imp-summary" role="status">${[trb('Keys: **{n}**', { n: rows.length - clouds.length - oauths.length }), clouds.length && trb('Cloud credentials: **{n}**', { n: clouds.length }), oauths.length && trb('Tokens: **{n}** (kept in the Tokens tab, never in the chain)', { n: oauths.length }),
      trb('Repaired: **{n}**', { n: rows.filter(r => r.fixes.length).length }), trb('Already stored: **{n}**', { n: rows.filter(r => r.duplicateOf).length }), trb('Placeholders: **{n}**', { n: rows.filter(r => r.placeholder).length })].filter(Boolean).join(' · ')}</div>
    ${skipped.map(s => `<div class="warnline small">⚠ ${esc(trf('Skipped {file}', { file: s.file }))}${tr(': ')}${esc(tr(s.reason))}</div>`).join('')}
    <div class="imp-list">${rows.map(c => c.kind === 'oauth' ? `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="${esc(tr("Import {name}").replace('{name}', () => c.name))}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" aria-label="${esc(tr('Name'))}" class="imp-name"><span class="tag">${esc(tr('Token'))} · ${esc(tr(c.providerName))}</span></div>
          <div class="row small"><span class="mono">${esc(c.masked)}</span><span class="tag">${esc(tr(c.oauthField === 'refreshToken' ? 'refresh token' : 'access token'))}</span>
            <span class="tag">${esc(c.source.file)}:${esc(c.source.line)}</span>
            ${c.duplicateOf ? `<span class="badge s-unchecked">${esc(trf('already stored as {name}', { name: c.duplicateOf }))}</span>` : ''}</div>
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" aria-label="${esc(tr('Notes'))}" placeholder="${esc(tr("Notes (optional)"))}" class="imp-notes">
        </div>
      </div>` : c.kind === 'cloud' ? `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="${esc(tr("Import {name}").replace('{name}', () => c.name))}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" aria-label="${esc(tr('Name'))}" class="imp-name"><span class="tag">${esc(tr('cloud credential'))} · ${esc(tr(c.providerName))}</span></div>
          <div class="small">${Object.entries(c.fields || {}).map(([, f]) => `<div><span class="muted">${esc(tr(f.label))}${tr(': ')}</span><span class="mono">${esc(f.value)}</span> <span class="muted">(${esc(f.from || tr('derived'))})</span></div>`).join('')}</div>
          ${c.duplicateOf ? `<span class="badge s-unchecked">${esc(trf('already stored as {name}', { name: c.duplicateOf }))}</span>` : ''}
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" aria-label="${esc(tr('Notes'))}" placeholder="${esc(tr("Notes (optional)"))}" class="imp-notes">
        </div>
      </div>` : `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="${esc(tr("Import {name}").replace('{name}', () => c.name))}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" aria-label="${esc(tr('Name'))}" class="imp-name">
            <select data-imp-prov="${c.id}" aria-label="${esc(tr('Provider'))}">${opts(c.provider)}</select></div>
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" aria-label="${esc(tr('Notes'))}" placeholder="${esc(tr("Notes — e.g. used for n8n"))}" class="imp-notes">
          <div class="row small"><span class="mono">${esc(c.masked)}</span>
            <span class="tag">${c.source.kind && c.source.kind !== 'text' ? `${esc(c.source.kind)} · ` : ''}${esc(c.source.file)}:${esc(c.source.line)}</span>
            ${c.confidence === 'high' ? `<span class="tag">${esc(tr('matched key format'))}</span>` : `<span class="tag">${esc(tr('identified from its label'))}</span>`}
            ${c.duplicateOf ? `<span class="badge s-unchecked">${esc(trf('already stored as {name}', { name: c.duplicateOf }))}</span>` : ''}</div>
          ${c.fixes.length ? `<div class="fixline small">✦ ${esc(trf('Fixed: {fixes}', { fixes: c.fixes.map(tr).join(' · ') }))}</div>` : ''}
          ${c.warnings.map(w => `<div class="warnline small">⚠ ${esc(tr(w))}</div>`).join('')}
        </div>
      </div>`).join('')}</div>
    <div class="row" data-style="margin-top:14px">${canAppendPrimary() ? `<label class="check grow" data-style="margin:0"><input type="checkbox" id="impChain" checked> ${esc(tr('Add chain-ready keys to the universal-key fallback chain'))}</label>` : '<span class="grow"></span>'}
      <button type="button" class="btn primary" data-act="impCommit" ${nSel ? '' : 'disabled'}>${esc(trf('Import ({n})', { n: nSel }))}</button></div>`;
}

// ---------------------------------------------------------------- events
document.addEventListener('click', async (e) => {
  const navBtn = e.target.closest('#nav button, .nav-bottom button[data-view]');
  if (navBtn) {
    view = navBtn.dataset.view === 'activity' ? lastActivity : navBtn.dataset.view;
    if (ACTIVITY_VIEWS.includes(view)) lastActivity = view;
    render();
    // Reset the content scroller only on an explicit sidebar navigation, not on refresh.
    main.scrollTop = 0;
    return;
  }
  const go = e.target.closest('[data-goto]');
  if (go) {
    if (view === 'home' && go.dataset.goto === 'universal') ukSlot = 1;
    if (go.dataset.workspace) workspace.selectTab(go.dataset.workspace);
    view = go.dataset.goto;
    if (ACTIVITY_VIEWS.includes(view)) lastActivity = view;
    render();
    // Another page starts at its top, with the keyboard on it. Local Models scrolls to its own section, and a tab keeps the keyboard.
    if (go.dataset.goto !== 'localmodels') {
      main.scrollTop = 0;
      if (go.getAttribute('role') !== 'tab') main.focus({ preventScroll: true });
    }
    return;
  }
  const open = e.target.closest('[data-open]'); if (open) { e.preventDefault(); safely(() => call('open:external', open.dataset.open)); return; }
  const cp = e.target.closest('[data-copy]'); if (cp) { e.preventDefault(); await safely(() => call('clipboard:write', cp.dataset.copy), 'Copied'); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.dataset.id; const i = Number(b.dataset.i);
  switch (b.dataset.act) {
    case 'provModels':
    case 'provModelsRefresh': {
      const provId = b.dataset.provider, keyId = b.dataset.keyId;
      if (!provId || !keyId) return;
      const refreshNow = b.dataset.act === 'provModelsRefresh';
      const cur = provModels.get(provId) || { keyId, loading: false, expanded: false, error: '', models: [], filter: '', fetchedAt: 0 };
      if (!refreshNow && cur.expanded) { cur.expanded = false; provModels.set(provId, cur); render(); return; }
      cur.expanded = true;
      cur.keyId = keyId;
      if (!refreshNow && cur.models.length && !cur.error) { provModels.set(provId, cur); render(); return; }
      if (cur.loading) return;
      cur.loading = true; cur.error = '';
      provModels.set(provId, cur); render();
      try {
        cur.models = await call('models:list', keyId, true);
        cur.fetchedAt = Date.now();
      } catch (err) {
        cur.error = err?.message || 'Could not load models from this provider.';
      } finally {
        cur.loading = false;
        provModels.set(provId, cur);
        if (view === 'providers') render();
      }
      return;
    }
    case 'loadFreeModels': {
      const jump = b.dataset.jump;
      if (freeModelCatalog.loading) return;
      freeModelCatalog.loading = true; freeModelCatalog.error = ''; render();
      try { freeModelCatalog.models = await call('models:openrouterFree'); freeModelCatalog.loaded = true; freeModelCatalog.fetchedAt = Date.now(); }
      catch { freeModelCatalog.error = 'Could not load or verify OpenRouter’s public model catalog. Try again later.'; }
      finally {
        freeModelCatalog.loading = false;
        if (view === 'providers') {
          render();
          if (jump) document.getElementById(jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
      return;
    }
    case 'add': return keyModal({ category: b.dataset.category || '' });
    case 'import': return importModal();
    case 'paste': return pasteModal();
    case 'pasteScan': return scanPasted();
    case 'pasteClip': {   // the main process reads the clipboard and returns a masked scan; the page never sees the raw text
      const out = $('#impResult'); if (out) out.innerHTML = `<div class="muted small" data-style="margin-top:12px">${esc(tr('Scanning the clipboard…'))}</div>`;
      const r = await safely(() => call('clipboard:scanPaste')).catch(() => null);
      if (r && out?.isConnected && modal.open) { imp = r; renderImport(); }
      return;
    }
    case 'cloudAdd': return cloudModal();
    case 'cloudAddFor': return cloudModal(null, b.dataset.cloud);
    case 'cloudEdit': return cloudModal(id);
    case 'cloudDelete': if (!confirm(tr('Delete this cloud credential from the vault? It cannot be undone.'))) return; await safely(() => call('cloud:remove', id), 'Credential deleted'); return loadCloud();
    case 'moveTokens': {
      e.preventDefault?.();
      const ids = String(b.dataset.ids || '').split(',').filter(Boolean);
      const r = await safely(() => call('keys:moveToTokens', ids)).catch(() => null);
      if (!r) return refresh();
      toast(r.moved.length ? trf('Moved to Tokens: {n}', { n: r.moved.length }) + (r.skipped.length ? ` · ${trf('Left as they were: {n} ({why})', { n: r.skipped.length, why: tr(r.skipped[0].why) })}` : '') : trf('Nothing moved: {why}', { why: tr(r.skipped[0]?.why || 'not found') }));
      return refresh();
    }
    case 'oauthAdd': return oauthModal();
    case 'oauthFromKey': e.preventDefault?.(); return oauthModal(null, { provider: b.dataset.provider, name: b.dataset.name });
    case 'oauthEdit': return oauthModal(id);
    case 'oauthDelete': if (!confirm(tr('Delete this OAuth token from the vault? It cannot be undone.'))) return; await safely(() => call('oauth:remove', id), 'Token deleted'); return refresh();
    case 'oauthCopyField': return safely(() => call('oauth:copyField', id, b.dataset.field), 'Copied');
    case 'cloudCopyField': return safely(() => call('cloud:copyField', id, b.dataset.field), 'Copied');
    case 'cloudCopySnippet': return safely(() => call('cloud:copySnippet', id, b.dataset.snippet), copiedText('Copied with real values'));
    case 'agentCopy': return safely(() => call('agents:copy', { id: b.dataset.agent, baseUrl: b.dataset.baseUrl }), 'Setup copied with the key filled in');
    case 'agentPick': return agentModal(b.dataset.client);
    case 'memberConnect': {
      const tool = $('#mbTool').value, limits = readLimits($('#memberConnectForm'), 'mb');
      const r = await safely(() => call('workflow:connect', { tool, name: $('#mbName').value.trim(), limits })).catch(() => null);
      if (!r) return loadTeam();
      workflowSays[r.id] = workflowResult(r.test.status); $('#mbName').value = '';
      return loadTeam(`[data-workflow="${CSS.escape(r.id)}"] .wf-actions button`);
    }
    case 'memberLimits': {
      const m = [...(memberData?.agents || []), ...(memberData?.people || [])].find(x => x.keyId === id); if (!m) return loadTeam();
      const limits = await limitsDialog(m); if (!limits) return;
      await safely(() => call('members:limits', { keyId: id, limits }), 'Limits saved').catch(() => null);
      return loadTeam(`[data-act="memberLimits"][data-id="${CSS.escape(id)}"]`);
    }
    case 'memberRevoke': if (!await confirmModal({ title: tr('Revoke unique key?'), body: tr('Any agent using it stops working right away.'), confirmLabel: tr('Revoke'), danger: true })) return;
      await safely(() => call('scoped:revoke', id), tr('Key revoked')).catch(() => null); return loadTeam();
    case 'wfConnect': return connectWorkflow(id, false);
    case 'wfReplace': return connectWorkflow(id, true);
    case 'wfCopy': { const ok = await safely(() => call('workflow:copy', { id, part: 'secret' }), 'Copied. Paste it into your tool now.').catch(() => null); if (ok) workflowSays[id] = ''; return reloadConnections(`[data-workflow="${CSS.escape(id)}"] .wf-actions button`); }
    case 'wfAddress': return safely(() => call('workflow:copy', { id, part: 'address' }), 'Address copied');
    case 'wfTest': { const r = await safely(() => call('workflow:test', { id })).catch(() => null); if (r) workflowSays[id] = workflowResult(r.status); return reloadConnections(`[data-act="wfTest"][data-id="${CSS.escape(id)}"]`); }
    case 'wfCheck': { const r = await safely(() => call('workflow:status', { id })).catch(() => null); if (r) workflowSays[id] = r.state === 'waiting' ? tr('No request yet. Run your tool once, then check again.') : r.lastRequest ? `${tr('Last request')}${tr(': ')}${tr(r.lastRequest.ok ? 'answered' : 'failed')}${r.lastRequest.status ? ` (${r.lastRequest.status})` : ''}` : ''; return reloadConnections(`[data-act="wfCheck"][data-id="${CSS.escape(id)}"]`); }
    case 'wfRevoke': if (!await confirmModal({ title: 'Revoke this key?', body: esc(tr('Your tool stops working with InfinityKeys until you connect it again.')), confirmLabel: 'Revoke', danger: true })) return; delete workflowSays[id]; await safely(() => call('workflow:revoke', { id }), 'Key revoked').catch(() => null); return reloadConnections(`[data-workflow="${CSS.escape(id)}"] .wf-actions button`);
    case 'agentDisconnect': await call('agents:disconnect', b.dataset.session); if (modal.open) modal.close(); return loadAgents();
    case 'agentCopyPrepared': return safely(() => call('agents:copyPrepared', b.dataset.session), tr('Setup copied'));
    case 'agentTestModels': {
      const epoch = sessionEpoch, keyId = agentTestKey;
      const models = await call('models:list', keyId, true);
      if (!sessionActive(epoch) || agentTestKey !== keyId || view !== 'agents') return;
      modalForm.innerHTML = `<h2>${esc(tr('Choose model'))}</h2><select id="agentTestModelPick" aria-label="${esc(tr('Model'))}">${groupModels(models).map(g => `<optgroup label="${esc(tr(g.label))}">${g.models.map(m => `<option value="${esc(m.id)}">${esc(m.id)}</option>`).join('')}</optgroup>`).join('')}</select><div class="foot"><button class="btn" value="cancel">${esc(tr('Cancel'))}</button><button class="btn primary" value="save">${esc(tr('Save'))}</button></div>`;
      modal.showModal(); modal.onclose = () => { if (modal.returnValue === 'save') { agentTestModel = $('#agentTestModelPick').value; agentTestResult = null; loadAgents(); } };
      return;
    }
    case 'agentTestPrompt': {
      if (agentTestBusy) return;
      const keyId = agentTestKey, model = agentTestModel, profile = state?.profile?.id, epoch = sessionEpoch;
      const key = state.keys.find(k => k.id === keyId);
      if (!key || key.status?.state !== 'valid' || !model.trim()) return;
      if (!await reviewTest([{ id: keyId, model }]) || keyId !== agentTestKey || model !== agentTestModel) return;
      agentTestBusy = true; agentTestResult = null;
      let result;
      try {
        await loadAgents();
        if (!sessionActive(epoch)) return;
        result = await call('agents:testPrompt', { keyId, model });
      }
      catch (error) { result = { message: state?.locked || state?.sealed || /locked|sealed|passphrase/i.test(error.message || '') ? 'Unlock the vault and try again.' : 'The test could not run. Check the gateway and try again.' }; }
      finally {
        if (sessionActive(epoch)) {
          if (agentTestKey === keyId && agentTestModel === model && state?.profile?.id === profile && !state?.locked && !state?.sealed) agentTestResult = result;
          agentTestBusy = false; await loadAgents();
        }
      }
      return;
    }
    case 'mcpPick': return mcpModal(b.dataset.client);
    case 'localModelsRefresh': return loadLocalModels();
    case 'localCaption': return captionLocalModel(i);
    case 'localCaptionClear': localModels.caption = null; drawLocalModels(); return;
    case 'models': return pickModels(id, b);
    case 'chainModelSave': {
      const model = modalForm.querySelector('#chainModelChoice')?.value ?? '';
      await safely(() => call('chain:model', { keyId: id, model, slot: ukSlot }), tr('Model saved'));
      if (modal.open) modal.close('saved');
      return refresh();
    }
    case 'netCopy': return safely(() => call('network:copyKey'), 'Network access key copied');
    case 'netRotate': if (!confirm(tr('Rotate the network access key? Agents on other machines need the new one.'))) return; await safely(() => call('network:rotateKey'), 'Network key rotated'); return loadNetwork();
    case 'netPass': { const v = $('#netPass').value; await safely(() => call('network:setPasscode', v), 'Remote passcode saved'); $('#netPass').value = ''; return loadNetwork(); }
    case 'netSave': {
      const hosts = [...document.querySelectorAll('[data-nethost]')].filter(x => x.checked).map(x => x.dataset.nethost);
      const enabled = $('#netOn').checked;
      if (enabled && !hosts.length) return toast('Pick at least one address to listen on');
      await safely(() => call('network:set', { enabled, hosts, remoteUi: $('#netUi').checked }), enabled ? 'Network access on' : 'Network access off');
      agentBase = null; return refresh();
    }
    case 'ukJump': {
      const target = document.getElementById(b.dataset.target);
      if (!target) return;
      if (target.tagName === 'DETAILS') target.open = true;
      target.scrollIntoView({ block: 'start' });
      if (view === 'settings') { settingsJump = { id: target.id, at: main.scrollTop }; markSettingsSection(); }
      const focus = target.querySelector(':scope > summary') || target;
      if (focus === target) focus.tabIndex = -1;
      focus.focus({ preventScroll: true });
      return;
    }
        case 'palKey': {
      const key = state.keys.find(k => k.id === id); if (!key) return;
      const cat = vaultCategory(key, providerCatOfKey(key));
      if (cat === 'providers' || cat === 'tokens') { view = cat; render(); main.scrollTop = 0; return; }
      vaultCategoryFilter = cat; vaultStateFilter = 'all'; vaultQuery = ''; view = 'vault';
      render(); main.scrollTop = 0;
      pickVaultKey(id, { open: true });
      document.getElementById(`vk-${id}`)?.scrollIntoView({ block: 'nearest' });
      if (!vaultNarrow()) document.getElementById(`vk-${id}`)?.focus({ preventScroll: true });
      return;
    }
    case 'vaultPick': return pickVaultKey(id, { open: true });
    case 'vaultClose':
    case 'vaultBack': return closeVaultDetail();
    case 'rpSource': if (perf) { perf.source = b.dataset.source; drawPerf(); } return;
    case 'rpTest': return testResponseSpeed();
    case 'rpCancel': if (perf) await safely(() => call('performance:cancel', { keyId: perf.keyId, model: pickModel(perf.data, perf.model) })); return;
    case 'vaultResetStatus': vaultStateFilter = 'all'; render(); $('#vaultStatus')?.focus(); return;
    case 'vaultClear': {
      vaultQuery = ''; vaultStateFilter = 'all'; render();
      $('#vaultQ')?.focus();
      return;
    }
    case 'reviewIssues': {
      // Go to the first issue that is on the page: a key to swap, otherwise the reminders and checks.
      const target = $('#vaultIssues') || $('#vaultOther');
      if (!target) return;
      if (target.id === 'vaultOther') { target.open = true; vaultOpen.other = true; }
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.effects === 'off' ? 'auto' : 'smooth' });
      (target.querySelector('button, a[href], summary') || target).focus({ preventScroll: true });
      return;
    }
    case 'lockNow': await call('lock:now'); return refresh();
    case 'togglePw': { const f = document.getElementById(b.dataset.for); if (!f) return; const show = f.type === 'password'; f.spellcheck = false; f.type = show ? 'text' : 'password'; b.dataset.i18n = show ? 'Hide' : 'Show'; b.textContent = tr(b.dataset.i18n); b.setAttribute('aria-pressed', String(show)); b.dataset.i18nTitle = show ? 'Hide what you typed' : 'Show what you typed'; b.title = tr(b.dataset.i18nTitle); f.focus(); return; }
    case 'appPassSet': { const v = $('#appPass').value; await safely(() => call('security:setAppPasscode', v), 'App passcode saved').catch(() => {}); return refresh(); }
    case 'appPassClear': if (!confirm(tr('Remove the app passcode?'))) return; await safely(() => call('security:clearAppPasscode'), 'App passcode removed').catch(() => {}); return refresh();
    case 'unlock': await safely(() => call('lock:unlock', b.dataset.method)); return refresh();
    case 'removeAll': return removeAllModal();
    case 'vaultUnlock': {
      const v = $('#vaultPass').value; if (!v) { $('#vaultPass').focus(); return; }
      await safely(() => call('vault:unlock', v)).catch(() => { const i = $('#vaultPass'); if (i) { i.value = ''; i.focus(); } });
      return refresh();
    }
    case 'vpOn': {
      const p = $('#vpNew').value; const p2 = $('#vpNew2').value;
      if (p.length < 10) return toast('Use a passphrase of at least 10 characters');
      if (p !== p2) return toast('The two passphrases don\'t match');
      if (!confirm(tr('Turn on the vault passphrase?\n\nMake a recovery backup first (Settings → Recovery Backup). If you forget this passphrase, your keys can only be restored from a backup.'))) return;
      await safely(() => call('security:enablePassphrase', p), 'Vault passphrase is on').catch(() => {});
      return refresh();
    }
    case 'vpChange': {
      const o = $('#vpOld').value; const n = $('#vpNew').value;
      if (!o || n.length < 10) return toast('Enter the current passphrase and a new one of 10+ characters');
      await safely(() => call('security:changePassphrase', { oldPassphrase: o, newPassphrase: n }), 'Passphrase changed').catch(() => {});
      return refresh();
    }
    case 'vpOff': {
      const o = $('#vpOld').value; if (!o) return toast('Enter the current passphrase to turn it off');
      if (!confirm(tr('Turning off the passphrase stores the vault key unencrypted, readable by any process running as you. Turn it off?'))) return;
      await safely(() => call('security:disablePassphrase', o), 'Vault passphrase is off').catch(() => {});
      return refresh();
    }
    case 'profSwitch': return switchProfile(b.dataset.id);
    case 'profDelete': return deleteProfileFlow(b.dataset.id);
    case 'profRename': {
      const p = state.profiles.find(x => x.id === b.dataset.id); if (!p) return;
      const v = await askText({ title: 'Rename profile', value: p.name, placeholder: 'Profile name' }); if (!v) return;
      await safely(() => call('profiles:rename', p.id, v.text), 'Profile renamed').catch(() => {}); return refresh();
    }
    case 'profCreate': {
      const name = $('#profNew').value.trim(); if (!name) { $('#profNew').focus(); return; }
      await safely(() => call('profiles:create', { name, switchTo: $('#profNewSwitch').checked }), $('#profNewSwitch').checked ? 'Profile created. Unlock it to continue.' : 'Profile created').catch(() => {});
      return refresh();
    }
    case 'saveSecurity': await safely(() => call('settings:upgrade', { autoLockMin: Number($('#setLock').value), ...($('#setTouch') ? { touchId: $('#setTouch').checked } : {}), ...($('#setHello') && !$('#setHello').disabled ? { windowsHello: $('#setHello').checked } : {}), clipboardWatch: $('#setClip').checked, clipboardClearSec: Number($('#setClipClear')?.value), ...($('#setHook')?.value ? { webhookUrl: $('#setHook').value } : {}) }), 'Security settings saved'); return refresh();
    case 'hookRemove': await safely(() => call('settings:upgrade', { webhookUrl: '' }), 'Alert webhook removed'); return refresh();
    case 'backupOpen':
      view = 'settings'; render();
      $('#recoveryBackup')?.scrollIntoView({ block: 'start' });
      $('#bkPass')?.focus();
      return;
    case 'backupCreate': {
      const p = $('#bkPass').value;
      const r = await safely(() => call('backup:create', p, locale)).catch(() => null); if (!r) return;
      if ($('#bkPass')) $('#bkPass').value = ''; return toast(savedCounts('Backup saved.', r));
    }
    case 'backupRestore': {
      const p = $('#bkPass').value; const mode = $('#bkMode').value;
      if (mode === 'replace' && !confirm(tr('Replace everything in this vault with the backup?'))) return;
      const r = await safely(() => call('backup:restore', { passphrase: p, mode }, locale)).catch(() => null); if (!r) return;
      if ($('#bkPass')) $('#bkPass').value = '';
      if (mode === 'recover') view = 'vault';
      toast(savedCounts('Restored.', r)); return refresh();
    }
    case 'exportEnc': {
      const p = $('#exPass').value; const p2 = $('#exPass2').value;
      if (p.length < 10) return toast('Use an export password of at least 10 characters');
      if (p !== p2) return toast('The two passwords don\'t match');
      const r = await safely(() => call('export:keys', { format: 'encrypted', password: p }, locale)); if (!r) return;
      $('#exPass').value = ''; $('#exPass2').value = '';
      return toast(savedCounts('Encrypted export saved.', r));
    }
    case 'exportPlain': return plainExportModal($('#exPlainFmt').value);
    case 'exportRegister': {
      const r = await safely(() => call('register:export', locale)); if (!r) return;
      return toast(savedCounts('Key register saved (no secrets).', { keys: r.keys }));
    }
    case 'importExport': {
      const p = $('#imPass').value;
      const r = await safely(() => call('export:import', { password: p }, locale)); if (!r) return;
      $('#imPass').value = ''; toast(savedCounts('Import complete.', { keys: r.added, inVault: r.skipped, credentials: r.credentials || undefined })); return refresh();
    }
    case 'hookInstall': { const f = await safely(() => call('hooks:install', locale)); if (f) toast(trf('Hook installed: {file}', { file: f })); return; }

    case 'swap': return swapModal(id);
    case 'copyMigrateCmd': await safely(() => call('migration:copyCommand', b.dataset.tool), tr('Command copied')); return;
    case 'createWriteGrant': {
      const agent = $('#wgAgent')?.value.trim() || '';
      const action = $('#wgAction')?.value || '';
      const days = Number($('#wgDays')?.value) || 0;
      const note = $('#wgNote')?.value.trim() || '';
      const expiresAt = new Date(Date.now() + Number(days) * 86_400_000).toISOString();
      await safely(() => call('writeGrants:create', { agent, action, expiresAt, note }), tr('Scoped write grant added'));
      try { writeGrants = await call('writeGrants:list'); } catch { writeGrants = []; }
      return render();
    }
    case 'revokeWriteGrant':
      await safely(() => call('writeGrants:revoke', b.dataset.id), tr('Write grant revoked'));
      try { writeGrants = await call('writeGrants:list'); } catch { writeGrants = []; }
      return render();
    case 'impCommit': {
      const items = imp.candidates.filter(c => !c.skipped && c.selected).map(c => ({ id: c.id, name: c.name, provider: c.provider, notes: c.notes || '' }));
      if (!items.length) return toast('Select at least one item');
      const r = await safely(() => call('import:commit', { scanId: imp.scanId, items, addToChain: canAppendPrimary() && !!$('#impChain')?.checked }));
      modal.close('done');
      toast(`${savedCounts('Import complete.', { items: r.added, skipped: r.errors.length })} ${tr('Checking health…')}`);
      if (r.errors.length) console.warn(r.errors);
      view = 'vault'; return refresh();
    }
    case 'insert': return keyModal({ provider: b.dataset.provider });
    case 'edit': return keyModal({ key: state.keys.find(k => k.id === id) });
    case 'serverLink': return serverLinkModal(state.keys.find(k => k.id === id));
    case 'serverStart': {
      const k = state.keys.find(x => x.id === id);
      const warned = /website/.test(k.server?.message || '');
      if (warned && !await confirmModal({ title: 'Start another server?', body: esc(tr(k.server.message)), confirmLabel: 'Start', danger: true })) return;
      await safely(() => call('servers:start', id, warned), 'Starting the server'); return refresh();
    }
    case 'serverStop': {
      const k = state.keys.find(x => x.id === id);
      const busy = await call('servers:busy', id).catch(() => false);
      const date = k.server.snapshotAt ? new Date(k.server.snapshotAt).toLocaleString() : tr('an unknown date');
      const body = k.server.host === 'runpod' ? esc(tr('The pod stops. Its disk still bills.'))
        : esc(`${tr('This deletes the instance. Anything changed since the snapshot is lost. Snapshot from')} ${date}.`);
      if (!await confirmModal({ title: 'Stop this server?', body: body + (busy ? `<br>${esc(tr('A reply is in progress.'))}` : ''), confirmLabel: 'Stop', danger: true })) return;
      await safely(() => call('servers:stop', id), 'Stopping the server'); return refresh();
    }
    case 'serverSnapshot': {
      if (!await confirmModal({ title: 'Save a snapshot?', body: esc(tr('Each snapshot bills monthly until you delete it on the Thunder website.')), confirmLabel: 'Save snapshot' })) return;
      await safely(() => call('servers:snapshot', id), 'Saving a snapshot'); return refresh();
    }
    case 'serverUnlink': {
      if (!await confirmModal({ title: 'Unlink this server?', body: esc(tr('Unlinking does not stop the server. If it is running, it keeps billing.')), confirmLabel: 'Unlink' })) return;
      await safely(() => call('servers:unlink', id), 'Server unlinked'); return refresh();
    }
    case 'confirmKeyDest': await safely(() => call('keys:confirmDestination', b.dataset.id), tr('Key destination confirmed')); return refresh();
    case 'check': {
      b.disabled = true; b.textContent = tr('Checking…');
      try { toast(checkSummary([await call('keys:check', id)])); } catch (err) { toast(err.message); }
      return refresh();   // always refresh, so the button never stays stuck on "Checking…"
    }
    case 'checkAll': {
      b.disabled = true; b.textContent = tr('Checking…');
      try { toast(checkSummary(await call('keys:checkAll'))); } catch (err) { toast(err.message); }
      return refresh();
    }
    case 'reveal': {
      const cell = document.querySelector(`[data-secret="${CSS.escape(id)}"]`);
      if (!cell) return;
      if (b.dataset.shown) { cell.textContent = state.keys.find(k => k.id === id).masked; delete b.dataset.shown; b.textContent = tr('Show'); return; }
      const secret = await call('keys:reveal', id);
      if (!cell.isConnected || !state || state.locked || state.sealed) return;   // another key, page or lock screen by now
      cell.textContent = secret; b.dataset.shown = '1'; b.textContent = tr('Hide');
      setTimeout(() => { if (b.isConnected && b.dataset.shown) b.click(); }, 15000); return;
    }
    case 'copy': return safely(() => call('keys:copy', id), copiedText('Copied'));
    case 'verClear': {
      if (!confirm(tr('Delete every earlier version of this key from the vault? This cannot be undone. Old backups and safety copies still hold them.'))) return;
      await safely(() => call('keys:clearHistory', id), 'Earlier versions deleted');
      if (modal.open) modal.close('cancel');
      return refresh();
    }
    case 'verRestore': {
      if (!confirm(tr('Put this earlier secret back? The current secret is archived first, so you can restore it again.'))) return;
      await safely(() => call('keys:restore', id, b.dataset.at), 'Earlier secret restored');
      if (modal.open) modal.close('cancel');
      return refresh();
    }
    case 'delete': {
      const k = state.keys.find(x => x.id === id);
      if (!confirm(tr("Delete \"{name}\"? This removes it from the vault and the fallback chain. It cannot be undone.").replace('{name}', () => k.name))) return;
      await safely(() => call('keys:remove', id), 'Key deleted'); return refresh();
    }
    case 'hostedCatalog': {
      const out = $('#hostedCatalogResults'); if (!out || b.disabled) return;
      b.disabled = true;
      out.textContent = tr('Checking public catalogs…');
      try {
        const catalog = await call('hosted:catalog');
        if (!out.isConnected) return;
        out.innerHTML = '<p class="small muted">' + esc(tr('Prices are listed as $0. These models are not enabled for routing. No keys or prompts were sent.')) + '</p>' +
          catalog.map(({ provider, catalogPricingVerified, models }) => {
            const label = provider === 'nous' ? 'Nous Portal' : 'OpenRouter';
            const note = !catalogPricingVerified ? 'Could not verify catalog pricing.' :
              models.length ? (provider === 'nous' ? 'A no-spend limit on Nous API credits could not be verified.' : 'A no-spend policy including BYOK could not be verified.') :
              'No exact free text models found.';
            return '<div class="small"><b>' + esc(label) + '</b> · ' + esc(tr(note)) + '</div>' +
              (catalogPricingVerified && models.length ? '<div class="row">' + models.map(id => '<span class="tag mono">' + esc(id) + '</span>').join('') + '</div>' : '');
          }).join('');
      } catch { if (out.isConnected) out.textContent = tr('Could not verify catalog pricing.'); }
      finally { b.disabled = false; }
      return;
    }
    case 'chainPick': return chainPickModal();
    case 'chainSetup': return chainSetupModal();
    case 'ukGoal': if (ukDraft && !ukDraft.testing && !ukDraft.saving) { ukDraft.mode = b.dataset.mode; rankUkDraft(); drawUkDraft(`[data-act="ukGoal"][data-mode="${b.dataset.mode}"]`); } return;
    case 'ukReviewTest': return testChainKeys(ukDraft, true);
    case 'ukSaveDraft': return saveUkDraft();
    case 'ukCancelDraft': ukDraft = null; return loadUkDraft();
    case 'ukManual': return chainSetupModal(ukDraft);
    case 'ukSavedChain': { const target = $('#ukManualCurrent'); if (target) { target.scrollIntoView({block:'start'}); target.querySelector('[data-act="chainPick"]')?.focus({preventScroll:true}); } return; }
    case 'ukRetry': ukDraft = null; return loadUkDraft();
    case 'chainSetupMode': return orderChainSetup(b.dataset.mode, `[data-mode="${b.dataset.mode}"]`);
    case 'chainSetupTest': return testChainKeys();
    case 'resReset': await safely(() => call('gateway:resetResilience', {}), 'Provider health reset'); return loadResilience();
    case 'resResetCircuit': await safely(() => call('gateway:resetResilience', { circuit: id }), 'Provider reset'); return loadResilience();
    case 'resResetLock': await safely(() => call('gateway:resetResilience', { keyId: id, model: b.dataset.model }), 'Model unlocked'); return loadResilience();
    case 'comboNew': return comboModal();
    case 'comboEdit': return comboModal(comboCache.combos[i]);
    case 'comboDelete': {
      const c = comboCache.combos[i]; if (!c) return;
      if (!await confirmModal({ title: tr('Delete combo "%s"?').replace('%s', () => c.name), body: tr('Agents that send this name as the model will get an error from the provider instead.'), confirmLabel: tr('Delete'), danger: true })) return;
      await safely(() => call('combos:delete', c.name), tr('Combo deleted')); return loadCombos();
    }
    case 'comboAddTarget': case 'comboUp': case 'comboDown': case 'comboDel': {
      if (!comboDraft) return;
      comboSync(); const t = comboDraft.targets;
      if (b.dataset.act === 'comboAddTarget') t.push({ keyId: comboDraft.groups[0]?.keys[0]?.id || '', model: '', weight: 1 });
      if (b.dataset.act === 'comboUp' && i > 0) [t[i - 1], t[i]] = [t[i], t[i - 1]];
      if (b.dataset.act === 'comboDown' && i < t.length - 1) [t[i + 1], t[i]] = [t[i], t[i + 1]];
      if (b.dataset.act === 'comboDel') t.splice(i, 1);
      return renderComboModal();
    }
    case 'comboSave': {
      if (!comboDraft) return;
      comboSync();
      const { previousName, name, strategy, targets } = comboDraft;
      try { await call('combos:save', { previousName, combo: { name, strategy, targets } }); }
      catch (err) { return toast(err.message); }
      toast(tr('Combo %s saved').replace('%s', () => name.trim())); modal.close('saved'); return loadCombos();
    }
    case 'resetAppearance': return setAppearance({ theme: 'system', fontSize: 'm', radius: 'normal', effects: true, buttonColor: null, linkColor: null });
    case 'appSet': return setAppearance({ [b.dataset.key]: b.dataset.val });
    case 'chainPickAll': { modalForm.querySelectorAll(`[data-pick-prov="${CSS.escape(b.dataset.prov)}"]:not(:disabled)`).forEach(x => { x.checked = true; }); return updatePickCount(); }
    case 'chainPickGoAdd': if (modal.open) modal.close('cancel'); return keyModal();
    case 'chainPickGoPaste': if (modal.open) modal.close('cancel'); return pasteModal();
    case 'chainPrunedOk': await call('chain:dismissPruned'); return refresh();
    case 'chainRemove': await safely(() => call('chain:remove', { keyId: id, slot: ukSlot }), tr('Removed from the chain')); return refresh();
    case 'checkClient': {
      const out = $('#connectResult');
      if (!out || b.disabled) return;
      b.disabled = true; out.textContent = tr('Checking the local gateway…');
      try {
        const result = await call('gateway:checkClient', ukSlot);
        if (out.isConnected) out.textContent = tr(connectionResults[result.status] || connectionResults.unreachable);
      } catch {
        if (out.isConnected) out.textContent = tr('The check could not finish. Make sure this profile is unlocked and try again.');
      } finally { b.disabled = false; }
      return;
    }
    case 'ukMore': {
      const close = ukMore || ukNow().slot !== 1; ukMore = !close;
      if (close && ukSlot !== 1) { ukDraft = null; ukSlot = 1; }   // the saved keys and chains stay as they are
      render(); $('[data-act="ukMore"]')?.focus({ preventScroll: true }); return;
    }
    case 'ukSlot':
      if (b.closest('.uk-conn')) { $('#ukName')?.focus(); return; }
      ukDraft = null;
      ukSlot = i;
      render();
      document.querySelector('[data-act="ukSlot"][aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    case 'ukCopy': return safely(() => call('universal:copy', ukSlot), tr('Universal key copied'));
    case 'ukShow': {
      const cell = $('#ukey'), slot = ukSlot, epoch = sessionEpoch;
      const secret = await safely(() => call('universal:reveal', slot));
      if (!cell?.isConnected || slot !== ukSlot || !sessionActive(epoch)) return;
      cell.textContent = secret;
      setTimeout(() => { if (cell.isConnected && ukNow()) cell.textContent = ukNow().masked; }, 15000);
      return;
    }
    case 'ukRotate': if (!await confirmModal({ title: tr('Rotate universal key?'), body: tr('Agents using the old universal key will stop working until you update them.'), confirmLabel: tr('Rotate key'), danger: true })) return;
      await safely(() => call('settings:rotateUniversal', ukSlot), tr('Universal key rotated')); return refresh();
    case 'saveGuardrails': {
      const patch = Object.fromEntries(['secrets', 'pii', 'injection'].map(k => [k, $(`#guard-${k}`).value]));
      await safely(() => call('guardrails:set', patch), tr('Guardrails saved'));
      return refresh();
    }
    case 'gwRestart': await safely(() => call('gateway:restart'), 'Gateway restarted'); return refresh();
    case 'provUpdate': {
      const r = await safely(() => call('providers:update'));
      toast(r.updated ? trf('Provider list updated ({n})', { n: r.count }) : r.reason);
      providers = await call('providers:list');
      try { pendingFeed = await call('providers:pending'); } catch { pendingFeed = []; }
      return render();
    }
    case 'confirmFeed': {
      pendingFeed = await safely(() => call('providers:confirm', { id: b.dataset.id, pin: b.dataset.pin || '' }));
      providers = await call('providers:list'); return render();
    }
    case 'monitorRun': monitorLive = ''; b.disabled = true; b.textContent = tr('Running…');
      await safely(() => call('monitor:run')); monitorLive = ''; return refresh();
    case 'saveSettings': {
      const port = Number($('#setPort').value);
      if (!(port >= 1024 && port <= 65535)) return toast('Port must be 1024–65535');
      await safely(() => call('settings:update', { gatewayPort: port, checkIntervalMin: Number($('#setCheck').value),
        providersFeedUrl: $('#setFeed').value.trim(), ...($('#setAuto') ? { autoUpdate: $('#setAuto').checked } : {}), ...($('#setNotices') ? { updateNotices: $('#setNotices').checked } : {}), reminderLeadDays: Number($('#setLead').value) }), 'Settings saved');
      return refresh();
    }
    case 'markRotated': await safely(() => call('keys:update', id, { markRotated: true }), 'Marked as rotated'); return refresh();
    case 'saveCaps': {
      const perKey = {};
      for (const inp of document.querySelectorAll('[data-capkey]')) { (perKey[inp.dataset.capkey] ||= {})[inp.dataset.capfield] = Number(inp.value) || 0; }
      await safely(() => call('caps:set', { dailyUsd: $('#capDaily').value, monthlyUsd: $('#capMonthly').value, warnAtPct: $('#capWarn').value, action: $('#capAction').value, perKey }), tr('Caps saved'));
      return refresh();
    }
    case 'saveCache': await safely(() => call('cache:set', { enabled: $('#cacheOn').checked, ttlSeconds: $('#cacheTtl').value, maxMb: $('#cacheMax').value }), tr('Cache settings saved')); return loadSpend();
    case 'clearCache': if (!confirm(tr('Clear every cached response and reset the hit rate?'))) return; await safely(() => call('cache:clear'), tr('Cache cleared')); return loadSpend();
    case 'savePrices': {
      let po; try { po = JSON.parse($('#priceOverrides').value || '{}'); } catch { return toast(tr('Price overrides must be valid JSON')); }
      await safely(() => call('settings:update', { pricingOverrides: po }), tr('Prices saved')); return refresh();
    }
    case 'mintKey': {
      const profile = state.profile?.id;
      const label = $('#skLabel').value.trim(); if (!label) return toast(tr('Give the key a label'));
      const list = (v) => v.split(',').map(x => x.trim()).filter(Boolean);
      const exp = $('#skExpires').value;
      const r = await safely(() => call('scoped:create', { label, providers: list($('#skProviders').value), models: list($('#skModels').value),
        allowLocalWorkflows: $('#skLocalWorkflows').checked, tier: $('#skTier').value || null,
        budgetUsd: Number($('#skBudget').value) || 0, budgetPeriod: $('#skPeriod').value, expiresAt: exp ? new Date(exp + 'T23:59:59').toISOString() : null }));
      if (!state.locked && !state.sealed && state.profile?.id === profile) { mintedKey = { label: r.scoped.label, key: r.key }; render(); }
      return;
    }
    case 'mintDone': mintedKey = null; return render();
    case 'teamCreate': {
      const label = $('#tmName').value.trim(); if (!label) return toast('Give the member a name');
      const list = (v) => v.split(',').map(x => x.trim()).filter(Boolean);
      const exp = $('#tmExpires').value;
      const r = await safely(() => call('scoped:create', { kind: 'member', label, providers: list($('#tmProviders').value), models: list($('#tmModels').value),
        budgetUsd: Number($('#tmBudget').value) || 0, budgetPeriod: $('#tmPeriod').value, expiresAt: exp ? new Date(exp + 'T23:59:59').toISOString() : null }));
      const net = state.network || {};
      const remoteHost = (net.bound || []).find(h => !h.startsWith('127.') && h !== 'localhost');
      const baseUrl = `http://${remoteHost || '127.0.0.1'}:${state.gateway?.port || 8790}/v1`;
      mintedKey = { label: r.scoped.label, key: r.key, member: true, baseUrl }; return render();
    }
    case 'honeyAdd': {
      const label = $('#hLabel').value.trim(); if (!label) return toast('Give the honey token a label');
      const r = await safely(() => call('honey:add', { label, note: $('#hNote').value.trim() }), 'Honey token created');
      honeyMinted = { label: r.honey.label, token: r.token }; return loadHoney();
    }
    case 'honeyMintDone': honeyMinted = null; return loadHoney();
    case 'honeyRemove': if (!confirm(tr('Remove this honey token? It will no longer alert if someone uses it.'))) return;
      await safely(() => call('honey:remove', id), 'Honey token removed'); return loadHoney();
    case 'revokeMember': if (!await confirmModal({ title: 'Revoke member key?', body: tr('That person loses gateway access right away.'), confirmLabel: 'Revoke', danger: true })) return;
      await safely(() => call('scoped:revoke', id), 'Member revoked'); return loadTeam();
    case 'revokeScoped': if (!await confirmModal({ title: tr('Revoke unique key?'), body: tr('Any agent using it stops working right away.'), confirmLabel: tr('Revoke'), danger: true })) return;
      await safely(() => call('scoped:revoke', id), tr('Key revoked')); return loadScoped();
    case 'gotoNetwork': view = 'settings'; render(); $('#networkPanel')?.scrollIntoView({ block: 'start' }); return;
    case 'routeChooseModel': return chooseRouteModel(b);
    case 'routeRefreshModels': return refreshRouteModels(b.closest('.route-editor'));
    case 'routeAdd': case 'routeDel': case 'routeUp': case 'routeAuto': {
      const a = b.dataset.alias; const cur = (routeCache.find(r => r.alias === a)?.entries || []).map(e => ({ ...e }));
      if (b.dataset.act === 'routeAdd') {
        const selected = b.closest('.route-editor').querySelector('[data-route-prov]').selectedOptions[0];
        const model = b.closest('.route-editor').querySelector('[data-route-model]').value.trim();
        if (!selected) return;
        if (a === 'ik:uncensored' && !model) return toast('Enter the exact model ID.');
        cur.push({ provider: selected.dataset.provider || selected.value, model, ...(a === 'ik:uncensored' ? { keyId: selected.dataset.catalogKey } : {}) });
      }
      if (b.dataset.act === 'routeDel') cur.splice(i, 1);
      if (b.dataset.act === 'routeUp') [cur[i - 1], cur[i]] = [cur[i], cur[i - 1]];
      await safely(() => call('routes:set', { alias: a, entries: b.dataset.act === 'routeAuto' ? [] : cur }), trf('{alias} saved', { alias: a })); return loadRoutes();
    }
    case 'leakScan': {
      const roots = $('#leakRoots').value.split('\n').map(l => l.trim()).filter(Boolean)
        .map(l => (/\(dotfiles only\)$/.test(l) ? { path: l.replace(/\s*\(dotfiles only\)$/, ''), dotfilesOnly: true } : { path: l }));
      leak.roots = roots; leak.includeGit = $('#leakGit').checked; leak.includeICloud = $('#leakICloud').checked; leak.running = true; leak.failed = false; leak.selected = new Set(); render();
      try { leak.result = await call('leaks:scan', { roots, includeGitHistory: leak.includeGit, includeICloud: leak.includeICloud }); }
      catch (err) { leak.failed = true; leak.result = null; toast(err.message); }
      finally { leak.running = false; }
      if (view === 'leaks') render(); return;
    }
    case 'leakImport': {
      if (!confirm(tr("Import {n} key(s) into the vault? The files themselves won't be changed.").replace('{n}', leak.selected.size))) return;
      const r = await safely(() => call('leaks:import', { scanId: leak.result.scanId, ids: [...leak.selected], addToChain: false }));
      for (const f of leak.result.findings) if (leak.selected.has(f.id)) f.vaultKey = f.vaultKey || 'imported';
      leak.selected = new Set();
      toast(savedCounts('Import complete.', { keys: r.added, skipped: r.errors.length })); return refresh();
    }
    case 'leakReveal': return safely(() => call('leaks:reveal', b.dataset.file));
    case 'auditRefresh': return loadAudit();
    case 'diagRefresh': return loadDiagnostics();
    case 'updAction': {
      const mode = sidebarMode();
      if (mode === 'locked') return;
      if (mode === 'install') return safely(() => call('update:install'));
      if (mode === 'download' || mode === 'store') return safely(() => call('update:downloads'));
      b.disabled = true;
      try {
        const u = await safely(() => call('update:check'));
        if (u) {
          state.update = u;
          const msg = $('#updMsg'); if (msg) msg.textContent = tr(u.message || '');
          const downloads = $('#updDownloads'); if (downloads) downloads.hidden = u.status !== 'available';
          renderSidebarUpdate();
          if (sidebarMode() === 'download' || sidebarMode() === 'install') render();
          else if (u.message) toast(u.message);
        }
      } finally { b.disabled = sidebarMode() === 'locked'; }
      return;
    }
    case 'updCheck': {
      b.disabled = true;
      try {
        const u = await call('update:check');
        state.update = u;
        renderSidebarUpdate();
        const msg = $('#updMsg'); if (msg) msg.textContent = tr(u.message || '');
        const downloads = $('#updDownloads'); if (downloads) downloads.hidden = u.status !== 'available';
      } finally { b.disabled = false; }
      return;
    }
    case 'updDownloads': return call('update:downloads');
    case 'updDismiss': {
      try { if (state.update?.version) languageStorage()?.setItem(UPDATE_DISMISSED, state.update.version); } catch {}
      document.querySelector('.update-banner')?.remove();
      renderSidebarUpdate();
      return;
    }
    case 'updInstall': return call('update:install');
    case 'openHome': return call('open:home');
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'settingsJump') { document.getElementById(e.target.value)?.scrollIntoView({ block: 'start' }); return; }
  const t = e.target;
  if (t.matches(LANGUAGE_SELECTS)) {
    locale = writeLocale(languageStorage(), t.value);
    document.documentElement.lang = locale;
    applyLocale(document.body);   // in place, so a passphrase being typed on the lock screen is not touched
    translateSettings();
    renderPaletteHint();
    renderSidebarUpdate();
    if ($('#navMenuLabel')) $('#navMenuLabel').textContent = tr('Settings');
    renderProfileSwitch();
    return;
  }
  if (t.id === 'profileSel' || t.id === 'lockProfileSel') {
    if (t.value === '__create') { t.value = state.profile.id; return newProfileDialog(); }
    if (t.value === '__manage') { t.value = state.profile.id; view = 'settings'; render(); $('#profilesPanel')?.scrollIntoView({ block: 'start' }); return; }
    return switchProfile(t.value);
  }
  if (imp && (t.dataset.impSel !== undefined || t.dataset.impProv !== undefined)) {
    const c = imp.candidates.find(x => x.id === Number(t.dataset.impSel ?? t.dataset.impProv));
    if (t.dataset.impSel !== undefined) c.selected = t.checked;
    else if (c.kind !== 'cloud' && c.kind !== 'oauth') { c.provider = t.value; c.name = c.nameHint && !/^\d+$/.test(c.nameHint) ? c.nameHint : provShort(t.value); }
    return renderImport();
  }
  if (t.matches('[data-route-prov], [data-route-picker], [data-route-free]')) {
    const editor = t.closest('.route-editor');
    const input = editor.querySelector('[data-route-model]');
    if (t.matches('[data-route-free]')) return showRouteModels(editor);
    if (t.matches('[data-route-picker]')) {
      if (t.value) input.value = t.value;
      return;
    }
    routeModelLoads.delete(editor);
    routeModelLists.delete(editor);
    showRouteModels(editor);
    editor.querySelector('[data-route-status]').textContent = '';
    input.value = '';
    // Picking a provider fetches its current model list straight away.
    return refreshRouteModels(editor);
  }
  if (t.dataset.model !== undefined) {
    await safely(() => call('chain:model', { keyId: t.dataset.model, model: t.value, slot: ukSlot }), 'Model saved'); return refresh();
  }
  if (t.id === 'ukName') { await safely(() => call('universal:rename', { slot: ukSlot, name: t.value }), tr('Name saved')); return refresh(); }
  if (t.dataset.pickProv !== undefined) return updatePickCount();
  if (t.id === 'agentWriteMode') { await safely(() => call('settings:update', { agentWriteAccess: t.value }), tr(t.value === 'on' ? 'Global broad write access enabled' : 'Agents must ask before writes')); return refresh(); }
  if (t.id === 'secretMode') { await safely(() => call('settings:update', { secretAccess: t.value }), tr({ ask: 'Agents must ask first', off: 'Raw secret access off', on: 'Agents can read raw secrets' }[t.value])); return refresh(); }
  if (t.id === 'agentServerControl') { await safely(() => call('settings:update', { agentServerControl: t.checked }), t.checked ? tr('Agents can start and stop linked servers') : tr('Server control from agents is off')); return refresh(); }
  if (t.id === 'agentTestKey') { agentTestKey = t.value; agentTestModel = ''; agentTestResult = null; return loadAgents(); }
  if (t.id === 'zaiMcpKeyId') { await safely(() => call('settings:update', { zaiMcpKeyId: t.value }), 'Z.ai MCP key saved. Restart your MCP client to load its tools.'); return refresh(); }
  if (t.id === 'spendPeriod') { spendPeriod = t.value; return loadSpend(); }
  if (t.id === 'vaultStatus') { vaultStateFilter = t.value; vaultDetailOpen = false; return render(); }
  if (t.id === 'leakFilter') { leak.filter = t.value; return render(); }
  if (t.dataset.leakSel !== undefined) { const n = Number(t.dataset.leakSel); if (t.checked) leak.selected.add(n); else leak.selected.delete(n); return render(); }
  if (t.id === 'mbTool') return showNeeds();
  if (['auEvent', 'auStatus'].includes(t.id)) { auditFilter[t.id === 'auEvent' ? 'event' : 'status'] = t.value; return loadAudit(); }
  if (t.id === 'agentBase') {
    agentBase = t.value;
    agentSetupCache = null;
    return loadAgents();
  }
  if (t.id === 'appAccessible') return setAppearance({ theme: t.checked ? 'colorblind' : 'system' });
  if (t.id === 'buttonColor' || t.id === 'linkColor') return setAppearance({ [t.id]: t.value });
  if (t.id === 'appEffects') return setAppearance({ effects: t.checked });
  if (t.id === 'oProv') { const h = $('#oHelp'); if (h) h.innerHTML = oauthHelpHtml(t.value); return; }
  if (['firstByteStreamSec', 'firstBytePlainSec', 'localFirstByteSec'].includes(t.id)) { const n = Math.round(Number(t.value)); if (!(n >= 1 && n <= 600)) return toast('Enter 1 to 600 seconds.'); await safely(() => call('settings:upgrade', { [t.id]: n }), 'First-byte wait saved'); return; }
  if (t.id === 'spreadLoad') { await safely(() => call('settings:upgrade', { spreadLoad: t.checked }), t.checked ? 'Load spreading on' : 'Load spreading off'); return; }
  if (t.name === 'monAgent') { const o = monOptionById(t.value); await safely(() => call('monitor:set', { agent: t.value, model: o?.defaultModel || '' }), 'Monitor agent saved'); return loadReports(); }
  if (t.id === 'monModel') { await safely(() => call('monitor:set', { agent: monOpts.choice.agent, model: t.value.trim() }), 'Model saved'); return loadReports(); }
  if (t.id === 'monInterval') { await safely(() => call('settings:update', { monitorIntervalMin: Number(t.value) }), 'Monitor schedule saved'); return refresh(); }
  if (t.id === 'provCat') { provFilter.cat = t.value; render(); }
  if (t.id === 'provSort') { provFilter.sort = t.value === 'az' ? 'az' : 'recommended'; render(); }
  if (t.id === 'provFree') { provFilter.freeOnly = t.checked; render(); }
  if (t.id === 'freeModelModality') { freeModelFilter.modality = t.value; render(); }
  if (t.id === 'freeModelSort') { freeModelFilter.sort = t.value; render(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'agentTestModel') { agentTestModel = e.target.value; agentTestResult = null; $('#agentTestFeedback')?.remove(); const b = document.querySelector('[data-act="agentTestPrompt"]'); if (b) b.disabled = !state.keys.some(k => k.id === agentTestKey && k.status?.state === 'valid') || !agentTestModel.trim() || agentTestBusy; return; }
  if (e.target.id === 'fProviderSearch') { drawProviderSearch('fProvider', e.target.value); return; }
  if (e.target.id === 'oProvSearch') { drawProviderSearch('oProv', e.target.value); return; }
  if (e.target.matches('[data-route-model]')) {
    e.target.closest('.route-editor').querySelector('[data-route-picker]').value = '';
    return;
  }
  const auMap = { auQ: 'q', auAgent: 'agent', auProvider: 'provider' };
  if (auMap[e.target.id]) { auditFilter[auMap[e.target.id]] = e.target.value; clearTimeout(loadAudit.t); loadAudit.t = setTimeout(loadAudit, 250); return; }
  if (e.target.id === 'provQ') { provFilter.q = e.target.value; render(); }
  if (e.target.dataset.provModelQ !== undefined) {
    const pm = provModels.get(e.target.dataset.provModelQ);
    if (pm) { pm.filter = e.target.value; render(); }
  }
  if (e.target.id === 'freeModelQ') { freeModelFilter.q = e.target.value; render(); }
  if (e.target.id === 'vaultQ') {
    vaultQuery = e.target.value;
    const q = vaultQuery.trim().toLowerCase();
    let visible = 0;
    for (const row of document.querySelectorAll('[data-vault-row]')) {
      const show = !q || row.dataset.vaultRow.includes(q);
      row.hidden = !show;
      if (show) visible++;
    }
    for (const g of document.querySelectorAll('[data-vault-group]')) g.hidden = !g.querySelector('[data-vault-row]:not([hidden])');
    const empty = $('#vaultEmptyFilter'); if (empty) empty.hidden = visible > 0;
    const clear = $('#vaultClear'); if (clear) clear.hidden = !q && vaultStateFilter === 'all';
    $('#vaultSplit')?.classList.toggle('no-keys', !visible);
    // Search can move an already open inspector. With no selection only move the keyboard entry point.
    if (!visible && vaultDetailOpen) closeVaultDetail({ focus: false });
    const open = $('#vaultList .vrow:not([hidden]) .vrow-open[aria-current="true"]') || $('#vaultList .vrow:not([hidden]) .vrow-open');
    if (open && open.getAttribute('aria-current') !== 'true') pickVaultKey(open.dataset.id);
    return;
  }
  if (e.target.id === 'palQ') fillPalette(e.target.value);
  if (imp && e.target.dataset.impNotes !== undefined) { const c = imp.candidates.find(x => x.id === Number(e.target.dataset.impNotes)); if (c) c.notes = e.target.value; }
  if (imp && e.target.dataset.impName !== undefined) imp.candidates.find(x => x.id === Number(e.target.dataset.impName)).name = e.target.value;
});

// Drop files anywhere on the window to import them.
let dragDepth = 0;
document.addEventListener('dragenter', e => { if (state && !state.locked && !state.sealed && e.dataTransfer?.types?.includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', e => e.preventDefault());
// Reorder a fallback list by dragging a row: the saved chain, or the proposal in "Set it up for me". Dropping on the
// top half of a row puts the key before it, on the bottom half after it. The handle also takes the ↑ and ↓ keys.
const grip = (name, off = false) => {
  const hint = tr('Drag to reorder, or press ↑ ↓');
  return `<button type="button" class="grip" data-grip ${off ? 'disabled' : ''} title="${esc(hint)}" aria-label="${esc(`${tr('Reorder')}${tr(': ')}${name}. ${hint}`)}">
  <svg aria-hidden="true" viewBox="0 0 10 16" width="10" height="16" fill="currentColor">${[3, 8, 13].map(y => `<circle cx="2.5" cy="${y}" r="1.4"/><circle cx="7.5" cy="${y}" r="1.4"/>`).join('')}</svg></button>`;
};
const ORDER_ROW = '[data-chain-key], [data-setup-row]';
const orderKey = (row) => row.dataset.setupRow || row.dataset.chainKey;
const orderRows = (row) => [...row.parentElement.querySelectorAll(`:scope > :is(${ORDER_ROW})`)];
async function moveOrderRow(row, to, focus = false) {
  if (!row.isConnected) return;
  const key = orderKey(row); const from = orderRows(row).indexOf(row);
  if (to === from || to < 0 || to >= orderRows(row).length) return;
  if (row.dataset.setupRow) {
    if (!chainSetup || chainSetup.testing) return;
    chainSetup.adjusted = true;
    chainSetup.rows.splice(to, 0, ...chainSetup.rows.splice(from, 1));
    return renderChainSetup(focus ? `[data-setup-row="${CSS.escape(key)}"] [data-grip]` : '');
  }
  if (view !== 'universal') return;
  const epoch = sessionEpoch;
  try {
    await call('chain:move', { keyId: key, to, slot: ukSlot });
    await refresh();
  } catch (err) {
    if (sessionActive(epoch)) toast(err.message);
    return;
  }
  if (!sessionActive(epoch) || view !== 'universal') return;
  const moved = main.querySelector(`[data-chain-key="${CSS.escape(key)}"]`);
  if (!moved) return;
  if (focus) moved.querySelector('[data-grip]')?.focus();
}
// ↑ and ↓ move through the Vault's list, and from the search box into it. The key on the right follows.
document.addEventListener('keydown', e => {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const search = e.target.id === 'vaultQ'; if (search ? e.key !== 'ArrowDown' : !e.target.closest?.('#vaultList .vrow')) return;
  const rows = [...document.querySelectorAll('#vaultList .vrow:not([hidden]) .vrow-open')]; if (!rows.length) return;
  const now = search ? -1 : rows.indexOf(e.target.closest('.vrow').querySelector('.vrow-open'));
  const next = rows[e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, now + (e.key === 'ArrowUp' ? -1 : 1)))];
  e.preventDefault(); pickVaultKey(next.dataset.id); next.focus();
});
let orderDrag = null;
const clearDrop = () => document.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
/** The row under the pointer, in the list being dragged, and which side of it to drop on. */
function dropSpot(e) {
  const row = e.target.closest?.(ORDER_ROW);
  if (!row || !orderDrag || row === orderDrag || row.parentElement !== orderDrag.parentElement) return null;
  const box = row.getBoundingClientRect();
  return { row, after: e.clientY > box.top + box.height / 2 };
}
document.addEventListener('dragstart', e => {
  const row = e.target.closest?.(ORDER_ROW); if (!row) return;
  orderDrag = row; row.classList.add('dragging-row');
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-ik-chain', orderKey(row));
});
document.addEventListener('dragend', () => { orderDrag = null; clearDrop(); document.querySelectorAll('.dragging-row').forEach(x => x.classList.remove('dragging-row')); });
document.addEventListener('dragover', e => {
  if (!orderDrag) return;
  const spot = dropSpot(e); clearDrop(); spot?.row.classList.add(spot.after ? 'drop-after' : 'drop-before');
});
document.addEventListener('keydown', e => {
  const row = e.target.closest?.('[data-grip]')?.closest(ORDER_ROW);
  if (!row || e.altKey || e.ctrlKey || e.metaKey) return;
  const delta = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!delta) return;
  e.preventDefault();
  moveOrderRow(row, orderRows(row).indexOf(row) + delta, true);
});
document.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  if (orderDrag) {
    const spot = dropSpot(e); const row = orderDrag; orderDrag = null; clearDrop(); row.classList.remove('dragging-row');
    if (spot) { const rest = orderRows(row).filter(x => x !== row); moveOrderRow(row, rest.indexOf(spot.row) + (spot.after ? 1 : 0)); }
    return;
  }
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length && state && !state.locked && !state.sealed && !document.querySelector('dialog[open]:not(#modal)')) handleFiles(files);
});

window.ik.on('state:changed', async (p) => {
  if (p?.what === 'remote') return remoteConnections.load();   // nothing else on the page depends on it
  if (p?.what === 'profile') { try { window.IKTheme.apply(await call('appearance:get')); } catch {} }   // each profile has its own theme
  refresh();
});

// ---- profiles: sidebar switcher, lock-screen picker, Settings → Profiles
function profileOptions(withManage) {
  return state.profiles.map(p => `<option value="${esc(p.id)}" ${p.id === state.profile.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
    + (withManage ? '<option value="__create" data-i18n="+ New profile…">+ New profile…</option><option value="__manage" data-i18n="Manage profiles…">Manage profiles…</option>' : '');
}
// The profile switcher is in Settings → Profiles now; with several profiles the gear says which one is active.
function renderProfileSwitch() {
  const g = document.querySelector('.nav-bottom [data-view="settings"]'); if (!g || !state?.profiles) return;
  const multi = state.profiles.length > 1;
  const label = multi ? `${tr('Settings')} (${locale === 'fr-CA' ? 'profil' : locale === 'es' ? 'perfil' : 'profile'}${tr(': ')}${state.profile.name})` : tr('Settings');
  g.title = label; g.setAttribute('aria-label', label);
  const pill = $('#navProfilePill');
  if (pill) {
    pill.hidden = !multi;
    if (multi) { pill.textContent = state.profile.name; pill.title = trf('Active profile: {name} — click to manage', { name: state.profile.name }); }
  }
}
async function switchProfile(id) {
  if (!id || id === state.profile.id) return;
  await safely(() => call('profiles:switch', id), 'Switched profile. Unlock it to continue.').catch(() => {});
  return refresh();
}
// Quick create from the sidebar switcher (Settings → Profiles has the full form with a switch-to checkbox).
async function newProfileDialog() {
  const v = await askText({ title: 'New profile', okLabel: 'Create profile', placeholder: 'Profile name',
    body: esc(tr("A profile is its own vault: keys, notes, settings and lock. The current profile is locked when the new one opens.")) });
  if (!v) return;
  await safely(() => call('profiles:create', { name: v.text, switchTo: true }), 'Profile created. Unlock it to continue.').catch(() => {});
  return refresh();
}
async function deleteProfileFlow(id) {
  const p = state.profiles.find(x => x.id === id); if (!p) return;
  const v = await askText({ title: tr("Delete \"{name}\"?").replace('{name}', () => p.name), okLabel: 'Delete profile', placeholder: p.name, extraPass: p.hasPasscode,
    body: esc(tr("The profile's folder (vault, settings, logs) is moved to {folder} in the data folder, so it can be recovered by hand. Nothing is erased: delete that folder yourself, and revoke keys at their providers, if they must not survive. Type {name} to confirm."))
      .replace('{folder}', '<span class="mono">deleted-profiles</span>').replace('{name}', () => '<b>' + esc(p.name) + '</b>')
      + (p.hasPasscode ? ' ' + esc(tr("Its passcode is needed too.")) : '') });
  if (!v) return;
  await safely(() => call('profiles:delete', id, v.text, v.pass), 'Profile deleted').catch(() => {});
  return refresh();
}
function profilesPanel() {
  const cur = state.profile.id;
  return `${secH('profiles', 'Profiles')}
    <p class="small muted"><span data-i18n="Each profile has its own vault, keys, notes, settings, theme, audit log, storage and lock. The gateway, phone dashboard and Agent Monitor use the active profile. When you switch, the profile you leave locks and the next one opens locked.">Each profile has its own vault, keys, notes, settings, theme, audit log, storage and lock. The gateway, phone dashboard and Agent Monitor use the active profile. When you switch, the profile you leave locks and the next one opens locked.</span></p>
    <div class="row profile-active"><label class="grow" for="profileSel" data-style="margin:0" data-i18n="Active profile">Active profile</label>
      <select id="profileSel" class="profile-sel" data-i18n-title="Switching locks the current profile" title="Switching locks the current profile" data-style="max-width:260px">${profileOptions(true)}</select></div>
    <div class="profile-list">${state.profiles.map(p => `<div class="row profile-row">
      <b class="grow">${esc(p.name)}</b>${p.id === cur ? '<span class="tag" data-i18n="active">active</span>' : ''}${p.hasPasscode ? '<span class="tag" data-i18n="passcode">passcode</span>' : ''}
      <span class="small muted">${Number.isInteger(p.keyCount) ? esc(tr(p.keyCount === 1 ? '1 key' : '{n} keys').replace('{n}', String(p.keyCount))) : ''}</span>
      ${p.id !== cur ? `<button class="btn sm" data-act="profSwitch" data-id="${esc(p.id)}" data-i18n="Switch">Switch</button>` : ''}
      <button class="btn sm" data-act="profRename" data-id="${esc(p.id)}" data-i18n="Rename">Rename</button>
      ${p.id !== 'default' && p.id !== cur ? `<button class="btn sm danger" data-act="profDelete" data-id="${esc(p.id)}" data-i18n="Delete…">Delete…</button>` : ''}</div>`).join('')}</div>
    <div class="row" data-style="margin-top:12px"><input type="text" id="profNew" aria-label="${esc(tr('New profile name'))}" maxlength="40" data-i18n-placeholder="New profile name" placeholder="New profile name" autocomplete="off" data-style="max-width:240px">
      <label class="check" data-style="margin:0"><input type="checkbox" id="profNewSwitch" checked> <span data-i18n="Switch to it">Switch to it</span></label>
      <button class="btn primary" data-act="profCreate" data-i18n="Create profile">Create profile</button></div>
    <p class="small muted">${esc(tr("When several people share this computer, set an app passcode in each profile (Security, below)."))} ${onMac() ? `${esc(tr("Touch ID belongs to the computer, so once there are several profiles a profile with a passcode unlocks only with that passcode."))} ` : ''}${esc(tr("Agents and the CLI choose a profile with --profile <name> or INFINITYKEYS_PROFILE, otherwise the profile that was active when they started."))}</p>`;
}
window.ik.on('ui:swap', async (id) => { view = 'vault'; await refresh(); if (modal.open) modal.close('cancel'); swapModal(id, { alreadyOpened: true }); });
window.ik.on('keys:checking', ids => { checking = new Set(ids); if (['home', 'vault', 'universal'].includes(view) && !modal.open) { clearTimeout(refresh.c); refresh.c = setTimeout(render, 60); } });
window.ik.on('keys:checked', () => { clearTimeout(refresh.t); refresh.t = setTimeout(refresh, 300); });
window.ik.on('performance:changed', ({ keyId } = {}) => { if (view === 'vault' && perf?.keyId === keyId) loadPerf(keyId); });
window.ik.on('gateway:event', () => {
  if (view === 'home') { clearTimeout(loadHome.t); loadHome.t = setTimeout(() => loadHome().catch(() => {}), 300); }
  if (view === 'universal') { loadLog(); clearTimeout(loadResilience.t); loadResilience.t = setTimeout(loadResilience, 300); }
  if (view === 'spend') { clearTimeout(loadSpend.t); loadSpend.t = setTimeout(loadSpend, 500); }
  if (view === 'audit') { clearTimeout(loadAudit.t); loadAudit.t = setTimeout(loadAudit, 500); }
});
window.ik.on('ui:clipKey', offerCopiedKey);
/** An open dialog may hold a half-filled form, so the offer waits until it closes. */
function offerCopiedKey(found) {
  if (!state || state.locked || state.sealed) return;
  const open = document.querySelector('dialog[open]');
  if (open) {
    if (!clipWaiting) { open.addEventListener('close', () => setTimeout(() => { const next = clipWaiting; clipWaiting = null; if (next) offerCopiedKey(next); }), { once: true }); toast(tr('Finish here first. Your copied key is next.')); }
    clipWaiting = found; return;
  }
  const { provider, masked } = found;
  modal.classList.remove('wide');
  modalForm.innerHTML = `<h2>${esc(tr("Save the key you copied?"))}</h2><p class="small">${esc(tr("Looks like a {provider} key:").replace('{provider}', () => provShort(provider)))} <span class="mono">${esc(masked)}</span></p>
    <label for="ckName" data-i18n="Name">Name</label><input type="text" id="ckName" value="${esc(provShort(provider))}">
    ${canAppendPrimary() ? `<label class="check"><input type="checkbox" id="ckChain" checked> ${esc(tr("Add to the universal-key fallback chain"))}</label>` : ''}
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr("Not now"))}</button><button class="btn primary" value="save" data-i18n="Save &amp; check">Save &amp; check</button></div>`;
  modal.showModal();
  modal.onclose = async () => {
    if (modal.returnValue !== 'save') { call('clipwatch:dismiss').catch(() => {}); return; }
    await safely(() => call('clipwatch:save', { name: $('#ckName').value.trim(), addToChain: canAppendPrimary() && !!$('#ckChain')?.checked }), 'Key saved, checking…');
    refresh();
  };
}
window.ik.on('ui:view', (v) => { if (views[v]) { view = v; render(); } });
// Agent Monitor: load the snapshot preview each time it is opened ('toggle' doesn't bubble, so listen in the capture phase).
document.addEventListener('toggle', async (e) => {
  if (e.target?.id !== 'monPreviewBox' || !e.target.open) return;
  const out = $('#monPreviewOut');
  out.textContent = tr('Loading…');
  try { out.textContent = await call('monitor:preview'); } catch (err) { out.textContent = trf('Could not build the preview: {why}', { why: tr(err.message) }); }
}, true);

window.ik.on('monitor:output', (chunk) => {
  monitorLive += chunk;
  const w = $('#monLiveWrap'); if (w) { w.style.display = ''; $('#monLive').textContent = monitorLive; }
});

// ================================================================ network, remote UI, cloud, security, lock (renderer)
let agentBase = null;      // selected base URL for agent snippets
const modelLoads = new Map(); // keyId -> in-flight model list request (never cached: lists are fetched fresh)

// ---- Paste keys
// Unencrypted export: a clear warning plus typing EXPORT; the main process also asks for Touch ID when the Mac has it.
function plainExportModal(format) {
  modal.classList.remove('wide');
  const what = tr(format === 'env' ? 'a .env file' : 'a plain JSON file');
  modalForm.innerHTML = `
    <h2 data-i18n="Export without encryption?">Export without encryption?</h2>
    <div class="warnline">⚠ ${esc(tr("This writes every key in your vault, in readable form, to {file}. Anyone or any app that can read the file can use your keys. Prefer the encrypted export unless another tool needs plain values.").replace('{file}', () => what))}</div>
    <label for="exConfirm" data-style="margin-top:12px">${esc(tr('Type {word} to continue')).replace('{word}', '<b class="mono">EXPORT</b>')}</label>
    <input type="text" id="exConfirm" autocomplete="off" spellcheck="false" data-style="max-width:200px">
    <p class="small muted">${onMac() ? esc(tr('Confirm with Touch ID if available.')) : state.platform === 'win32' ? esc(tr('Verify with Windows Hello or your app passcode.')) : ''} ${esc(tr('Choose where to save. The file is saved with owner-only permissions (600).'))}</p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn danger" value="go" id="exGo" disabled>${esc(tr("Export…"))}</button></div>`;
  const inp = $('#exConfirm');
  inp.addEventListener('input', () => { $('#exGo').disabled = inp.value.trim() !== 'EXPORT'; });
  modal.showModal(); inp.focus();
  modal.onclose = async () => {
    if (modal.returnValue !== 'go') return;
    const r = await safely(() => call('export:keys', { format, confirm: 'EXPORT' }, locale)); if (!r) return;
    toast(tr("Unencrypted export saved: {n} key(s). Delete it when you're done.").replace('{n}', r.keys));
  };
}

function pasteModal() {
  imp = null;
  modal.classList.add('wide');
  modalForm.innerHTML = `
    <h2>${esc(tr("Paste multiple keys"))}</h2>
    <p class="small muted">${esc(tr('Paste one key per line. Use NAME=value, export NAME=value, JSON or raw keys. Cloud storage fields are grouped as a credential. Tokens go to the Tokens tab, never to the fallback chain or health checks. Names with OAUTH or ending in _TOKEN and Anthropic sk-ant-oat… values identify tokens. GITHUB_TOKEN and HF_TOKEN remain API keys. Nothing is saved until you click Import.'))}</p>
    <textarea id="pasteBox" aria-label="${esc(tr('Paste keys'))}" class="mono paste-box" rows="12" spellcheck="false" autocomplete="off" placeholder="# ${esc(tr('API keys'))}&#10;OPENAI_API_KEY=sk-...&#10;GROQ_API_KEY=gsk_...&#10;&#10;# ${esc(tr('Tokens'))}&#10;CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...&#10;DISCORD_BOT_TOKEN=...&#10;GITHUB_OAUTH_TOKEN=gho_...&#10;&#10;# ${esc(tr('Cloud storage (grouped into one credential)'))}&#10;CLOUDFLARE_R2_ACCESS_KEY_ID=...&#10;CLOUDFLARE_R2_SECRET_ACCESS_KEY=..."></textarea>
    <div class="row" data-style="margin-top:10px"><span class="small muted grow" id="pasteCount">0 ${esc(tr('lines'))}</span>
      <button type="button" class="btn" data-act="pasteClip">${esc(tr("Paste from clipboard"))}</button>
      <button type="button" class="btn primary" data-act="pasteScan" disabled>${esc(tr("Find keys"))}</button></div>
    <div id="impResult"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Close">Close</button></div>`;
  const box = $('#pasteBox');
  const upd = () => { const n = box.value.split('\n').filter(l => l.trim()).length; $('#pasteCount').textContent = `${n} ${tr(n === 1 ? 'line' : 'lines')}`; $('[data-act="pasteScan"]').disabled = !n; };
  box.addEventListener('input', upd);
  if (!modal.open) modal.showModal();
  box.focus();
  modal.onclose = () => { imp = null; };
}

async function scanPasted() {
  const box = $('#pasteBox'); if (!box || !box.value.trim()) return;
  const out = $('#impResult');
  out.innerHTML = `<div class="muted small" data-style="margin-top:12px">${esc(tr('Scanning pasted text…'))}</div>`;
  const text = box.value;
  box.value = ''; $('#pasteCount').textContent = tr('Pasted text cleared after scanning'); $('[data-act="pasteScan"]').disabled = true;
  const result = await safely(() => call('import:scan', [{ name: 'Pasted keys', text }]));
  if (!out.isConnected || !modal.open) return;
  imp = result;
  renderImport();
}

// ---- Cloud / storage credentials
let cloudMeta = null;
async function loadCloud() {
  const el = $('#cloudPanel'); if (!el) return;
  const [list, meta] = await Promise.all([call('cloud:list'), cloudMeta ? cloudMeta : call('cloud:providers')]);
  cloudMeta = meta;
  if (!$('#cloudPanel')) return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">${esc(tr('Cloud & storage credentials'))}</h2>
      <button class="btn sm primary" data-act="cloudAdd">${esc(tr('Add credential'))}</button></div>
    <p class="small muted">${esc(tr('Access key ID, secret, endpoint, bucket, region and account ID kept together as one encrypted entry (Cloudflare R2, AWS S3, Backblaze B2, DigitalOcean Spaces, Wasabi, S3-compatible, Cloudflare API tokens). Never used by the universal key.'))}</p>
    ${list.length ? list.map(c => `<div class="cloud-item">
      <div class="row"><div class="grow"><b>${esc(c.name)}</b> <span class="small muted">${esc(tr(c.providerName))}</span>${addedLine(c.createdAt)}</div>
        ${c.consoleUrl ? `<button class="btn sm" data-open="${esc(c.consoleUrl)}">${esc(tr('Console ↗'))}</button>` : ''}
        <button class="btn sm" data-act="cloudEdit" data-id="${esc(c.id)}">${esc(tr('Edit'))}</button>
        <button class="btn sm danger" data-act="cloudDelete" data-id="${esc(c.id)}">${esc(tr('Delete'))}</button></div>
      <div class="cloud-fields">${cloudMeta.fields.filter(f => c.has[f.id]).map(f => `<div class="cf"><span class="muted small">${esc(tr(f.label))}</span>
        <span class="mono small">${esc(c.fields[f.id])}</span><button class="btn sm" data-act="cloudCopyField" data-id="${esc(c.id)}" data-field="${esc(f.id)}">${esc(tr('Copy'))}</button></div>`).join('')}</div>
      ${c.notes ? `<div class="small muted">${esc(c.notes)}</div>` : ''}
      ${c.snippets.length ? `<details><summary class="small">${esc(tr('Copy-ready setup'))} (${c.snippets.map(s => esc(tr(s.label))).join(' · ')})</summary>${c.snippets.map(s => `
        <label>${esc(tr(s.label))}</label><div class="codebox">${esc(s.text)}<button class="btn sm" data-act="cloudCopySnippet" data-id="${esc(c.id)}" data-snippet="${esc(s.id)}">${esc(tr('Copy'))}</button></div>`).join('')}</details>` : ''}
    </div>`).join('') : `<div class="small muted">${trb('None yet. Paste your Cloudflare or AWS variables with **Paste keys**, or click Add credential.')}</div>`}`;
}

/** "Free cloud storage": same cards-with-links layout as the provider list, shown under it. */
function storageSection(q) {
  const list = (storageList.storage || []).filter(s => !q || `${s.name} ${s.free} ${s.kind === 'drive' ? 'file sync drive' : 'object storage s3'}`.toLowerCase().includes(q));
  const card = (s) => `
    <article class="card prov free-model-card" data-provider-card="${esc(s.id)}">
      <div class="row"><span class="name grow">${esc(s.name)}</span><span class="pill" data-i18n="Free tier">Free tier</span></div>
      <div class="row small"><span class="tag">${esc(tr(s.kind === 'drive' ? 'file sync · no API keys' : 'object storage'))}</span>${s.s3 ? `<span class="tag">${esc(tr('S3-compatible'))}</span>` : ''}</div>
          <p class="small">${esc(tr(s.free))}</p>
          <div class="actions">${s.signupUrl ? `<button class="btn sm" data-open="${esc(s.signupUrl)}">${esc(tr("Sign up ↗"))}</button>` : ''}
        ${s.keysUrl ? `<button class="btn sm" data-open="${esc(s.keysUrl)}">${esc(tr("Get access keys ↗"))}</button>` : ''}
        ${s.cloudId ? `<button class="btn sm primary" data-act="cloudAddFor" data-cloud="${esc(s.cloudId)}">${esc(tr("Add credential"))}</button>` : ''}</div>
    </article>`;
  return `<div class="head" data-style="margin-top:34px"><div><h2 data-style="margin:0">${esc(tr("Free cloud storage"))}</h2><p class="sub">${trb("Free space you can use for backups and assets. **Object storage** gives you access keys (an access key ID and secret) that you can save under Cloud & storage credentials in the Vault; **file sync** services are for personal files and don't issue keys. Free amounts change, so confirm on each site.")}</p></div></div>
    ${list.length ? `<div class="grid free-model-grid">${list.map(card).join('')}</div>` : `<div class="empty">${esc(tr("No storage providers match the search."))}</div>`}`;
}

async function cloudModal(id = null, preset = '') {
  const epoch = sessionEpoch;
  cloudMeta = cloudMeta || await call('cloud:providers');
  const c = id ? await call('cloud:get', id) : null;
  if (!sessionActive(epoch)) return;
  modal.classList.remove('wide');
  const prov = c?.provider || preset || 'cloudflare-r2';
  modalForm.innerHTML = `
    <h2>${esc(tr(c ? 'Edit cloud credential' : 'Add cloud credential'))}</h2>
    <label for="cProv" data-i18n="Provider">Provider</label><select id="cProv">${cloudMeta.providers.map(p => `<option value="${esc(p.id)}" ${p.id === prov ? 'selected' : ''}>${esc(tr(p.name))}</option>`).join('')}</select>
    <label for="cName" data-i18n="Name">Name</label><input type="text" id="cName" value="${esc(c?.name || '')}" placeholder="${esc(tr("e.g. Valhalla site R2"))}">
    <div class="formgrid">${cloudMeta.fields.map(f => `<div><label for="cf_${f.id}">${esc(tr(f.label))}${f.secret && c?.has[f.id] ? esc(tr(' (blank = keep)')) : ''}</label>
      <input type="${f.secret ? 'password' : 'text'}" id="cf_${f.id}" autocomplete="off" spellcheck="false" value="${f.secret || f.partial ? '' : esc(c?.fields[f.id] || '')}"
        placeholder="${f.partial && c?.has[f.id] ? esc(c.fields[f.id]) + esc(tr(' (blank = keep)')) : f.id === 'endpoint' ? esc(tr('filled in from provider + account ID / region')) : ''}"></div>`).join('')}</div>
    <label for="cNotes" data-i18n="Notes">Notes</label><textarea id="cNotes" rows="2">${esc(c?.notes || '')}</textarea>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="save">${esc(tr(c ? 'Save' : 'Add'))}</button></div>`;
  const auto = async () => {
    const ep = $('#cf_endpoint'); if (ep.dataset.touched) return;
    ep.value = await call('cloud:endpoint', { provider: $('#cProv').value, accountId: $('#cf_accountId').value.trim(), region: $('#cf_region').value.trim() }) || ep.value;
  };
  $('#cf_endpoint').addEventListener('input', () => { $('#cf_endpoint').dataset.touched = '1'; });
  for (const s of ['#cProv', '#cf_accountId', '#cf_region']) $(s).addEventListener('change', auto);
  modal.showModal();
  modal.onclose = async () => {
    if (modal.returnValue !== 'save') return;
    const fields = {};
    for (const f of cloudMeta.fields) { const v = $('#cf_' + f.id).value.trim(); if (v || !(f.secret || f.partial)) fields[f.id] = v; }
    const payload = { provider: $('#cProv').value, name: $('#cName').value.trim(), fields, notes: $('#cNotes').value };
    await safely(() => (c ? call('cloud:update', c.id, payload) : call('cloud:add', payload)), c ? 'Credential saved' : 'Credential added');
    loadCloud();
  };
}

// ---- OAuth tokens: a place to keep access/refresh tokens. Encrypted in the vault, never in the chain, never sent anywhere.
let oauthMeta = null;
// A key named like CLAUDE_CODE_OAUTH_TOKEN is an OAuth token filed as an API key: its "key page" is the wrong place.
const looksOAuth = (n = '') => (/OAUTH/i.test(n) && /TOKEN|ACCESS|REFRESH/i.test(n)) || /REFRESH_TOKEN/i.test(n);
const oauthProviderFor = (prov) => (['anthropic', 'openai', 'google', 'github', 'microsoft', 'slack', 'notion'].includes(prov) ? prov : 'custom');
const oauthGetBtn = (k) => `<button class="btn sm" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(k.provider))}" data-name="${esc(k.name)}">${esc(tr('Where to get it'))}</button>`;
// Ghost text for the Add-token dialog: what each field should look like.
const OAUTH_HINTS = {
  accessToken: 'the token only, e.g. sk-ant-oat01-… or gho_… (no "Bearer ")',
  refreshToken: 'optional, e.g. sk-ant-ort01-… or ghr_…',
  clientId: 'optional: the OAuth app\'s client ID',
  clientSecret: 'optional: the OAuth app\'s client secret',
  scopes: 'space or comma separated, e.g. user:inference user:profile'
};
const expiryBadge = (e) => e.state === 'expired' ? `<span class="badge s-invalid">${esc(trf(!e.daysAgo ? 'Expired today' : e.daysAgo === 1 ? 'Expired {n} day ago' : 'Expired {n} days ago', { n: e.daysAgo }))}</span>`
  : e.state === 'soon' ? `<span class="badge s-rate_limited">${esc(trf(e.daysLeft === 1 ? 'Expires in {n} day' : 'Expires in {n} days', { n: e.daysLeft }))}</span>`
  : e.state === 'ok' ? `<span class="badge s-valid">${esc(trf('Expires {date}', { date: dateOnly(e.at) }))}</span>` : '';
async function loadOAuth() {
  const el = $('#oauthPanel'); if (!el) return;
  const [list, meta] = await Promise.all([call('oauth:list'), oauthMeta ? oauthMeta : call('oauth:providers')]);
  oauthMeta = meta;
  if (!el.isConnected) return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0" data-i18n="Token credentials">Token credentials</h2>
      <button class="btn sm primary" data-act="oauthAdd" data-i18n="Add token">Add token</button></div>
    <p class="small muted">${esc(tr('A safe place for tokens: OAuth access and refresh tokens (for example a Claude Code login token) and bot tokens (for example Discord), with their expiry and scopes. Encrypted in your vault with everything else. They are not API keys, so they are never health-checked like one, never used by the universal key or the fallback chain, and InfinityKeys never sends them anywhere.'))}</p>
    ${list.length ? list.map(t => `<div class="cloud-item">
      <div class="row"><div class="grow"><b>${esc(t.name)}</b> <span class="small muted">${esc(tr(t.providerName))}</span> ${expiryBadge(t.expiry)}${addedLine(t.createdAt)}</div>
        <button class="btn sm" data-act="oauthEdit" data-id="${esc(t.id)}">${esc(tr('Edit'))}</button>
        <button class="btn sm danger" data-act="oauthDelete" data-id="${esc(t.id)}">${esc(tr('Delete'))}</button></div>
      <div class="cloud-fields">${oauthMeta.fields.filter(f => t.has[f.id] && f.id !== 'expiresAt').map(f => `<div class="cf"><span class="muted small">${esc(tr(f.label))}</span>
        <span class="mono small">${esc(t.fields[f.id])}</span>${f.id === 'scopes' ? '<span></span>' : `<button class="btn sm" data-act="oauthCopyField" data-id="${esc(t.id)}" data-field="${esc(f.id)}">${esc(tr('Copy'))}</button>`}</div>`).join('')}</div>
      ${t.notes ? `<div class="small muted">${esc(t.notes)}</div>` : ''}
    </div>`).join('') : `<div class="small muted">${trb('None yet. Paste a line like `CLAUDE_CODE_OAUTH_TOKEN=…` or `DISCORD_BOT_TOKEN=…` with **Paste keys** and it lands here, or click Add token.')}</div>`}`;
}

function oauthHelpHtml(pid) {
  const g = oauthMeta?.providers.find(p => p.id === pid)?.get;
  if (!g) return `<div class="small muted">${esc(tr('No single page hands these out. Copy the token from the tool or service that issued it.'))}</div>`;
  return `<div class="small"><b>${esc(tr('Where to get it'))}</b></div>
    ${g.command ? `<div class="row"><code class="mono small grow">${esc(g.command)}</code><button type="button" class="btn sm" data-copy="${esc(g.command)}">${esc(tr('Copy command'))}</button></div>` : ''}
    ${g.url ? `<div><button type="button" class="btn sm" data-open="${esc(g.url)}">${esc(tr(g.urlLabel || 'Open the console'))} ↗</button></div>` : ''}
    <div class="small muted">${esc(tr(g.note || ''))}</div>`;
}

async function oauthModal(id = null, preset = {}) {
  const epoch = sessionEpoch;
  oauthMeta = oauthMeta || await call('oauth:providers');
  const t = id ? await call('oauth:get', id) : null;
  if (!sessionActive(epoch)) return;
  modal.classList.remove('wide');
  modalForm.innerHTML = `
    <h2>${esc(tr(t ? 'Edit token' : 'Add token'))}</h2>
    <p class="small muted">${esc(tr("Stored encrypted in your vault. Never used by the fallback chain and never sent anywhere."))}</p>
    <label for="oProv" data-i18n="Provider">Provider</label><div class="provider-pick-wrap"><select id="oProv">${oauthMeta.providers.map(p => `<option value="${esc(p.id)}" ${p.id === (t?.provider || preset.provider || 'anthropic') ? 'selected' : ''}>${esc(tr(p.name))}</option>`).join('')}</select>${providerSearchPicker('oProv')}</div>
    <div id="oHelp" class="oauth-help">${oauthHelpHtml(t?.provider || preset.provider || 'anthropic')}</div>
    <label for="oName" data-i18n="Name">Name</label><input type="text" id="oName" value="${esc(t?.name || preset.name || '')}" placeholder="${esc(tr("e.g. Claude Code login"))}">
    <div class="formgrid">${oauthMeta.fields.map(f => `<div><label for="of_${f.id}">${esc(tr(f.label))}${f.secret && t?.has[f.id] ? esc(tr(' (blank = keep)')) : ''}</label>
      <input type="${f.secret ? 'password' : f.id === 'expiresAt' ? 'date' : 'text'}" id="of_${f.id}" autocomplete="off" spellcheck="false"
        value="${f.secret || f.partial ? '' : f.id === 'expiresAt' ? esc((t?.fields[f.id] || '').slice(0, 10)) : esc(t?.fields[f.id] || '')}"
        placeholder="${f.partial && t?.has[f.id] ? esc(t.fields[f.id]) + esc(tr(' (blank = keep)')) : esc(tr(OAUTH_HINTS[f.id] || ''))}"></div>`).join('')}</div>
    <label for="oNotes" data-i18n="Notes">Notes</label><textarea id="oNotes" rows="2">${esc(t?.notes || '')}</textarea>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="save">${esc(tr(t ? 'Save' : 'Add'))}</button></div>`;
  modal.showModal();
  modal.onclose = async () => {
    if (modal.returnValue !== 'save') return;
    const fields = {};
    for (const f of oauthMeta.fields) { const v = $('#of_' + f.id).value.trim(); if (v || !(f.secret || f.partial)) fields[f.id] = v; }
    const payload = { provider: $('#oProv').value, name: $('#oName').value.trim(), fields, notes: $('#oNotes').value };
    await safely(() => (t ? call('oauth:update', t.id, payload) : call('oauth:add', payload)), t ? 'Token saved' : 'Token added');
    await refresh();
  };
}

// ---- Connect an agent
// ---- workflow tools (n8n, LangGraph, CrewAI): a unique key each, copied once
const WORKFLOW_STATES = {
  none: ['', 'Not connected'],
  ready_to_copy: ['rate_limited', 'Ready to copy. The key can be copied once.'],
  waiting: ['unchecked', 'Waiting for the first request from your tool.'],
  used: ['valid', 'A request used this key.'],
  failing: ['error', 'The last request with this key failed.'],
  expired: ['rate_limited', 'This key has expired. Edit its limits in Team Members.']
};
const WORKFLOW_RESULTS = {
  ready: 'InfinityKeys accepts this key. Your tool has not been tested yet.',
  key_rejected: 'InfinityKeys did not accept this key. Replace it, then try again.',
  key_forgotten: 'The key is no longer held here. Run your tool once, then check again.',
  limits_block: 'InfinityKeys accepts this key, but no saved key fits its limits. Edit the limits or add a matching key.'
};
const workflowSays = {};   // the last test or check result for each tool, shown until the page is left
const workflowResult = s => tr(WORKFLOW_RESULTS[s] || connectionResults[s] || connectionResults.unreachable);
async function loadWorkflows(focus = '') {
  const el = $('#workflowPanel'); if (!el) return;
  const epoch = sessionEpoch, r = await call('workflow:list').catch(() => null);
  if (!el.isConnected || !sessionActive(epoch)) return;
  if (!r) { el.innerHTML = `<h2 id="workflowTitle">${esc(tr('Connect a workflow tool'))}</h2><p class="small muted">${esc(tr('Could not load this. Try again.'))}</p>`; return; }
  const open = new Set([...el.querySelectorAll('details[open]')].map(d => d.dataset.tool));
  const button = (act, id, label, kind = '') => `<button type="button" class="btn sm ${kind}" data-act="${act}" data-id="${id}">${esc(tr(label))}</button>`;
  el.innerHTML = `<h2 id="workflowTitle">${esc(tr('Connect a workflow tool'))}</h2>
    <p class="small muted">${esc(tr('Set limits, see usage or connect the same tool twice in Team Members.'))} <button type="button" class="btn sm link" data-goto="team">${esc(tr('Open Team Members'))}</button></p>
    <p class="small muted">${esc(tr('Each tool gets its own InfinityKeys key, so you can revoke one without touching the others. The tool never sees your provider keys. The address below only works on this computer.'))}</p>
    ${r.running ? '' : `<p class="small warnline">${esc(tr('Start the gateway first.'))}</p>`}
    <div class="wf-grid">${r.tools.filter(t => t.kind !== 'coding').map(t => { const [, text] = WORKFLOW_STATES[t.state], connected = t.state !== 'none', ready = t.state === 'ready_to_copy';
      return `<article class="wf-card" data-workflow="${t.id}" aria-labelledby="wf-${t.id}">
        <h3 id="wf-${t.id}">${esc(t.name)}</h3>
        <p class="small wf-state wf-${t.state}">${esc(tr(text))}${t.lastRequest?.at ? ` <span class="muted">${esc(when(t.lastRequest.at))}</span>` : ''}</p>
        <div class="row wf-actions">${!connected ? `<button type="button" class="btn sm primary" data-act="wfConnect" data-id="${t.id}" ${r.running ? '' : 'disabled'} aria-label="${esc(tr('Connect'))} ${esc(t.name)}">${esc(tr('Connect'))}</button>`
          : `${ready ? button('wfCopy', t.id, t.id === 'n8n' ? 'Copy key' : 'Copy setup', 'primary') : ''}${t.id === 'n8n' ? button('wfAddress', t.id, 'Copy address') : ''}${ready ? button('wfTest', t.id, 'Test connection') : button('wfCheck', t.id, 'Check for requests')}${ready ? '' : button('wfReplace', t.id, 'Replace key')}${button('wfRevoke', t.id, 'Revoke', 'danger')}`}</div>
        <p class="small wf-said" role="status">${esc(workflowSays[t.id] || '')}</p>
        <details class="inline-details" data-tool="${t.id}" ${open.has(t.id) || ready ? 'open' : ''}><summary>${esc(tr('Setup'))}</summary>
          <p class="small">${esc(tr(t.where))}</p><pre class="mono small wf-snippet" tabindex="0">${esc(t.text)}</pre><p class="small muted">${esc(tr(t.note))}</p></details>
      </article>`; }).join('')}</div>`;
  if (focus) el.querySelector(focus)?.focus({ preventScroll: true });
}
async function connectWorkflow(id, replace) {
  if (replace && !await confirmModal({ title: 'Replace this key?', body: esc(tr('The current key stops working right away. Your tool needs the new one.')), confirmLabel: 'Replace key', danger: true })) return;
  const r = await safely(() => call('workflow:connect', { id, replace })).catch(() => null);
  if (r) workflowSays[id] = workflowResult(r.test.status);
  return reloadConnections(`[data-workflow="${CSS.escape(id)}"] .wf-actions button`);
}

async function loadAgents() {
  const el = $('#agentsPanel'); if (!el) return;
  const requestedBase = agentBase;
  const r = await call('agents:list', { baseUrl: requestedBase });
  if (!el.isConnected || state?.locked || state?.sealed || agentBase !== requestedBase) return;
  agentBase = r.baseUrl;
  agentSetupCache = r;
  const eligible = (state.keys || []).filter(k => !k.token && (k.lifecycle || 'active') === 'active');
  const selected = eligible.find(k => k.id === agentTestKey);
  if (selected && !agentTestModel) agentTestModel = state.chain?.find(c => c.keyId === selected.id)?.model || '';
  const generic = r.agents.find(a => a.id === 'generic');
  el.innerHTML = `<div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0" data-i18n="Connect an agent">Connect an agent</h2>
      ${r.baseUrls.length > 1 ? `<label class="small muted" for="agentBase" data-i18n="Reach the gateway at">Reach the gateway at</label>
      <select id="agentBase" data-style="width:auto">${r.baseUrls.map(u => `<option value="${esc(u.url)}" ${u.url === r.baseUrl ? 'selected' : ''}>${esc(tr(u.label))} · ${esc(u.url)}</option>`).join('')}</select>` : ''}</div>
    <p class="small muted">${esc(tr('Choose a client to set up model routing through InfinityKeys.'))}</p>
    <section class="agent-test" aria-labelledby="agentTestTitle"><h3 id="agentTestTitle" data-i18n="Test your provider">Test your provider</h3><div class="agent-test-grid"><div><label for="agentTestKey" data-i18n="Validated provider key">Validated provider key</label><select id="agentTestKey"><option value="">${esc(tr('Choose a validated key'))}</option>${eligible.map(k => `<option value="${esc(k.id)}" ${k.id === agentTestKey ? 'selected' : ''}>${esc(k.name)} · ${esc(k.provider)}</option>`).join('')}</select>${selected?.status?.message ? `<p class="small muted">${esc(statusText(selected.status.message))}</p>` : ''}</div><div><label for="agentTestModel" data-i18n="Model">Model</label><div class="row agent-test-row"><button type="button" class="btn sm" data-act="agentTestModels" ${!selected ? 'disabled' : ''}>${esc(tr('Choose model'))}</button><input type="text" class="grow" id="agentTestModel" value="${esc(agentTestModel)}" placeholder="${esc(tr('Enter a model for this provider'))}"><button type="button" class="btn primary" data-act="agentTestPrompt" ${selected?.status?.state !== 'valid' || !agentTestModel.trim() || agentTestBusy ? 'disabled' : ''}>${esc(tr(agentTestBusy ? 'Testing…' : 'Send a test prompt'))}</button></div></div></div>
      <p class="small agent-test-cost" data-i18n="The test sends one short prompt to the provider you choose. It can use credits on that key.">The test sends one short prompt to the provider you choose. It can use credits on that key.</p>
      ${agentTestResult ? `<div id="agentTestFeedback" class="agent-test-result"><div class="small muted" data-i18n="Provider test result">Provider test result</div><p role="status">${agentTestResult.reply !== undefined ? `${esc(trf('Reply: {text}', { text: agentTestResult.reply }))} · ${esc(agentTestResult.provider)} · ${esc(agentTestResult.model)} · ${esc(agentTestResult.latencyMs)} ms` : esc(tr(agentTestResult.message || 'The test could not run. Check the gateway and try again.'))}</p>
      ${agentTestResult.reply !== undefined && r.agents.some(a => a.id === 'hermes') ? `<button type="button" class="btn" data-act="agentPick" data-client="hermes">${esc(tr('Continue to Hermes setup'))}</button>` : ''}</div>` : `<p class="small muted agent-test-result">${esc(tr(!eligible.length ? 'No saved key can be tested yet. Add a key in the Vault first.' : !selected ? 'Choose a key to run a test.' : selected.status?.state !== 'valid' ? 'This key has not passed a health check, so it cannot be tested here.' : !agentTestModel.trim() ? 'Choose or enter a model to run a test.' : 'Nothing has been sent yet.'))}</p>`}</section>
    <h3 class="client-h" data-i18n="Choose a client">Choose a client</h3>
    ${clientPicker('agentPick', r.agents.filter(a => a.id !== 'generic'))}
    ${generic ? otherClientButton('agentPick', generic, 'For agents that support a custom OpenAI-compatible endpoint', 'agent-other-description') : ''}
    ${r.connections?.length ? `<details><summary>${esc(tr('Saved agent setups'))}</summary>${r.connections.map(c => `<div class="row"><span class="grow">${esc(c.client)} · ${esc(c.keyName)} · ${esc(c.model)}</span><button type="button" class="btn sm" data-act="agentDisconnect" data-session="${esc(c.id)}">${esc(tr('Disconnect setup'))}</button></div>`).join('')}</details>` : ''}
    ${r.baseUrls.length === 1 ? `<p class="small muted">${esc(tr('Connecting from another computer? Enable network access in Settings → Tailscale Settings first.'))}</p>` : ''}`;
}

// ---- Network / Tailscale / remote dashboard
const networkShown = new WeakMap();   // panel → what it was drawn from
async function loadNetwork() {
  const el = $('#networkPanel'); if (!el) return;
  const n = await call('network:get');
  if (!$('#networkPanel')) return;
  networkShown.set(el, n);
  el.innerHTML = networkHTML(n);
}
function networkHTML(n) {
  const ifs = n.interfaces.filter(i => i.kind !== 'loopback');
  return `${secH('tailscale', 'Tailscale Settings')}
    <h3 class="sub-h" data-i18n="Network access">Network access</h3>
    <p class="small muted"><span data-i18n="Off by default: the gateway only listens on 127.0.0.1. Turn this on so Hermes on another machine (or your phone over Tailscale) can use it. Remote callers must use the network access key (or a unique key). The universal key only works on this computer. Browser pages and unknown host names are refused.">Off by default: the gateway only listens on 127.0.0.1. Turn this on so Hermes on another machine (or your phone over Tailscale) can use it. Remote callers must use the network access key (or a unique key). The universal key only works on this computer. Browser pages and unknown host names are refused.</span></p>
    <p class="small warnline" data-i18n="⚠ The network access key can use every key in your fallback chain, with no budget. Remote access is allowed only on a verified Tailscale address. Plain local-network HTTP is refused because a private IP is not encryption.">⚠ The network access key can use every key in your fallback chain, with no budget. Remote access is allowed only on a verified Tailscale address. Plain local-network HTTP is refused because a private IP is not encryption.</p>
    <label class="check"><input type="checkbox" id="netOn" ${n.enabled ? 'checked' : ''}> <span data-i18n="Allow network access">Allow network access</span></label>
    <h3 class="sub-h" data-i18n="Listen on">Listen on</h3>
    ${ifs.length ? ifs.map(i => `<label class="check"><input type="checkbox" data-nethost="${esc(i.address)}" ${n.hosts.includes(i.address) && i.verified ? 'checked' : ''} ${i.verified ? '' : 'disabled'}> <span class="mono">${esc(i.address)}</span> <span class="tag">${i.kind === 'tailscale' ? 'Tailscale' : 'LAN'}</span> <span class="small muted">${esc(i.name)}</span>${i.verified ? '' : ` <span class="small muted">${esc(tr('not encrypted'))}</span>`}${n.bound.includes(i.address) ? ' <span class="badge s-valid" data-i18n="listening">listening</span>' : ''}</label>`).join('')
      : '<div class="small muted" data-i18n="No LAN or Tailscale address found. Connect to Wi-Fi or start Tailscale, then reopen this view.">No LAN or Tailscale address found. Connect to Wi-Fi or start Tailscale, then reopen this view.</div>'}
    ${n.magicDns ? `<div class="small">${esc(tr("MagicDNS name"))}${tr(': ')}<span class="mono">${esc(n.magicDns)}</span></div>` : ''}
    ${n.listenErrors.length ? n.listenErrors.map(e => `<div class="warnline small">⚠ ${esc(tr("Could not listen on"))} ${esc(e.host)}${tr(': ')}${esc(tr(e.error))}</div>`).join('') : ''}
    <h3 class="sub-h" data-i18n="Network access key &amp; URLs">Network access key &amp; URLs</h3>
    <div class="kv">
      <div class="muted small" data-i18n="Network access key">Network access key</div><div class="row"><span class="mono">${esc(n.accessKeyMasked || tr('created when you turn this on'))}</span>
        ${n.accessKeyMasked ? '<button class="btn sm" data-act="netCopy" data-i18n="Copy">Copy</button><button class="btn sm danger" data-act="netRotate" data-i18n="Rotate">Rotate</button>' : ''}</div>
      <div class="muted small" data-i18n="Addresses">Addresses</div><div>${n.baseUrls.map(u => `<div class="mono small">${esc(u.url)}/v1 <span class="muted">(${esc(tr(u.label))})</span></div>`).join('')}</div>
    </div>
    <h3 class="sub-h" data-i18n="Phone dashboard (Tailscale only)">Phone dashboard (Tailscale only)</h3>
    <div class="phone-dash">
    <div class="phone-dash-controls">
    <p class="small muted"><span data-i18n="The phone dashboard shows key status, broken keys, the gateway log and agent setup. It can run health checks, change the fallback chain and accept pasted keys. It needs its own passcode, masks secrets and is served only on Tailscale addresses.">The phone dashboard shows key status, broken keys, the gateway log and agent setup. It can run health checks, change the fallback chain and accept pasted keys. It needs its own passcode, masks secrets and is served only on Tailscale addresses.</span> <span class="mono">http://&lt;tailscale-ip&gt;:port/ui</span></p>
    <div class="row"><input type="password" id="netPass" aria-label="${esc(tr('Remote passcode'))}" data-i18n-placeholder="${n.hasPasscode ? 'Change remote passcode' : 'Set a remote passcode (8+ characters)'}" autocomplete="new-password" data-style="max-width:280px">${pwShow('netPass')}<button class="btn sm" data-act="netPass" data-i18n="Save passcode">Save passcode</button></div>
    <label class="check"><input type="checkbox" id="netUi" ${n.remoteUi ? 'checked' : ''} ${n.hasPasscode ? '' : 'disabled'}> <span data-i18n="Serve the phone dashboard on Tailscale">Serve the phone dashboard on Tailscale</span></label>
    <div class="row form-actions"><button class="btn primary" data-act="netSave" data-i18n="Apply network settings">Apply network settings</button></div>
    </div>
    ${n.uiUrl ? `<aside class="qr-card" data-i18n-label="Phone dashboard QR code" aria-label="Phone dashboard QR code"><b data-i18n="Scan with your iPhone">Scan with your iPhone</b><img src="${esc(n.uiQr)}" alt="${esc(tr("QR code for"))} ${esc(n.uiUrl)}" width="180" height="180">
      <div class="mono small">${esc(n.uiUrl)}</div><div class="small muted" data-i18n="Your phone must be on the same tailnet. In Safari, Share → Add to Home Screen for an app icon.">Your phone must be on the same tailnet. In Safari, Share → Add to Home Screen for an app icon.</div>
      <button class="btn sm" data-copy="${esc(n.uiUrl)}" data-i18n="Copy link">Copy link</button></aside>` : ''}
    </div>`;
}

// ---- model picker
async function pickModels(keyId, btn) {
  const epoch = sessionEpoch;
  const slot = ukSlot;
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  try {
    if (!modelLoads.has(keyId)) modelLoads.set(keyId, call('models:list', keyId, true).finally(() => modelLoads.delete(keyId)));
    const models = await modelLoads.get(keyId);
    if (!sessionActive(epoch) || ukSlot !== slot || view !== 'universal') return;
    const inp = document.querySelector(`[data-model="${CSS.escape(keyId)}"]`);
    const groups = groupModels(models);
    modalForm.innerHTML = `<h2>${esc(tr('Choose model'))}</h2>
      <p class="small muted">${esc(tr('Choose another model for this provider. You can change it again at any time.'))}</p>
      <label for="chainModelChoice" class="small muted">${esc(tr('Model'))}</label>
      <input type="search" id="chainModelSearch" aria-label="${esc(tr('Search models'))}" placeholder="${esc(tr('Search models'))}" autocomplete="off">
      <select id="chainModelChoice" size="12" data-style="width:100%;margin-top:8px">
        <option value="" ${!inp?.value ? 'selected' : ''}>${esc(tr('Provider default'))}</option>
        ${groups.map(g => `<optgroup label="${esc(tr(GROUP_LABELS[g.priceClass]))}">${g.models.map(m => `<option value="${esc(m.id)}" ${m.id === inp?.value ? 'selected' : ''}>${esc(m.id)} · ${esc(tr(moderationLabel(m)))}</option>`).join('')}</optgroup>`).join('')}
      </select>
      <div class="row" data-style="margin-top:12px"><button type="button" class="btn" data-act="cancel">${esc(tr('Cancel'))}</button><span class="grow"></span><button type="button" class="btn primary" data-act="chainModelSave" data-id="${esc(keyId)}">${esc(tr('Use model'))}</button></div>`;
    modal.showModal();
    const search = modalForm.querySelector('#chainModelSearch');
    const choice = modalForm.querySelector('#chainModelChoice');
    const visibleOptions = () => [...choice.options].filter(o => !o.hidden && !o.disabled && !o.parentElement.hidden);
    const save = () => modalForm.querySelector('[data-act="chainModelSave"]')?.click();
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const group of choice.querySelectorAll('optgroup')) {
        let visible = 0;
        for (const option of group.querySelectorAll('option')) { option.hidden = !!q && !option.textContent.toLowerCase().includes(q); if (!option.hidden) visible++; }
        group.hidden = visible === 0;
      }
      const selected = choice.selectedOptions[0];
      if (!selected || !visibleOptions().includes(selected)) {
        const first = visibleOptions().find(o => o.value) || visibleOptions()[0];
        choice.selectedIndex = first ? first.index : -1;
      }
    });
    const onKeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault(); e.stopPropagation();
      const options = visibleOptions(); if (!options.length) return;
      const current = options.indexOf(choice.selectedOptions[0]);
      const next = current < 0 ? options[e.key === 'ArrowDown' ? 0 : options.length - 1]
        : options[Math.max(0, Math.min(options.length - 1, current + (e.key === 'ArrowDown' ? 1 : -1)))];
      choice.selectedIndex = next.index;
    };
    search.addEventListener('keydown', onKeydown);
    choice.addEventListener('keydown', onKeydown);
    choice.addEventListener('dblclick', e => {
      const option = e.target.closest?.('option');
      if (!option || !visibleOptions().includes(option)) return;
      e.preventDefault(); choice.selectedIndex = option.index; save();
    });
    search.focus();
    toast(tr('{n} model(s), newest first').replace('{n}', models.length));
  } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
}

// ---- lock screen
/** Modal dialogs draw above the lock screen, so none from the unlocked session may stay open or keep a typed draft.
 *  Only the passcode prompt opened from the lock screen itself survives later renders. */
function closeDialogsForLock(justLocked) {
  for (const d of document.querySelectorAll('dialog[open]')) if (justLocked || !d.hasAttribute('data-lock-prompt')) d.close('cancel');
  if (!modal.open) modalForm.replaceChildren();
}
function renderLock() {
  let el = $('#lockVeil');
  const locked = !!(state?.locked || state?.sealed);
  $('.app').inert = locked;
  if (!locked) {
    if (el) { el.remove(); main.focus({ preventScroll: true }); }
    return;
  }
  closePalette();
  closeNavDrawer();
  closeDialogsForLock(!el);
  if (!el) { el = document.createElement('div'); el.id = 'lockVeil'; el.className = 'lock-veil'; document.body.appendChild(el); }
  el.tabIndex = -1;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-labelledby', 'lockTitle');
  const sameProfile = el.dataset.profile === state.profile?.id;
  const focused = sameProfile && el.contains(document.activeElement) ? document.activeElement : null;
  const focusId = focused?.id;
  const focusMethod = focused?.dataset.method;
  el.dataset.profile = state.profile?.id || '';
  // A benign refresh must not wipe a partially entered passphrase. Never copy it into markup.
  const pass = sameProfile && state.sealed && !state.dpapiRecovery ? $('#vaultPass') : null;
  const multi = (state.profiles || []).length > 1;
  const finish = () => {
    $('h2', el).id = 'lockTitle';
    el.insertAdjacentHTML('beforeend', `<select id="lockLanguage" data-i18n-label="Language" aria-label="${esc(tr('Language'))}">${languageOptions()}</select>`);
    if (pass && $('#vaultPass')) $('#vaultPass').replaceWith(pass);
    if (document.querySelector('dialog[open]')) return;
    const target = focusId ? document.getElementById(focusId) : focusMethod ? $('[data-method="passcode"]', el) : null;
    (target || $('#vaultPass') || $('button', el) || $('#lockProfileSel') || el).focus({ preventScroll: true });
  };
  if (state.dpapiRecovery) {
    el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="Windows vault recovery required">Windows vault recovery required</h2>
      ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
      <p class="muted small" data-i18n="Windows could not protect this vault key. The vault is locked and the gateway is off.">Windows could not protect this vault key. The vault is locked and the gateway is off.</p>
      <p class="muted small" data-i18n="Keep your vault files. Fully quit InfinityKeys and reopen it under the Windows account that created the vault to retry. If it still fails, contact support before deleting or replacing anything.">Keep your vault files. Fully quit InfinityKeys and reopen it under the Windows account that created the vault to retry. If it still fails, contact support before deleting or replacing anything.</p></div>`;
    return finish();
  }
  // A passphrase-protected vault stays sealed (the gateway isn't running either) until the passphrase is entered.
  if (state.sealed) {
    el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="Vault passphrase">Vault passphrase</h2>
      ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
      <p class="muted small" data-i18n="This profile's vault key is encrypted. Enter its passphrase to open it. The gateway starts once it's unlocked.">This profile's vault key is encrypted. Enter its passphrase to open it. The gateway starts once it's unlocked.</p>
      <div class="row" data-style="justify-content:center;margin-top:6px"><input type="password" id="vaultPass" autocomplete="current-password" data-i18n-placeholder="Passphrase" placeholder="Passphrase" data-i18n-label="Vault passphrase" aria-label="Vault passphrase" data-style="max-width:240px">
      <button class="btn primary" data-act="vaultUnlock" data-i18n="Unlock vault">Unlock vault</button></div></div>`;
    applyDataStyles(el);
    return finish();
  }
  const serving = multi ? 'The gateway keeps serving agents for the active profile.' : 'The gateway keeps serving agents.';
  const unlock = { 'windows-hello': 'Unlock with Windows Hello', touchid: 'Unlock with Touch ID', passcode: 'Unlock with passcode' }[state.unlockWith] || 'Unlock';
  el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="InfinityKeys is locked">InfinityKeys is locked</h2>
    ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
    <p class="muted small" data-i18n="${serving}">${esc(tr(serving))}</p>
    <button class="btn primary" data-act="unlock" data-i18n="${unlock}">${esc(tr(unlock))}</button>
    ${state.unlockWith === 'windows-hello' ? '<button class="btn" data-act="unlock" data-method="passcode" data-i18n="Use app passcode">Use app passcode</button>' : ''}</div>`;
  finish();
}

// ---- fallback-chain picker: only providers that already have saved keys
function updatePickCount() {
  const n = modalForm.querySelectorAll('[data-pick-prov]:checked:not(:disabled)').length;
  const btn = modalForm.querySelector('button[value="add"]'); if (btn) { btn.disabled = !n; btn.textContent = n ? tr('Add {n} to chain').replace('{n}', n) : tr('Add to chain'); }
}
async function chainPickModal() {
  const epoch = sessionEpoch;
  const slot = ukSlot;   // the key this dialog was opened for
  const groups = await safely(() => call('chain:options', slot)); if (!groups) return;
  if (!sessionActive(epoch) || slot !== ukSlot) return;
  groups.sort((x, y) => x.providerName.localeCompare(y.providerName, undefined, { sensitivity: 'base', numeric: true }));
  for (const g of groups) g.keys = [...g.keys].sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }));
  if (modal.open) modal.close('cancel');
  modal.classList.add('wide');
  const free = groups.filter(g => g.keys.some(k => !k.inChain));
  modalForm.innerHTML = `<h2>${esc(tr("Add to the fallback chain"))}</h2>
    <p class="small muted">${esc(tr("Pick from the providers you already have keys for. Keys are added to the end of the chain; reorder them afterwards."))}</p>
    ${groups.length ? `<input type="search" id="chainPickQ" placeholder="${esc(tr('Search by name, provider or notes…'))}" data-style="margin:0 0 12px" aria-label="${esc(tr('Search saved keys'))}" autocomplete="off">
    <p class="small muted" id="chainPickNone" data-i18n="No saved keys match your search." hidden>No saved keys match your search.</p>` : ''}
    ${groups.length ? `<div class="pick-list">${groups.map(g => `
      <div class="pick-group">
        <div class="row"><b class="grow">${esc(g.providerName)}</b>${g.free ? '<span class="tag" data-i18n="Free tier">free tier</span>' : ''}<span class="small muted">${g.keys.length} ${esc(tr(g.keys.length === 1 ? 'key' : 'keys'))}</span>
          ${g.keys.filter(k => !k.inChain).length > 1 ? `<button type="button" class="btn sm" data-act="chainPickAll" data-prov="${esc(g.provider)}">${esc(tr("Select all"))}</button>` : ''}</div>
        ${g.keys.map(k => `<label class="pick-key ${k.inChain ? 'off' : ''}" data-pick-search="${esc(`${g.providerName} ${k.name} ${k.notes || ''}`.toLowerCase())}"><input type="checkbox" data-pick-prov="${esc(g.provider)}" value="${esc(k.id)}" ${k.inChain ? 'disabled checked' : ''}>
          <span class="grow"><span>${esc(k.name)}</span> <span class="mono small muted">${esc(k.masked)}</span>${k.notes ? `<div class="small muted notes-snip" title="${esc(k.notes)}">${esc(noteSnippet(k.notes))}</div>` : ''}</span>
          ${badge(k.state, k.id)}${k.inChain ? ` <span class="pill">${esc(tr("chain #{n}").replace('{n}', () => k.chainPosition))}</span>` : ''}</label>`).join('')}
      </div>`).join('')}</div>
      ${free.length ? '' : '<p class="small muted" data-i18n="Every saved key is already in the chain.">Every saved key is already in the chain.</p>'}`
    : `<div class="empty">${esc(tr("No saved keys can go in the chain yet. Add one first, then come back here."))}</div>`}
    <div class="row small"><span class="muted grow">${esc(tr("Need another provider?"))}</span><button type="button" class="btn sm" data-act="chainPickGoAdd" data-i18n="Add a key">Add a key</button><button type="button" class="btn sm" data-act="chainPickGoPaste" data-i18n="Paste keys">Paste keys</button></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="add" disabled>${esc(tr("Add to chain"))}</button></div>`;
  // Search filters the picker rows in place, so anything already ticked stays ticked.
  const pickQ = modalForm.querySelector('#chainPickQ');
  pickQ?.addEventListener('input', () => {
    const needle = pickQ.value.trim().toLowerCase();
    let any = false;
    modalForm.querySelectorAll('.pick-group').forEach(g => {
      let vis = 0;
      g.querySelectorAll('.pick-key').forEach(row => {
        const hit = !needle || (row.dataset.pickSearch || '').includes(needle);
        row.style.display = hit ? '' : 'none';
        if (hit) vis++;
      });
      g.style.display = vis ? '' : 'none';
      if (vis) any = true;
    });
    const none = modalForm.querySelector('#chainPickNone');
    if (none) none.hidden = any;
  });
  modal.showModal();
  pickQ?.focus();
  modal.onclose = async () => {
    modal.onclose = null;
    if (modal.returnValue !== 'add') return;
    const keyIds = [...modalForm.querySelectorAll('[data-pick-prov]:checked:not(:disabled)')].map(x => x.value);
    if (!keyIds.length) return;
    await safely(() => call('chain:add', { keyIds, slot }), trf(keyIds.length === 1 ? 'Added {n} key to the chain' : 'Added {n} keys to the chain', { n: keyIds.length }));
    refresh();
  };
}

// ---- "Set it up for me": a proposed fallback order to look over, adjust and save in one go
let chainSetup = null;
let ukDraft = null;
let chainTests = { profile: null, byKey: {} };   // this session's test results, for the open profile only
let chainRun = null;   // the test under way: one at a time, shown by both the dashboard and the setup dialog
const chainTesting = () => (chainRun?.results === chainTests && sessionActive(chainRun.epoch) ? chainRun : null);
let ukRefocus = '';    // the dashboard control that had the keyboard before a redraw
/** The same control after a redraw, by its id or by what it does. */
function focusSelector(el) {
  if (!el) return '';
  if (el.id) return `#${CSS.escape(el.id)}`;
  const names = ['act', 'mode', 'id', 'vaultCat'].filter(n => el.dataset?.[n] !== undefined);
  return names.map(n => `[data-${n.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(el.dataset[n])}"]`).join('');
}
/** A ranking sentence with its figures, in the app's language. */
const sentence = (text, values = {}) => Object.entries(values).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), tr(text || ''));
/** Name every key that is about to leave the saved chain, and why, before anything is saved. */
async function confirmLeaving({ removed }) {
  if (!removed.length) return true;
  return confirmModal({ title: removed.length === 1 ? 'Remove 1 key from the chain?' : tr('Remove {n} keys from the chain?').replace('{n}', removed.length),
    body: `<ul class="leaving">${removed.map(k => `<li><b>${esc(k.name)}</b> · ${esc(sentence(k.reason, k.reasonValues))}</li>`).join('')}</ul>${esc(tr('They stay in your vault. Only the fallback chain changes.'))}`,
    confirmLabel: 'Remove and save', danger: true });
}

const UK_GOALS = [
  ['easy', 'Balanced', 'Reliability + speed', 'M12 3v18m-7 0h14M4 7h16M7 7l-4 8h8zm10 0-4 8h8z'],
  ['best', 'Best', 'Quality when measured', 'M12 3l3 6 7 1-5 5 1 6-6-3-6 3 1-6-5-5 7-1z'],
  ['fast', 'Fastest', 'Lowest tested latency', 'M14 2L4 14h7l-1 8 10-13h-7z'],
  ['cheap', 'Cheapest', 'Free or low cost', 'M12 2v20m5-15h-7a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H6'],
];
function ukDraftActive(c) {
  return !!c && ukDraft === c && sessionActive(c.epoch) && view === 'universal' && c.slot === ukSlot && !!$('#ukGuided');
}
function rankUkDraft() {
  const c = ukDraft; if (!c || !c.groups) return;
  c.tests = testsOf(c.groups);
  // Use the existing strict zero-price eligibility rule, then rank eligible keys by the selected priority.
  const eligible = c.freeOnly ? new Set(suggestChain(c.groups, 'freeOnly', c.tests, c.uncensored).map(k => k.id)) : null;
  const groups = eligible ? c.groups.map(g => ({...g, keys:g.keys.filter(k => eligible.has(k.id))})).filter(g => g.keys.length) : c.groups;
  c.rows = suggestChain(groups, c.mode, c.tests, c.uncensored);
}
/** A model, a key or its health may have changed since the proposal was made. The priority and free-only choice stay. */
async function refreshUkGroups(c) {
  const turn = c.turn = (c.turn || 0) + 1;
  const groups = await call('chain:options', c.slot).catch(() => null);
  if (!groups || !ukDraftActive(c) || c.turn !== turn || c.testing || c.saving) return;
  c.groups = groups; rankUkDraft(); drawUkDraft();
}
async function loadUkDraft() {
  const target = $('#ukGuided'); if (!target || state.locked || state.sealed) return;
  if (ukDraftActive(ukDraft) && (ukDraft.loading || ukDraft.testing || ukDraft.saving)) { drawUkDraft(); return; }
  if (ukDraftActive(ukDraft) && ukDraft.groups) { rankUkDraft(); drawUkDraft(); return refreshUkGroups(ukDraft); }
  const c = ukDraft = {epoch:sessionEpoch,slot:ukSlot,mode:'easy', freeOnly:false,loading:true,groups:null,rows:[],tests:{},uncensored:new Set(),get testing() { return chainTesting(); },saving:false};
  drawUkDraft();
  try {
    const groups = await call('chain:options', c.slot);
    if (!ukDraftActive(c)) return;
    c.groups = groups;
    c.uncensored = new Set(state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === 'uncensored').map(k => k.id));
    c.loading = false; rankUkDraft(); drawUkDraft();
  } catch {
    if (!ukDraftActive(c)) return;
    c.loading = false; c.error = true; drawUkDraft();
  }
}
function drawUkDraft(focus='') {
  const c = ukDraft, el = $('#ukGuided'), policy = $('#ukPolicy');
  if (!ukDraftActive(c) || !el || !policy) return;
  const changes = c.groups ? chainChanges(c.groups, c.rows) : { added: [], removed: [], kept: [], reordered: false };
  const same = !changes.added.length && !changes.removed.length && !changes.reordered;
  const rows = c.rows || [], included=rows.filter(k=>k.use), measured=rows.filter(k=>isMeasured(c.tests?.[k.id]));
  const total = c.groups?.flatMap(g=>g.keys).length || 0;
  const excluded = Math.max(0,total-included.length);
  const busy = c.loading || !!c.testing || c.saving;
  const eligibleMeasured = measured.filter(k=>k.use);
  const tested = eligibleMeasured.length > 0;
  const fastest = [...eligibleMeasured].sort((a,b)=>c.tests[a.id].ms-c.tests[b.id].ms)[0];
  const best = [...eligibleMeasured].sort((a,b)=>c.tests[b.id].score-c.tests[a.id].score)[0];
  const counts = {easy: tested ? tr('{n} results this session').replace('{n}',eligibleMeasured.length) : tr('Health-based suggestion'),
    best: best ? tr('{n} of {total} right').replace('{n}',c.tests[best.id].score).replace('{total}',c.tests[best.id].total) : tr('Needs quality tests'),
    fast: fastest ? `${c.tests[fastest.id].ms} ms` : tr(rows.some(k => k.perf?.passive?.ttft?.n || k.perf?.benchmark?.ttft?.n) ? 'Uses recent response times' : 'Needs speed tests'),
    cheap: c.freeOnly ? `${rows.length} ${tr('eligible models')}` : tr('Known prices first')};
  const noModels = !c.loading && total > 0 && c.groups.every(g => g.keys.every(k => !k.model));
  const change = same ? tr('Same as your saved chain.') : [changes.added.length ? tr('Adds {n}').replace('{n}', changes.added.length) : '', changes.removed.length ? tr('Removes {n}').replace('{n}', changes.removed.length) : '', changes.reordered ? tr('New order') : ''].filter(Boolean).join(' · ');
  const held = el.contains(document.activeElement) || policy.contains(document.activeElement) ? focusSelector(document.activeElement) : '';
  if (held) ukRefocus = held;
  const status = c.testing ? tr('{n} of {total} done').replace('{n}',c.testing.done).replace('{total}',c.testing.total) : tested ? tr('{n} results this session').replace('{n}',eligibleMeasured.length) : tr('Not tested');
  const modeLabel = UK_GOALS.find(x=>x[0]===c.mode)?.[1] || 'Balanced';
  const costNotice = c.freeOnly ? 'Only this proposal excludes paid routes. Your saved chain is unchanged.' : 'Paid routes may be included. Tests may incur charges.';
  el.innerHTML = `<section class="uk-guided-panel">
    <div class="row uk-guide-title"><h2 class="grow">${esc(tr('Routing priority'))}</h2>
      <label class="check"><input type="checkbox" id="ukFreeOnly" ${c.freeOnly?'checked':''} ${busy?'disabled':''}>${esc(tr('Only suggest free models'))}</label>
    </div>
    <div class="uk-goals" role="group" aria-label="${esc(tr('Choose a priority'))}">${UK_GOALS.map(([id,label,desc,ico])=>`<button type="button" data-act="ukGoal" data-mode="${id}" aria-pressed="${id===c.mode}" ${busy?'disabled':''}>${routeIcon(ico)}<span><b>${esc(tr(label))}</b><small>${esc(tr(desc))}</small></span></button>`).join('')}</div>
    <div class="row uk-test-row">
      <span class="uk-cost-note ${c.freeOnly?'muted':'s-rate_limited'}">${routeIcon('M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 11v5m0-9v.3')}${esc(tr(costNotice))}</span>
      <span class="small muted grow" role="status">${esc(status)}</span>
      <button class="btn primary" data-act="ukReviewTest" ${busy||!included.some(setupCanTest)?'disabled':''}>${esc(tr('Review & test'))}${routeIcon('M4 12h16m-6-6 6 6-6 6')}</button>
    </div>
    ${c.error?`<p class="small muted">${esc(tr('Could not load saved keys.'))} <button class="btn sm" data-act="ukRetry">${esc(tr('Retry'))}</button></p>`:''}</section>
    <section class="panel uk-suggested"><div class="row"><h2 class="grow">${esc(tr('Suggested fallback chain'))}</h2><span class="tag">${esc(tr(modeLabel))}${same || busy ? '' : ' · ' + esc(tr('Unsaved'))}</span></div>

    <div class="row uk-proposal-info"><span class="muted grow">${esc(counts[c.mode])}</span><button class="btn link" data-act="ukManual" ${busy?'disabled':''}>${esc(tr(tested ? 'View test results' : 'Manual editor'))} ${routeIcon('M9 18l6-6-6-6')}</button></div>
    <div class="uk-flow${included.length===4?' uk-four':''}">${included.map((k,i)=>`<div class="uk-flow-card"><div class="row"><span class="uk-route-number">${i+1}</span><span class="grow"></span>${setupHealth(k,c.tests[k.id])}</div>
      <div class="uk-identity"><span aria-hidden="true">${esc(Array.from(k.providerName || k.name)[0] || '')}</span>
        <div><b>${esc(k.name)}</b><div class="small muted">${esc([providerBit(k.name,k.providerName),k.model].filter(Boolean).join(' · '))}</div></div>
      </div><div class="uk-flow-evidence"><b${!c.tests[k.id] && !c.testing && !tested ? ' class="sr-only"' : ''}>${isMeasured(c.tests[k.id])?`${c.tests[k.id].ms} ms`:esc(c.testing?.now.has(k.id)?tr('Testing…'):c.tests[k.id]?`${tr('Test failed')}${tr(': ')}${tr(c.tests[k.id].message)}`:tr('Not tested'))}</b>
      ${isMeasured(c.tests[k.id]) ? `<small>${esc(tr('{n} of {total} right').replace('{n}', c.tests[k.id].score).replace('{total}', c.tests[k.id].total))}</small>` : ''}
      <small>${esc(setupPrice({...k,test:c.tests[k.id]}))}</small></div><small class="uk-why">${esc(sentence(k.why, k.whyValues))}</small></div>`).join('') || `<div class="empty">${esc(tr(c.loading?'Loading…':noModels?'Choose a model for these keys first.':c.freeOnly?'No zero-priced models found. Choose another priority or add a free model.':'Add a saved key or let InfinityKeys suggest an order.'))}${noModels ? ` <button class="btn sm" data-act="chainPick">${esc(tr('Add from saved keys'))}</button>` : ''}</div>`}</div>
    ${changes.removed.length && !c.loading ? `<div class="uk-leaving"><b>${esc(tr('Will leave the chain'))}</b><ul class="leaving small">${changes.removed.map(k => `<li><b>${esc(k.name)}</b> · ${esc(sentence(k.reason, k.reasonValues))}</li>`).join('')}</ul></div>` : ''}
    <div class="row uk-save-row"><span class="small muted grow">${esc(c.groups ? `${change}${same ? '' : ` · ${tr('Nothing changes until you save.')}`}` : tr('Preview only · current chain unchanged'))}</span><button class="btn" data-act="ukCancelDraft" ${busy?'disabled':''}>${esc(tr('Cancel'))}</button><button class="btn primary" data-act="ukSaveDraft" ${busy||!included.length||same?'disabled':''}>${routeIcon('M5 12l5 5L20 6')}${esc(tr('Save fallback chain'))}</button></div>

    </section>`;
  policy.innerHTML = `<h2>${esc(tr('Routing policy'))}</h2>
    <div class="uk-policy-row"><b>${esc(tr('Paid fallback'))}</b><span class="${c.freeOnly?'s-valid':'muted'}">${esc(tr(c.freeOnly?'Excluded from proposal':'May be included'))}</span></div>
    <div class="uk-policy-row"><b>${esc(tr('Eligible routes'))}</b><span>${included.length} / ${total}</span></div>
    <div class="uk-policy-row"><b>${esc(tr('Unverified cost'))}</b><span>${esc(tr(c.freeOnly?'Excluded':'Possible'))}</span></div>
    <p class="small muted">${esc(tr('Applies to this proposal only. Providers may charge for tests.'))}</p>
    ${excluded ? `<button class="btn link" data-act="ukManual" ${busy?'disabled':''}>${excluded} ${esc(tr(excluded === 1 ? 'excluded key' : 'excluded keys'))} · ${esc(tr('Review all keys'))}</button>` : ''}`;
  $('#ukFreeOnly')?.addEventListener('change', e=>{ if (!ukDraftActive(c)||busy) return; c.freeOnly=e.target.checked; rankUkDraft(); drawUkDraft('#ukFreeOnly'); });
  if (focus) ukRefocus = focus;
  if (!ukRefocus) return;
  if (![document.body, main].includes(document.activeElement) && !el.contains(document.activeElement)) { ukRefocus = ''; return; }   // the keyboard is somewhere else by now
  const again = el.querySelector(ukRefocus) || policy.querySelector(ukRefocus);
  if (again && !again.disabled) { ukRefocus = ''; again.focus({ preventScroll: true }); }
}
async function saveUkDraft() {
  const c=ukDraft;
  if(!ukDraftActive(c)||c.loading||c.testing||c.saving||!c.rows.some(k=>k.use)) return;
  const selected=c.rows.filter(k=>k.use), ids=selected.map(k=>k.id), leaving=chainChanges(c.groups,c.rows);
  if(!await confirmLeaving(leaving)||!ukDraftActive(c)||c.testing||c.saving) return;
  c.saving=true; drawUkDraft();
  try {
    const fresh=await call('chain:options',c.slot);
    if(!ukDraftActive(c)) return;
    const current=new Map(fresh.flatMap(g=>g.keys).map(k=>[k.id,k]));
    const goes=chainChanges(fresh,selected).removed.map(k=>k.id), agreed=new Set(leaving.removed.map(k=>k.id));
    if(selected.some(k=>!current.has(k.id)||current.get(k.id).model!==k.model)||goes.some(id=>!agreed.has(id))) {
      ukDraft=null; toast(tr('The keys changed. Review your proposal again.')); return loadUkDraft();
    }
    await safely(()=>call('chain:order',{keyIds:ids,slot:c.slot,freeOnly:c.freeOnly}),tr('Fallback chain saved'));
    if(!ukDraftActive(c)) return;
    ukDraft=null; await refresh();
  } catch {
    if(ukDraftActive(c)) { c.saving=false; drawUkDraft(); }
  }
}

const CHAIN_WINS = [['fast', 'Fastest'], ['best', 'Top score'], ['free', 'Best free'], ['cheap', 'Lowest estimate'], ['sale', 'On sale'], ['uncensored', 'Uncensored']];
const PRIORITIES = [
  ['easy', 'Balanced', 'M4 12l5 5L20 6'],
  ['best', 'Best', 'M12 3l3 6 7 1-5 5 1 6-6-3-6 3 1-6-5-5 7-1z'],
  ['fast', 'Fastest', 'M14 2L4 14h7l-1 8 10-13h-7z'],
  ['cheap', 'Cheapest', 'M12 2v20m5-15h-7a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H6'],
  ['freeOnly', 'Free only', 'M3 4h9l10 10-8 8L3 11zM8 8h.1'],
];
const CHAIN_MODES = [['keep', 'Keep my order'], ['free', 'Free tier first'], ['sale', 'On sale'], ['uncensored', 'Uncensored']];
const CHAIN_MODE_NOTES = {
  easy: 'Keys that have answered come first, then reliability and speed. Without figures, healthy keys lead and providers take turns.',
  keep: 'Your current order stays as it is, and your other keys are added after it.',
  fast: 'Shortest response time first. A single test may vary with traffic.',
  best: 'Most correct answers first, then speed. Eight questions are a sample of quality.',
  freeOnly: 'Only zero-priced models or zero-price overrides. Free allowances, paid and unknown prices are excluded. Applies to this proposal only.',
  free: 'Free keys come first, best ones on top. Paid keys are the backup.',
  cheap: 'Lowest known price first, then reliability and speed. Unknown prices come last. Actual bills vary.',
  sale: 'Keys whose model is at least 50% off right now come first, then the cheapest of the rest.',
  uncensored: 'Your uncensored keys come first, best ones on top. The rest are the backup.',
};
const testsOf = (groups) => {
  if (chainTests.profile !== state.profile?.id) chainTests = { profile: state.profile?.id, byKey: {} };
  // A result belongs to the model that was tested: choosing another model for the key drops it.
  return Object.fromEntries(groups.flatMap(g => g.keys).filter(k => chainTests.byKey[k.id]?.for === k.model).map(k => [k.id, chainTests.byKey[k.id]]));
};
function orderChainSetup(mode, focus) {
  const c = chainSetup;
  if (!c || c.testing) return;
  c.mode = mode; c.adjusted = false; c.tests = testsOf(c.groups);
  c.rows = suggestChain(c.groups, mode, c.tests, c.uncensored);
  for (const k of c.rows) if (c.excluded.has(k.id)) k.use = false;
  renderChainSetup(focus);
}
const costText = (t) => (!Number.isFinite(t.cost) ? tr('price unknown') : t.cost === 0 ? tr('no cost') : tr('about ${n} per 1,000 tests').replace('{n}', (t.cost * 1000).toFixed(t.cost < 0.00001 ? 5 : 2)));
const saleText = (x) => (x.until ? tr('{n}% off until {time}').replace('{n}', x.percent).replace('{time}', new Date(x.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
  : tr('{n}% under list price').replace('{n}', x.percent));
function setupHealth(k, result) {
  if (k.offline) return badge('unchecked');
  if (!result) return badge(k.state, k.id);
  const ok = isMeasured(result);
  const label = tr(ok ? 'Answered' : 'Test failed');
  return `<span class="badge ${ok ? 's-valid' : 's-error'}" title="${esc(oneKeyState(STATE_LABEL[k.state] ? k.state : 'unchecked'))}">${esc(label)}</span>`;
}
const setupCanTest = k => !!k.model && !k.offline;
const isMeasured = t => Number.isFinite(t?.ms);
function setupPrice(k) {
  if (k.test?.cost > 0) return costText(k.test);
  if (k.zeroPrice) return tr(k.price.source === 'override' ? 'Zero-price override' : 'Listed as free');
  if (k.price?.source === 'free tier') return tr('Free tier · limits may apply');
  if (k.price) return tr('~${in} in / ${out} out per 1M tokens').replace('{in}', rate(k.price.in)).replace('{out}', rate(k.price.out));
  return tr('price unknown');
}
function setupEvidence(k, t, testing) {
  if (testing?.now.has(k.id)) return tr('Testing…');
  if (k.offline) return tr('Server offline · test unavailable');
  if (!k.model) return tr('No model is set for this key.');
  if (t && !isMeasured(t)) return `${tr('Test failed')}${tr(': ')}${tr(t.message)}`;
  const parts = isMeasured(t) ? [`${t.ms} ms`, tr('{n} of {total} right').replace('{n}', t.score).replace('{total}', t.total)] : [tr('Not tested')];
  parts.push(setupPrice({ ...k, test: t }));
  if (t?.sale) parts.push(saleText(t.sale));
  return parts.join(' · ');
}
function renderChainSetup(focus = '') {
  const el = $('#chainSetup'); if (!el) return;
  const { rows, mode, modes, groups, tests, testing, uncensored, adjusted } = chainSetup;
  const top = focus.startsWith('[data-mode') ? 0 : el.querySelector('.setup-list')?.scrollTop || 0;
  const visible = new Set(rows.filter(k => !k.offline).map(k => k.id));
  const applicable = Object.fromEntries(Object.entries(tests).filter(([id]) => visible.has(id)));
  const wins = testWinners(groups, applicable, uncensored);
  const measured = rows.filter(k => isMeasured(applicable[k.id]));
  const ticked = rows.filter(k => k.use && setupCanTest(k)).length;
  const needs = id => testing ? 'Wait for the test to finish.' :
    id === 'uncensored' && !uncensored.size ? 'None of these keys is marked uncensored.' :
    id === 'sale' && !wins.sale ? 'None of the tested keys is on sale right now.' : '';
  const choice = ([id, label, icon]) => `<button type="button" data-act="chainSetupMode" data-mode="${id}" aria-pressed="${id === mode}" ${needs(id) ? `disabled title="${esc(tr(needs(id)))}"` : ''}>${icon ? routeIcon(icon) : ''}${esc(tr(label))}</button>`;
  const pending = ['fast', 'best'].includes(mode) && !measured.length && !rows.some(k => k.perf?.passive || k.perf?.benchmark);
  const reason = adjusted ? 'Manual order. Choose a priority to rank again.' : pending ? 'No results yet. Showing health order until you run a test.'
    : CHAIN_MODE_NOTES[mode];
  const review = testing ? tr('{n} of {total} done').replace('{n}', testing.done).replace('{total}', testing.total)
    : tr(measured.length ? 'Test again' : 'Review tests');
  let n = 0;
  el.innerHTML = `<div class="setup-controls"><h3>${esc(tr('1. Choose a priority'))}</h3>
    <div class="setup-priorities" role="group" aria-label="${esc(tr('Choose a priority'))}">${PRIORITIES.map(choice).join('')}</div>
    <div class="seg" role="group" aria-label="${esc(tr('Other options'))}">${modes.map(choice).join('')}</div>
    <div class="setup-test">
      <div class="grow"><b>${esc(tr('2. Compare keys'))}</b> <span class="small muted" role="status">${esc(tr('{n} results this session').replace('{n}', measured.length))}</span>
      <div class="small muted">${esc(tr('Optional. One 8-question prompt per selected model, up to 30 seconds. Charges may apply.'))}</div></div>
      <button type="button" class="btn sm" data-act="chainSetupTest" ${testing || !ticked ? 'disabled' : ''}>${esc(review)}</button></div>
    </div><div class="setup-order"><h3>${esc(tr('3. Review your chain'))}</h3>
    <div class="small muted setup-reason" role="status">${esc(tr(reason))}</div>
    <div class="setup-list">${rows.length ? rows.map(k => `<div class="setup-row ${k.use ? '' : 'off'}" data-setup-row="${esc(k.id)}" draggable="${!testing}">
      <span class="setup-pos">${k.use ? ++n : '–'}</span>
      <label class="setup-key"><input type="checkbox" data-setup-key="${esc(k.id)}" ${k.use ? 'checked' : ''} ${testing ? 'disabled' : ''}>
        <span class="grow"><b>${esc(k.name)}</b> <span class="small muted">${esc([providerBit(k.name, k.providerName), k.model].filter(Boolean).join(' · '))}</span>
        <span class="small muted setup-why">${esc(setupEvidence(k, tests[k.id], testing))}</span>
        ${testing || adjusted ? '' : `<span class="small muted setup-reasoned">${esc(sentence(k.why, k.whyValues))}</span>`}
        <span class="setup-tags">${CHAIN_WINS.filter(([id]) => wins[id] === k.id).map(([, label]) => `<span class="tag setup-win">${esc(tr(label))}</span>`).join('')}${k.test?.sale && wins.sale !== k.id ? `<span class="tag">${esc(tr('On sale'))}</span>` : ''}${k.test?.cheap && wins.cheap !== k.id ? `<span class="tag">${esc(tr('Cheap'))}</span>` : ''}</span></span></label>
      ${setupHealth(k, tests[k.id])}${grip(k.name, testing)}</div>`).join('') :
      `<p class="small muted">${esc(tr('No zero-priced models found. Choose another priority or add a free model.'))}</p>`}</div></div>`;
  el.querySelector('.setup-list').scrollTop = top;
  el.querySelectorAll('[data-setup-key]').forEach(x => x.addEventListener('change', () => {
    const id = x.dataset.setupKey;
    rows.find(k => k.id === id).use = x.checked;
    if (x.checked) chainSetup.excluded.delete(id);
    else chainSetup.excluded.add(id);
    renderChainSetup(`[data-setup-key="${CSS.escape(id)}"]`);
  }));
  if (focus) el.querySelector(focus)?.focus();
  const canRoute = !testing && measured.some(k => k.use);
  modalForm.querySelector('.setup-routes').hidden = !canRoute;
  if (!testing && !canRoute) $('#chainSetupRoutes').checked = false;
  const save = modalForm.querySelector('button[value="use"]');
  save.disabled = !n || !!testing;
  save.textContent = n === 1 ? tr('Save chain · 1 key') : tr('Save chain · {n} keys').replace('{n}', n);
  const { removed } = chainChanges(groups, rows);
  $('#chainSetupDrop').textContent = !removed.length ? '' : `${removed.length === 1 ? tr('1 key will leave the chain. It stays in your vault.') : tr('{n} keys will leave the chain. They stay in your vault.').replace('{n}', removed.length)} ${removed.map(k => k.name).join(', ')}`;
}
// Ask on every send, including retries. Only display the destination origin, never URL credentials or paths.
async function reviewTest(rows, batch = false) {
  if (!state || state.locked || state.sealed || $('#testReview')) return false;
  const epoch = sessionEpoch;
  const keys = new Map(state.keys.map(key => [key.id, key]));
  const targets = rows.map(row => {
    const key = keys.get(row.id);
    if (!key) return null;
    let origin = '';
    try {
      const url = new URL(key.baseUrl);
      if (['http:', 'https:'].includes(url.protocol)) origin = url.origin;
    } catch { /* Built-in providers may have no custom endpoint. */ }
    const status = key.status?.state || 'unchecked';
    const statusText = oneKeyState(STATE_LABEL[status] ? status : 'unchecked');
    const override = batch && row.zeroPrice && row.price?.source === 'override';
    const listedFree = batch && row.zeroPrice && !override && !(row.test?.cost > 0);
    const price = tr(override ? 'Your price override is zero. Provider charges may still apply.' : listedFree ? 'Listed as free' : 'Charges possible');
    return `<li><b>${esc(key.name)}</b><span>${esc([row.providerName || key.provider, row.model, origin].filter(Boolean).join(' · '))}</span>
      <span class="${status !== 'valid' || !listedFree ? 'review-warning' : ''}">${esc(statusText)} · ${esc(price)}</span></li>`;
  });
  if (targets.includes(null)) return false;
  return testReviewDialog(`<h2 id="testReviewTitle">${esc(tr('Review test requests'))} · ${rows.length}</h2>
    <p>${esc(tr(batch ? 'Each selected key can send one prompt with eight questions. Keys without a valid result may be checked first.' : 'Send one short prompt to the selected provider and model.'))}</p>
    <div id="testReviewCost">
      <p class="review-warning">${esc(tr('Providers may charge for these requests. Confirm only if you trust the listed destinations.'))}</p>
      ${batch && rows.some(row => (keys.get(row.id).status?.state || 'unchecked') === 'unchecked') ? `<p class="small">${esc(tr('An unchecked model on your own server may receive the prompt without a successful health check.'))}</p>` : ''}
    </div>
    <ul tabindex="0">${targets.join('')}</ul>`, 'Confirm and send', epoch);
}
/** One consent window for every test that sends something. Resolves true only for the send button, in the same session. */
function testReviewDialog(body, sendLabel, epoch) {
  if ($('#testReview') || !sessionActive(epoch)) return false;
  const dialog = document.createElement('dialog');
  dialog.id = 'testReview';
  dialog.setAttribute('aria-labelledby', 'testReviewTitle');
  dialog.setAttribute('aria-describedby', 'testReviewCost');
  dialog.innerHTML = `<form method="dialog">
    ${body}
    <div class="foot"><button class="btn" value="cancel" autofocus>${esc(tr('Cancel'))}</button>
      <button class="btn primary" value="send">${esc(tr(sendLabel))}</button></div></form>`;
  document.body.appendChild(dialog);
  const answer = new Promise(resolve => dialog.addEventListener('close', () => {
    dialog.remove();
    resolve(dialog.returnValue === 'send' && sessionActive(epoch));
  }, { once: true }));
  dialog.showModal();
  return answer;
}

/** Quiz every ticked key at the same time, so the whole run is over in about 30 seconds however many there are.
 *  Only one run at a time, whichever button started it. Its results are kept while this profile stays unlocked, so
 *  leaving the page or closing the dialog doesn't waste a test that may have cost money. */
async function testChainKeys(c = chainSetup, inline = false) {
  if (!c || c.testing || c.saving) return;
  const active = () => inline ? ukDraftActive(c) : chainSetup === c && modal.open && !!$('#chainSetup') && !state?.locked;
  const picked = c.rows.filter(k => k.use && setupCanTest(k)); if (!picked.length || !active()) return;
  const slot = c.slot, freeOnly = inline ? c.freeOnly : c.mode === 'freeOnly';
  if (!await reviewTest(picked, true) || !active() || chainTesting()) return;
  testsOf(c.groups);
  const results = chainTests;   // locking or switching profile leaves this run's answers behind
  const run = chainRun = { epoch: sessionEpoch, results, done: 0, total: picked.length, now: new Set(picked.map(k => k.id)) };
  const live = () => chainRun === run && chainTesting() === run;
  const draw = () => {
    if (ukDraftActive(ukDraft) && ukDraft.groups) { ukDraft.tests = testsOf(ukDraft.groups); drawUkDraft(); }
    if (chainSetup && modal.open && $('#chainSetup')) { chainSetup.tests = testsOf(chainSetup.groups); renderChainSetup(); }
  };
  for (const k of picked) delete results.byKey[k.id];
  draw();
  await Promise.all(picked.map(async (k) => {
    let r;
    try { r = await call('chain:test', { keyId: k.id, slot, model: k.model, freeOnly }); }
    catch { r = { code: 'stopped', message: 'The test could not run. Check the gateway and try again.' }; }
    if (!live()) return;
    results.byKey[k.id] = { ...r, for: k.model };
    run.now.delete(k.id); run.done++; draw();
  }));
  if (!live()) return;
  chainRun = null;
  // The checks may have changed a key's state, so both places start again from what is saved now.
  const d = ukDraft, dialog = chainSetup && modal.open && $('#chainSetup') ? chainSetup : null;
  if (ukDraftActive(d) && d.groups) {
    const groups = await call('chain:options', d.slot).catch(() => null);
    if (ukDraftActive(d) && !d.saving) { if (groups) d.groups = groups; rankUkDraft(); drawUkDraft(inline && d === c ? '[data-act="ukReviewTest"]' : ''); }
  }
  if (dialog) {
    const groups = await call('chain:options', dialog.slot).catch(() => null);
    if (chainSetup === dialog && modal.open && $('#chainSetup')) { if (groups) dialog.groups = groups; orderChainSetup(dialog.mode, dialog === c ? '[data-act="chainSetupTest"]' : ''); }
  }
}
async function chainSetupModal(seed = null) {
  const epoch = sessionEpoch;
  const slot = ukSlot;   // the universal key this dialog was opened for
  const groups = await safely(() => call('chain:options', slot)); if (!groups) return;
  if (!sessionActive(epoch) || slot !== ukSlot) return;
  if (!groups.length) return chainPickModal();   // nothing to order yet: that dialog offers Add a key and Paste keys
  const started = groups.some(g => g.keys.some(k => k.inChain));
  const mode = seed && ukDraftActive(seed) ? (seed.freeOnly ? 'freeOnly' : seed.mode) : started && !groups.some(g => g.keys.some(k => k.model && !k.offline)) ? 'keep' : 'easy';
  const tests = testsOf(groups);
  const uncensored = new Set(state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === 'uncensored').map(k => k.id));
  for (const id of uncensored) if (!groups.some(g => g.keys.some(k => k.id === id))) uncensored.delete(id);
  chainSetup = { slot, groups, mode, tests, excluded: new Set(), adjusted: false, uncensored, get testing() { return chainTesting(); }, modes: started ? CHAIN_MODES : CHAIN_MODES.slice(1), rows: suggestChain(groups, mode, tests, uncensored) };
  if (seed && ukDraftActive(seed)) {
    const order = new Map(seed.rows.map((k,i)=>[k.id,i]));
    const use = new Set(seed.rows.filter(k=>k.use).map(k=>k.id));
    chainSetup.rows.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
    for (const k of chainSetup.rows) k.use=use.has(k.id);
  }
  if (modal.open) modal.close('cancel');
  modal.classList.add('wide');
  modal.returnValue = 'cancel';
  modalForm.innerHTML = `<h2>${esc(tr('Set up the fallback chain'))} · ${esc(ukNow().name)}</h2>
    <p class="small muted">${esc(tr('Drag to reorder, or press ↑ ↓'))} · ${esc(tr('Nothing changes until you save.'))}</p>
    <div id="chainSetup"></div>
    <label class="check small setup-routes" hidden><input type="checkbox" id="chainSetupRoutes"> <span>${esc(tr('Also use these results for smart routing (ik:fast, ik:best, ik:cheap and ik:free). This replaces any order you set there.'))}</span></label>
    <p class="small" id="chainSetupDrop" role="status"></p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr('Cancel'))}</button><button class="btn primary" value="use"></button></div>`;
  renderChainSetup();
  // Keys that would leave are named and agreed to while the dialog is still open, so saying no loses nothing.
  modalForm.querySelector('button[value="use"]').addEventListener('click', async e => {
    const c = chainSetup, changes = c && chainChanges(c.groups, c.rows); if (!changes?.removed.length) return;
    e.preventDefault();
    if (await confirmLeaving(changes) && chainSetup === c && modal.open && sessionActive(epoch) && !c.testing) modal.close('use');
  });
  modal.showModal();
  modal.onclose = async () => {
    modal.onclose = null;
    if (modal.returnValue !== 'use' || !sessionActive(epoch) || !chainSetup || chainSetup.testing || chainSetup.slot !== ukSlot) {
      if (ukDraftActive(ukDraft) && !ukDraft.testing) { rankUkDraft(); drawUkDraft(); }
      return;
    }
    const freeOnly = chainSetup.mode === 'freeOnly';
    const keyIds = chainSetup.rows.filter(k => k.use).map(k => k.id);
    if (!keyIds.length) return;
    const routed = new Set(chainSetup.rows.filter(k => k.use && !k.offline).map(k => k.id));
    const routes = modalForm.querySelector('#chainSetupRoutes').checked ? smartRoutes(chainSetup.groups, chainSetup.tests, id => routed.has(id)) : {};
    await safely(async () => {
      await call('chain:order', { keyIds, slot, freeOnly });
      for (const [alias, entries] of Object.entries(routes)) await call('routes:set', { alias, entries });
    }, tr(Object.keys(routes).length ? 'Fallback chain and smart routing saved' : 'Fallback chain saved'));
    ukDraft = null; refresh();
  };
}

// ---- Monitor agent picker: universal key, saved API keys, or a signed-in subscription CLI
let monOpts = null;
function monOptionById(id) {
  if (!monOpts) return null;
  if (id === 'universal') return monOpts.universal;
  for (const g of monOpts.keys) { const k = g.keys.find(x => x.id === id); if (k) return { ...k, defaultModel: g.defaultModel, models: g.defaultModel ? [g.defaultModel] : [], available: true }; }
  const sub = monOpts.subscriptions.find(x => x.id === id); if (sub) return { ...sub, available: sub.installed };
  return null;
}
function monitorReady(o) {
  const cur = monOptionById(o.choice.agent);
  if (!cur) return false;
  if (o.choice.agent === 'universal') return o.universal.available && o.gatewayRunning;
  return cur.available !== false;
}
function renderMonPicker() {
  const el = $('#monPicker'); if (!el || !monOpts) return;
  const o = monOpts; const sel = o.choice.agent; const cur = monOptionById(sel);
  const radio = (id, body, disabled = false) => `<label class="mon-opt ${sel === id ? 'on' : ''} ${disabled ? 'off' : ''}"><input type="radio" name="monAgent" value="${esc(id)}" ${sel === id ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${body}</label>`;
  const status = (st) => `<span class="badge ${st === 'ready' ? 's-valid' : st === 'not signed in' ? 's-rate_limited' : 's-unchecked'}">${esc(tr(st === 'ready' ? 'Signed in' : st === 'not signed in' ? 'Not signed in' : 'Not installed'))}</span>`;
  const models = cur?.models || [];
  el.innerHTML = `<h2 data-i18n="Agent">Agent</h2>
    <div class="mon-group"><div class="small muted">InfinityKeys</div>
      ${radio('universal', `<span class="grow"><b data-i18n="Universal key">Universal key</b> <span class="small muted" data-i18n="auto-failover across your fallback chain: if one provider runs out, the next one answers">auto-failover across your fallback chain: if one provider runs out, the next one answers</span></span>
        ${o.universal.available ? (o.gatewayRunning ? '<span class="badge s-valid" data-i18n="Ready">Ready</span>' : '<span class="badge s-rate_limited" data-i18n="Gateway off">Gateway off</span>') : '<span class="badge s-unchecked" data-i18n="Chain empty">Chain empty</span>'}`)}</div>
    <div class="mon-group"><div class="small muted" data-i18n="Subscriptions (uses your existing login, no API key)">Subscriptions (uses your existing login, no API key)</div>
      ${o.subscriptions.map(x => radio(x.id, `<span class="grow"><b>${esc(x.name)}</b> <span class="small muted">${esc(tr(x.plan))}</span>${x.hint ? `<div class="small muted">${esc(tr(x.hint))}</div>` : ''}</span>${status(x.status)}`, !x.installed)).join('')}</div>
    <div class="mon-group"><div class="small muted" data-i18n="API keys you've saved">API keys you've saved</div>
      ${o.keys.length ? o.keys.map(g => g.keys.map(k => radio(k.id, `<span class="grow"><b>${esc(g.providerName)}</b> · ${esc(k.name)} <span class="mono small muted">${esc(k.masked)}</span>${k.notes ? `<div class="small muted notes-snip" title="${esc(k.notes)}">${esc(noteSnippet(k.notes))}</div>` : ''}</span>${badge(k.state, k.id)}`)).join('')).join('')
        : `<div class="small muted">${esc(tr('No chain-ready keys yet.'))} <button class="btn sm" data-act="add" data-i18n="Add a key">Add a key</button></div>`}</div>
    <div class="row" data-style="margin-top:10px"><label for="monModel" class="small muted" data-style="margin:0" data-i18n="Model">Model</label>
      <input type="text" id="monModel" list="monModels" value="${esc(o.choice.model || '')}" placeholder="${esc(cur?.defaultModel ? trf('default: {model}', { model: cur.defaultModel }) : tr('default (the agent picks)'))}" data-style="max-width:280px">
      <datalist id="monModels">${models.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
      <span class="small muted" data-i18n="Optional. Leave blank for the default.">Optional. Leave blank for the default.</span></div>`;
}

// ---- Appearance: one layout with profile-specific colors and accessibility settings.
function appearancePanel() {
  const a = window.IKTheme.current();
  const standard = ['system', 'light', 'dark', 'steel', 'colorblind'];
  const legacy = standard.includes(a.theme) ? a.savedTheme : a.theme;
  const seg = (key, label, opts) => `<div class="muted small" id="label-${key}">${esc(tr(label))}</div>
    <div><div class="seg" role="group" aria-labelledby="label-${key}">${opts.map(([v, l]) => `<button type="button" id="app-${key}-${v}" data-act="appSet" data-key="${key}" data-val="${v}" aria-pressed="${a[key] === v}">${esc(tr(l))}</button>`).join('')}</div></div>`;
  const style = getComputedStyle(document.documentElement);
  const btn = style.getPropertyValue('--btn1').trim().split(',').map(v => Number(v).toString(16).padStart(2, '0')).join('');
  const color = (id, label, fallback) => {
    const value = a[id] || fallback;
    return `<label class="app-color"><span>${esc(tr(label))}</span><input type="color" aria-describedby="colorHelp" id="${id}" value="${esc(value)}"><code aria-hidden="true">${esc(value)}</code></label>`;
  };
  return `${secH('appearance', 'Appearance')}
    <div class="kv app-mode">
      ${seg('theme', 'Color mode', [['light', 'Light'], ['dark', 'Dark'], ['steel', 'Steel'], ['system', 'Follow system']])}
    </div>
    <fieldset class="app-colors"><legend>${esc(tr('Custom colors'))}</legend>
      ${color('buttonColor', 'Primary buttons', document.documentElement.dataset.theme === 'dark' ? '#594bcf' : '#' + btn)}
      ${color('linkColor', 'Links and selections', style.getPropertyValue('--link').trim())}
    </fieldset>
    <p class="small muted" id="colorHelp">${esc(tr('Colors adjust automatically for contrast.'))}</p>
    <div class="kv">
      ${seg('fontSize', 'Text size', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']])}
      ${seg('radius', 'Corners', [['sharp', 'Sharp'], ['normal', 'Normal'], ['round', 'Round']])}
      <div class="muted small" data-i18n="Background effects">Background effects</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="appEffects" ${a.effects ? 'checked' : ''}> <span data-i18n="Starfield, glows and blur (turn off for a calmer, faster look)">Starfield, glows and blur (turn off for a calmer, faster look)</span></label></div>
      <div class="muted small">${esc(tr('Accessibility'))}</div>
      <label class="check"><input type="checkbox" id="appAccessible" ${a.theme === 'colorblind' ? 'checked' : ''}> ${esc(tr('Use the colorblind palette'))}</label>
    </div>
    <div class="row app-reset">
      ${legacy ? `<button class="btn sm" type="button" id="appSaved" data-act="appSet" data-key="theme" data-val="${esc(legacy)}" aria-pressed="${a.theme === legacy}">${esc(tr('Saved theme'))} · ${esc(legacy.replaceAll('-', ' '))}</button>` : ''}
      <button class="btn sm" type="button" id="resetAppearance" data-act="resetAppearance">${esc(tr('Reset appearance'))}</button></div>`;
}
async function setAppearance(patch) {
  const el = $('#appearancePanel');
  const next = await safely(() => call('appearance:set', patch));
  if (!next || !el?.isConnected) return;
  window.IKTheme.apply(next);
  const focused = el.contains(document.activeElement) ? document.activeElement.id : '';
  el.innerHTML = appearancePanel();
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  if (patch.buttonColor === null) toast(tr('Appearance reset'));
}
// Cancel comes first in every dialog, so the browser would treat Enter in a field as Cancel and drop what was typed.
// Enter means the main button instead; in a search box, or when there is no main button, it does nothing.
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
  if (!e.target.matches?.('dialog[open] form input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file])')) return;
  e.preventDefault();
  if (e.target.type === 'search') return;
  const form = e.target.form;
  const main = [...form.querySelectorAll('button.primary')].find(b => b.type === 'submit' && b.value !== 'cancel');
  if (main && !main.disabled) form.requestSubmit(main);
});
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing) return;
  if (e.key === 'Tab' && !document.querySelector('dialog[open]')) {
    const drawer = $('.sidebar.nav-open');
    const panel = drawer || $('#palette:not([hidden])');
    if (panel) {
      const list = [...panel.querySelectorAll('input, button:enabled')].filter(b => b.checkVisibility({ visibilityProperty: true }));
      const first = list[0], last = list.at(-1);
      if (!panel.contains(e.target) || e.target === (e.shiftKey ? first : last)) {
        e.preventDefault(); (e.shiftKey ? last : first)?.focus(); return;
      }
    }
  }
  const slot = e.target.closest?.('.uk-slots [data-act="ukSlot"]');
  if (slot && !e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    e.preventDefault();
    const keys = [...slot.parentElement.querySelectorAll('button')];
    const i = keys.indexOf(slot);
    keys[{ ArrowLeft: (i + keys.length - 1) % keys.length, ArrowRight: (i + 1) % keys.length, Home: 0, End: keys.length - 1 }[e.key]].click();
    return;
  }
  const tab = !e.metaKey && !e.ctrlKey && !e.altKey && e.target.closest?.('#main [role="tab"]');
  if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
    e.preventDefault();
    const tabs = [...tab.closest('[role="tablist"]').querySelectorAll('[role="tab"]')];
    const at = tabs.indexOf(tab), last = tabs.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[e.key];
    tabs[to].focus(); tabs[to].click();
    return;
  }
  if (e.key === 'Enter' && e.target?.id === 'vaultPass') { e.preventDefault(); $('[data-act=vaultUnlock]')?.click(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const box = $('#palette');
    if (box && !box.hidden) closePalette({ restoreFocus: true }); else openPalette();
    return;
  }
  if (e.key === 'Escape') {
    if (vaultDetailOpen && !document.querySelector('dialog[open], .sidebar.nav-open, #palette:not([hidden]), .row-more[open]') &&
        !e.target.matches?.('select, input, textarea')) { closeVaultDetail(); return; }
    closePalette({ restoreFocus: true });
    closeNavDrawer({ restoreFocus: true });
    const menu = document.querySelector('.row-more[open]');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
  }
  const palBox = $('#palette');
  if (palBox && !palBox.hidden && palBox.contains(e.target) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const items = [...document.querySelectorAll('#palList .pal-item')];
    if (items.length) {
      e.preventDefault();
      palIdx = (palIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((el, idx) => { el.classList.toggle('active', idx === palIdx); el.setAttribute('aria-selected', String(idx === palIdx)); });
      items[palIdx].scrollIntoView({ block: 'nearest' });
      $('#palQ')?.setAttribute('aria-activedescendant', items[palIdx].id);
    }
    return;
  }
  if (e.target.id === 'palQ' && e.key === 'Enter') { e.preventDefault(); ($('#palList .pal-item.active') || $('#palList [data-pal-first]'))?.click(); return; }
});

// ---- small windows: Menu opens the one #nav as a drawer. Mid-width windows: the icon rail names each icon on hover or focus.
const stripMq = window.matchMedia('(max-width: 719px)');
const railMq = window.matchMedia('(min-width: 720px) and (max-width: 959px)');
function openNavDrawer() {
  if (!state || state.locked || state.sealed || !stripMq.matches) return;
  closePalette();
  const side = document.querySelector('.sidebar');
  document.documentElement.style.setProperty('--strip-bottom', `${Math.round(side.getBoundingClientRect().bottom)}px`);
  main.inert = true;
  side.classList.add('nav-open');
  $('#navScrim').hidden = false;
  $('#navMenuBtn').setAttribute('aria-expanded', 'true');
  ($('#nav button.active') || $('#nav button'))?.focus();
}
function closeNavDrawer({ restoreFocus = false, toMain = false } = {}) {
  const side = document.querySelector('.sidebar');
  if (!side?.classList.contains('nav-open')) return;
  main.inert = false;
  side.classList.remove('nav-open');
  $('#navScrim').hidden = true;
  $('#navMenuBtn').setAttribute('aria-expanded', 'false');
  if (restoreFocus) $('#navMenuBtn').focus();
  else if (toMain) main.focus({ preventScroll: true });
}
stripMq.addEventListener('change', () => closeNavDrawer());
function navTip(button) {
  const tip = $('#navTip'); if (!tip) return;
  const label = button && railMq.matches ? button.querySelector('span:not(.ico)')?.textContent.trim() : '';
  tip.hidden = !label;
  if (!label) return;
  const box = button.getBoundingClientRect();
  tip.textContent = label;
  tip.style.setProperty('left', `${Math.round(box.right + 8)}px`);
  tip.style.setProperty('top', `${Math.round(box.top + box.height / 2 - 13)}px`);
}
{
  const nav = $('#nav');
  nav.addEventListener('mouseover', e => navTip(e.target.closest('button')));
  nav.addEventListener('mouseleave', () => navTip(null));
  nav.addEventListener('focusin', e => navTip(e.target.closest('button')));
  nav.addEventListener('focusout', () => navTip(null));
  nav.addEventListener('scroll', () => navTip(null));
  railMq.addEventListener('change', () => navTip(null));
}

(async () => {
  providers = await call('providers:list');
  try { pendingFeed = await call('providers:pending'); } catch { pendingFeed = []; }
  try { storageList = await call('storage:list'); } catch {}
  try { window.IKTheme.apply(await call('appearance:get')); } catch {}
  await refresh();
})();
