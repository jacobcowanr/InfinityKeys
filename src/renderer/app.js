import { clientBrand, orderClientCards } from './client-brands.js';
import { LANGUAGES, readLocale, translate, writeLocale } from './i18n.js';
import { statusLine, providerBit, visibleTags, shortProviderName } from './status-line.js';
import { serverCardParts } from './server-row.js';
import { sidebarUpdateMode, updateControls } from './update-row.js';
import { isPodKey } from './pod-key.js';
import { isUncensored, namedUncensored, tagUncensored } from './uncensored.js';
import { VAULT_TABS, FILEABLE_CATEGORIES, vaultCategory, vaultCategoryCounts } from './vault-categories.js';
import { suggestChain, testWinners, smartRoutes, NEEDS_FIXING } from './chain-setup.js';
import { groupModels, GROUP_LABELS, moderationLabel } from './model-groups.js';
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
let ukSlot = 1;   // which of the three universal keys the Universal Key page shows
const ukNow = () => state?.universals?.find(u => u.slot === ukSlot) || state?.universals?.[0];
const onMac = () => !state?.platform || state.platform === 'darwin';
const thisMachine = () => (onMac() ? 'this Mac' : state.platform === 'win32' ? 'this PC' : 'this computer');
const ThisMachine = () => thisMachine().replace(/^t/, 'T');
const fileManager = () => (onMac() ? 'Finder' : state.platform === 'win32' ? 'File Explorer' : 'the file manager');
const paletteKey = () => (onMac() ? '⌘K' : 'Ctrl K');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function providerSearchPicker(selectId) {
  return `<div class="provider-search-picker"><button type="button" class="btn sm provider-search-trigger" data-provider-search-toggle="${esc(selectId)}" aria-expanded="false">⌕ Search list</button><div class="provider-search-menu" data-provider-search-menu="${esc(selectId)}" hidden><input type="search" id="${esc(selectId)}Search" placeholder="Search providers" autocomplete="off" aria-label="Search providers"><div class="provider-search-results" id="${esc(selectId)}Results" role="listbox" aria-label="Matching providers"></div></div></div>`;
}
function drawProviderSearch(selectId, query = '') {
  const select = $('#' + selectId), results = $('#' + selectId + 'Results');
  if (!select || !results) return;
  const q = String(query || '').trim().toLowerCase();
  if (!q) { results.innerHTML = '<div class="provider-search-hint">Type a provider name to search the list.</div>'; return; }
  const groups = [...select.querySelectorAll('optgroup')].map(g => ({ label: g.label, options: [...g.querySelectorAll('option')] }));
  const ungrouped = [...select.options].filter(o => !o.parentElement.matches('optgroup'));
  if (ungrouped.length) groups.push({ label: '', options: ungrouped });
  let count = 0;
  results.innerHTML = groups.map(group => {
    const matches = group.options.filter(o => `${o.textContent} ${o.value}`.toLowerCase().includes(q));
    if (!matches.length) return '';
    count += matches.length;
    return `${group.label ? `<div class="provider-search-group">${esc(tr(group.label))}</div>` : ''}${matches.slice(0, 50).map(o => `<button type="button" role="option" aria-selected="${o.value === select.value}" class="provider-search-option${o.value === select.value ? ' selected' : ''}" data-provider-search-option="${esc(selectId)}" data-provider-value="${esc(o.value)}">${esc(o.textContent)}</button>`).join('')}`;
  }).join('') || '<div class="provider-search-hint">No providers match that search.</div>';
  if (count > 50) results.insertAdjacentHTML('beforeend', '<div class="provider-search-hint">Showing the first 50 matches.</div>');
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
      <input type="${secret ? 'password' : 'text'}" id="askTxt" maxlength="40" placeholder="${esc(tr(placeholder))}" value="${esc(value)}" autocomplete="off" required>
      ${extraPass ? '<input type="password" id="askTxt2" data-i18n-placeholder="That profile\'s passcode" placeholder="That profile\'s passcode" autocomplete="off" data-style="margin-top:8px" required>' : ''}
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
      <input type="password" id="askPass" autocomplete="current-password" data-i18n-placeholder="App passcode" placeholder="App passcode" required>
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
const I18N_SELECTOR = '[data-i18n], [data-i18n-label], [data-i18n-placeholder], [data-i18n-title], #desktopLanguage';
function applyLocale(root) {
  if (root.nodeType !== 1) return;
  const elements = root.matches(I18N_SELECTOR) ? [root, ...root.querySelectorAll(I18N_SELECTOR)] : root.querySelectorAll(I18N_SELECTOR);
  for (const el of elements) {
    if (el.id === 'desktopLanguage') el.value = locale;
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
document.documentElement.lang = locale;
new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) {
  applyDataStyles(n);
  applyLocale(n);
} }).observe(document.documentElement, { childList: true, subtree: true });
applyDataStyles(document.body);
applyLocale(document.body);

let state = null;
let providers = { providers: [] };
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
let palIdx = 0;
/** Link a key to the Thunder or RunPod server behind it. */
function serverLinkModal(key) {
  const cur = key.server || {};
  const accounts = state.keys.filter(k => ['thundercompute', 'runpod'].includes(k.provider) && k.id !== key.id && !isPodKey(k));
  const host = cur.host || (key.provider === 'runpod' ? 'runpod' : 'thunder');
  const field = (name, label, value, hint = '') => `<label for="sl_${name}">${esc(tr(label))}</label>
    <input type="text" id="sl_${name}" name="${name}" value="${esc(value ?? '')}" placeholder="${esc(hint)}" autocomplete="off" spellcheck="false">`;
  const d = document.createElement('dialog'); d.className = 'pass-dialog';
  d.innerHTML = `<form><h2>${esc(tr('Link server'))}: ${esc(key.name)}</h2>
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
    catch (err) { $d('[data-error]').textContent = err.message; }
  });
  showHost();
  d.showModal();
}

function confirmModal({ title, body = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'pass-dialog';
    d.innerHTML = `<form method="dialog"><h2>${esc(tr(title))}</h2>${body ? `<p class="small muted">${body}</p>` : ''}
      <div class="row" data-style="margin-top:14px;justify-content:flex-end"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(tr(confirmLabel))}</button></div></form>`;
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
const ikMark = (cls) => `<svg viewBox="70 40 260 160" class="${cls}" aria-hidden="true"><g fill="none" stroke="url(#ikg)" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M164.6 145.4A50 50 0 1 1 164.6 74.6L262 172M244 154l-12 12M262 172l-12 12"/><path d="M235.4 145.4A50 50 0 1 0 235.4 74.6L138 172M156 154l12 12M138 172l12 12"/></g></svg>`;
// The vault keys matching the health-state filter cards (shared by the Keys list and the tab counts).
function vaultPool() {
  return state.keys.filter(k => {
    if (vaultStateFilter === 'all' || vaultStateFilter === 'total') return true;
    if (vaultStateFilter === 'retired') return isRetired(k);
    return !isRetired(k) && (k.status?.state || 'unchecked') === vaultStateFilter;
  });
}
function providerCatOfKey(k) { return (providers.providers || []).find(p => p.id === k.provider)?.category || ''; }
function savedProviderKeys() { return state.keys.filter(k => k.category === 'providers'); }
const VAULT_TAB_ICONS = {
  providers: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  regular: '<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8m-3-3 3-3m-1 5 3-3"/>',
  uncensored: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2m-3 9v3"/>',
  scrapers: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  tokens: '<path d="M12 3 21 8v8l-9 5-9-5V8z"/><circle cx="12" cy="12" r="2"/>',
  secrets: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  ssh: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
};
// Providers always shows all keys filed there, regardless of the Vault's status filter.
const vaultTabs = (cur) => {
  const counts = vaultCategoryCounts(vaultPool(), providerCatOfKey);
  counts.providers = savedProviderKeys().length;
  // The Tokens page lists saved tokens (kept apart from keys) as well as keys filed as tokens, so count both.
  counts.tokens = state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === 'tokens').length + (state.oauthTokenCount || 0);
  const tab = ({ id, label }) => {
    const opensPage = id === 'providers' || id === 'tokens';
    const selected = opensPage ? cur === id : cur === 'vault' && vaultCategoryFilter === id;
    const count = counts[id];
    return `<button type="button" role="tab" ${opensPage ? 'data-goto' : 'data-vault-cat'}="${id}" aria-selected="${selected}"${id !== 'providers' && count === 0 ? ' data-empty="1"' : ''}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${VAULT_TAB_ICONS[id]}</svg>
      <span data-i18n="${esc(label)}">${esc(label)}</span>${count ? `<span class="pill">${count}</span>` : ''}</button>`;
  };
  return `<div class="subtabs vault-tabs" role="tablist" data-i18n-label="Vault sections" aria-label="Vault sections">${VAULT_TABS.map(tab).join('')}</div>`;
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
let leak = { roots: null, includeGit: false, running: false, result: null, selected: new Set(), filter: 'new' };
let honeyMinted = null;   // plaintext of a just-created honey token, shown once
let auditFilter = { q: '', agent: '', provider: '', status: '', event: '' };
let additionalGatewayKeysOpen = false;
let localModelsOpen = false;
let mintedKey = null;   // plaintext of a just-minted scoped key, shown once
const money = (n) => (n == null ? '—' : n === 0 ? '$0.00' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const fmtInt = (n) => Number(n || 0).toLocaleString(locale);
const dateOnly = (iso) => (iso ? new Date(iso).toLocaleDateString(locale) : '—');
// When a key, token or credential was added to the vault (stamped by the vault itself at that moment): "Nov 19, 2026, 3:42 PM".
const stamp = (iso) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
const addedLine = (iso) => stamp(iso) ? `<div class="small muted added-line" title="${esc(new Date(iso).toLocaleString())}">Added ${esc(new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }))}<span class="added-time">, ${esc(new Date(iso).toLocaleTimeString(undefined, { timeStyle: 'short' }))}</span></div>` : '';

const BAD = ['invalid', 'no_credits', 'provider_down', 'error'];
// Register lifecycle: superseded / revoked keys are "retired" (never used, never checked, never "to swap").
const isRetired = (k) => !!k?.lifecycle && k.lifecycle !== 'active';
const isBad = (k) => !isRetired(k) && BAD.includes(k?.status?.state ?? k?.state);
const regLabel = (n) => (n ? `K-${String(n).padStart(3, '0')}` : '');
const LIFE_LABEL = { active: 'Active', superseded: 'Superseded', revoked: 'Revoked' };
const lifeBadge = (l) => `<span class="badge life-${esc(l)}">${esc(LIFE_LABEL[l] || l)}</span>`;
const STATE_LABEL = { valid: 'Valid', invalid: 'Invalid', rate_limited: 'Rate-limited', no_credits: 'No credits', provider_down: 'Provider down', error: 'Error', unchecked: 'Unchecked' };
// Keys being health-checked right now (pushed by the main process). A badge given the key's id shows "Checking…" while one is running.
let checking = new Set();
const badge = (s = 'unchecked', id = null) => id && checking.has(id)
  ? '<span class="badge s-checking" role="status"><i class="spin" aria-hidden="true"></i>Checking…</span>'
  : `<span class="badge s-${esc(s)}">${esc(STATE_LABEL[s] || s)}</span>`;
const ago = (iso) => {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`; return `${Math.round(s / 86400)}d ago`;
};
const provName = (id) => providers.providers.find(p => p.id === id)?.name || id;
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
  if (inChain) bits.push(`<span class="pill">chain #${chainPosition}</span>`);
  return bits.length ? `<div class="row small muted">${bits.join(' ')}</div>` : '';
};

// What a health check found, in one line for the toast: a single key says why, several say how many of each.
function checkSummary(results = []) {
  const list = (results || []).filter(r => r && !r.cloud);
  if (!list.length) return 'Nothing to check yet';
  if (list.length === 1) {
    const r = list[0], msg = statusLine(r.message);
    return `${r.name}: ${STATE_LABEL[r.state] || r.state}${msg ? ` — ${msg}` : r.latencyMs ? ` · ${r.latencyMs}ms` : ''}`;
  }
  const n = {}; for (const r of list) n[r.state] = (n[r.state] || 0) + 1;
  return `Checked ${list.length} keys: ${Object.entries(n).map(([k, v]) => `${v} ${(STATE_LABEL[k] || k).toLowerCase()}`).join(', ')}`;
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
  provFilter = { q: '', cat: 'all', freeOnly: true, sort: 'recommended' };
  freeModelFilter = { q: '', modality: 'all', sort: 'name' };
  auditFilter = { q: '', agent: '', provider: '', status: '', event: '' };
  leak = { roots: null, includeGit: false, running: false, result: null, selected: new Set(), filter: 'new' };
  honeyMinted = null; monitorLive = '';
}
async function refresh() {
  const next = await call('state:get');
  if (next.locked || next.sealed || next.profile?.id !== state?.profile?.id) { mintedKey = null; provModels.clear(); agentTestKey = ''; agentTestModel = ''; agentTestResult = null; }
  if (next.locked || next.sealed) honeyMinted = null;
  if (state && next.profile?.id !== state.profile?.id) resetProfileView();
  state = next;
  checking = new Set(state.checking || []);
  renderProfileSwitch();
  renderPaletteHint();
  const gw = $('#gwStatus'); if (gw) gw.innerHTML = gatewayStatusHTML(state.gateway);
  render();
}

// Keep the keyboard shortcut in the search button's tooltip.
function renderPaletteHint() {
  const b = $('#navPalBtn'); if (!b) return;
  b.title = `${tr('Search')} (${paletteKey()})`;
  b.setAttribute('aria-label', tr('Search'));
  b.setAttribute('aria-keyshortcuts', onMac() ? 'Meta+K' : 'Control+K');
}

// Gateway status (dot + text), shown in Settings → General; the sidebar no longer carries it.
function gatewayStatusHTML(g) {
  return g.running
    ? `<span class="dot on"></span>Gateway on :${esc(g.port)}`
    : `<span class="dot off"></span>Gateway off${g.error ? ` — ${esc(g.error)}` : ''}`;
}

// Vault health banner: one headline plus a proportional bar, so the page says how things stand at a glance.
const HEALTH_SEGS = [['valid', 'Valid'], ['rate_limited', 'Rate-limited'], ['no_credits', 'No credits'], ['provider_down', 'Provider down'], ['unchecked', 'Unchecked'], ['invalid', 'Invalid']];
const VH_IC = {
  ok: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  bad: '<path d="M12 3 2.5 20h19z"/><path d="M12 10v4"/><path d="M12 17.5v.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
// The seven status counts (eight with Retired). Each one filters the list, and together they are the bar's legend.
const vaultStatFilters = (c) => `<div class="cards cards-vault${c.retired ? ' n8' : ' n7'}">
        ${[['total', 'Keys'], ['valid', 'Valid'], ['invalid', 'Invalid'], ['rate_limited', 'Rate-limited'], ['no_credits', 'No credits'], ['provider_down', 'Provider down'], ['unchecked', 'Unchecked'],
          ...(c.retired ? [['retired', 'Retired']] : [])]
          .map(([k, l]) => `<button type="button" class="card stat stat-filter stat-${k}${k !== 'total' && !(c[k] > 0) ? ' zero' : ''}${(vaultStateFilter === k || (k === 'total' && vaultStateFilter === 'all')) && state.keys.length ? ' active-filter' : ''}" data-vault-filter="${k === 'total' ? 'all' : k}" aria-pressed="${vaultStateFilter === k || (k === 'total' && vaultStateFilter === 'all')}"><div class="n ${k === 'total' ? '' : 's-' + k}">${c[k] ?? 0}</div><div class="l" data-i18n="${esc(l)}">${l}</div></button>`).join('')}
      </div>`;
function vaultHealth(c) {
  const total = c.total || 0; if (!total) return '';
  const bad = (c.invalid || 0) + (c.provider_down || 0), warn = (c.rate_limited || 0) + (c.no_credits || 0), idle = c.unchecked || 0;
  const tone = bad ? 'bad' : warn ? 'warn' : idle ? 'info' : 'ok';
  const plural = (n) => `${n} key${n === 1 ? '' : 's'}`;
  const title = bad ? `${bad} of ${plural(total)} need${bad === 1 ? 's' : ''} attention` : warn ? `${plural(warn)} limited right now` : idle ? `${idle} of ${plural(total)} not checked yet` : `All ${plural(total)} healthy`;
  const sub = bad ? 'Swap or delete the broken ones below; the rest keep working.' : warn ? 'Rate limits and credit holds usually clear on their own.' : idle ? 'Run Check all to confirm each key with its provider.' : 'Every key passed its last provider check.';
  const segs = HEALTH_SEGS.filter(([k]) => c[k] > 0);
  const queued = state.health.brokenKeys.length || state.health.reminders?.length || state.health.issues.length || state.keys.some(k => k.token);
  return `<section class="vh vh-${tone}" data-i18n-label="Vault health, all categories" aria-label="Vault health, all categories">
    <div class="vh-head" role="status"><span class="vh-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${VH_IC[tone === 'ok' ? 'ok' : tone === 'info' ? 'info' : 'bad']}</svg></span>
      <span class="vh-title">${esc(title)}</span><span class="vh-sub small muted">${esc(sub)} <span data-i18n="Counts cover every category.">Counts cover every category.</span></span>
      ${queued ? `<button type="button" class="btn link" data-act="reviewIssues"><span data-i18n="Review issues">Review issues</span> ↓</button>` : ''}</div>
    <div class="vh-bar" aria-hidden="true">${segs.map(([k]) => `<i class="seg-${k}" data-style="flex:${c[k]} 1 0"></i>`).join('')}</div>
    ${vaultStatFilters(c)}</section>`;
}

const vaultKeySearchText = (k) => [k.name, k.provider, provName(k.provider), k.notes, k.purpose, k.environment, k.lifecycle, regLabel(k.regNo), ...(k.tags || [])].join('\n').toLowerCase();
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
        ${k.purpose ? `<div class="small purpose-line" title="Purpose">↳ ${esc(noteSnippet(k.purpose, 70))}</div>` : ''}
        ${noteLine(k.notes)}
        ${addedLine(k.createdAt)}
        ${isBad(k) && looksOAuth(k.name) ? `<a href="#" class="keylink small" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(k.provider))}" data-name="${esc(k.name)}">Where to get a new token ↗</a>` : isBad(k) && k.keyPage ? `<a href="#" class="keylink small" data-open="${esc(k.keyPage)}">Get a new ${esc(provShort(k.provider))} key ↗</a>` : ''}
      </div>
      ${srv.panel}
      <div class="keycard-foot">
        ${k.token ? `<div class="keycard-status"><span class="badge s-token">Token</span><span class="small muted status-msg">Not an API key, so it is not health-checked.</span><a href="#" class="keylink small" data-act="moveTokens" data-ids="${esc(k.id)}">Move to Tokens</a></div>`
        : isRetired(k) ? `<div class="keycard-status"><span class="small muted status-msg">Not used or checked${k.lifecycleAt ? ` since ${esc(dateOnly(k.lifecycleAt))}` : ''}</span></div>`
        : `<div class="keycard-status">${badge(k.status?.state, k.id)}<span class="small muted">${esc(ago(k.status?.checkedAt))}${k.status?.latencyMs ? ` · ${k.status.latencyMs}ms` : ''}</span>${!checking.has(k.id) && statusLine(k.status?.message) ? `<span class="small muted status-msg">${esc(statusLine(k.status?.message))}</span>` : ''}</div>`}
        <div class="row actions">
          ${srv.link}
          ${isBad(k) && !k.token ? `<button class="btn sm swap" data-act="swap" data-id="${esc(k.id)}">Swap ↗</button>` : ''}
          ${isBad(k) && !k.token ? '' : `<button class="btn sm" data-act="copy" data-id="${esc(k.id)}">Copy</button>
          <button class="btn sm" data-act="reveal" data-id="${esc(k.id)}">Show</button>`}
          ${k.token ? '' : `<button class="btn sm" data-act="check" data-id="${esc(k.id)}" ${checking.has(k.id) ? 'disabled' : ''}>${checking.has(k.id) ? 'Checking…' : 'Check'}</button>`}
          <button class="btn sm" data-act="edit" data-id="${esc(k.id)}" data-i18n="Edit">Edit</button>
          <details class="row-more"><summary aria-label="${esc(tr('More actions'))}: ${esc(k.name)}" title="${esc(tr('More actions'))}">⋯</summary>
            <div class="row-more-menu"><button class="btn sm danger" data-act="delete" data-id="${esc(k.id)}">Delete</button></div></details>
        </div>
      </div>
      </div>
    </div>`;
  };
  return keys.length ? `<section data-vault-group="${id}"${keys.some(k => !q || vaultKeySearchText(k).includes(q)) ? '' : ' hidden'}>
      <h2 class="vault-group-h sr-only"><span>${esc(tr(heading))}</span><span class="count">${keys.length} ${esc(tr(keys.length === 1 ? 'key' : 'keys'))}</span></h2>
      <div class="keycards">${keys.map(cardOf).join('')}</div></section>` : '';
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
const views = {
  // One screen that answers "is everything working?". It only reads what other pages already show.
  home() {
    const h = state.health; const c = h.counts;
    const broken = h.brokenKeys; const due = h.reminders || [];
    const main = state.universals?.find(u => u.slot === 1) || state.universals?.[0];
    const chain = main?.chain || []; const shown = chain.slice(0, 5);
    const segs = HEALTH_SEGS.filter(([k]) => c[k] > 0);
    return `
      <div class="head"><h1 data-i18n="Home">Home</h1></div>
      ${state.keys.length ? '' : `<section class="panel home-start" aria-labelledby="homeStart"><h2 id="homeStart" data-i18n="Your vault is empty">Your vault is empty</h2>
        <p class="small muted">Keys you add are encrypted on ${thisMachine()}. Add one, import a file, or restore a recovery backup to begin.</p>
        <div class="row"><button class="btn primary" data-act="add" data-i18n="Add key">Add key</button><button class="btn" data-act="import" data-i18n="Import files">Import files</button><button class="btn" data-act="paste" data-i18n="Paste keys">Paste keys</button><button class="btn" data-goto="providers" data-i18n="Browse free providers">Browse free providers</button><button class="btn" data-act="backupOpen" data-i18n="Restore a recovery backup">Restore a recovery backup</button></div></section>`}
      <section class="panel home-route" aria-labelledby="homeGw">
        <div class="home-gw"><div class="home-gw-state"><h2 id="homeGw" class="sr-only" data-i18n="Gateway">Gateway</h2><p class="home-lead">${gatewayStatusHTML(state.gateway)}</p></div>
          <div class="row">${shown.length ? '<button class="btn sm" data-goto="universal" data-i18n="Edit fallback order">Edit fallback order</button>' : ''}<button class="btn sm" data-act="gwRestart" data-i18n="Restart gateway">Restart gateway</button></div></div>
        ${shown.length ? `<p class="small muted">${esc(tr('Requests try these keys in order.'))}</p>
        <ol class="route">${shown.map((k, i) => `<li class="route-stop${isBad(k) ? ' is-bad' : ''}" data-route-key="${esc(k.name)}">
          <span class="route-no" aria-hidden="true">${i + 1}</span>
          <span class="route-name">${esc(k.name)}</span>
          <span class="route-model small muted" title="${esc(k.model || '')}">${esc(k.model || tr('Default model'))}</span>
          <span class="route-state">${badge(k.state, k.keyId)}</span></li>`).join('')}</ol>
        ${chain.length > shown.length ? `<p class="small muted">+ ${chain.length - shown.length} ${esc(tr('more'))}</p>` : ''}`
        : `<div class="home-nochain"><p>${esc(tr('No fallback order yet. Pick the keys your apps should use.'))}</p>${state.keys.length ? `<button class="btn sm primary" data-goto="universal" data-i18n="Set it up">Set it up</button>` : ''}</div>`}
        <div id="homeAnswer" class="home-answer"><p class="small muted" data-i18n="Loading…">Loading…</p></div></section>
      ${state.keys.length ? `<div class="home-grid">
        <section class="panel home-card" aria-labelledby="homeKeys"><h2 id="homeKeys" data-i18n="Keys">Keys</h2>
          <p class="home-lead">${broken.length ? `${broken.length} ${esc(tr(broken.length === 1 ? 'key to swap' : 'keys to swap'))}` : esc(tr('No key needs swapping'))}</p>
          <div class="vh-bar" aria-hidden="true">${segs.map(([k]) => `<i class="seg-${k}" data-style="flex:${c[k]} 1 0"></i>`).join('')}</div>
          <ul class="home-legend small">${segs.map(([k, l]) => `<li class="seg-${k}"><b>${c[k]}</b> ${esc(tr(l))}</li>`).join('')}</ul>
          ${broken.slice(0, 3).map(b => `<div class="home-row"><span class="grow">${esc(b.name)}</span>${badge(b.state, b.id)}<button class="btn sm" data-act="swap" data-id="${esc(b.id)}" aria-label="${esc(tr('Swap key'))}: ${esc(b.name)}">${esc(tr('Swap key'))}</button></div>`).join('')}
          ${broken.length > 3 ? `<p class="small muted">+ ${broken.length - 3} ${esc(tr('more'))}</p>` : ''}
          ${due.length ? `<p class="small muted">${due.length} ${esc(tr(due.length === 1 ? 'reminder' : 'reminders'))}</p>` : ''}
          <div class="row home-foot"><button class="btn sm" data-goto="vault" data-i18n="Open Vault">Open Vault</button><button class="btn sm" data-act="checkAll" ${checking.size ? 'disabled' : ''}>${checking.size ? `Checking ${checking.size}…` : esc(tr('Check all'))}</button></div></section>
        <section class="panel home-card" aria-labelledby="homeSpend"><h2 id="homeSpend" data-i18n="Today">Today</h2>
          <div id="homeSpendBody"><p class="small muted" data-i18n="Loading…">Loading…</p></div>
          <div class="row home-foot"><button class="btn sm" data-goto="spend" data-i18n="Usage">Usage</button></div></section>
        <section class="panel home-card home-wide" aria-labelledby="homeFail"><h2 id="homeFail" data-i18n="Recent failovers">Recent failovers</h2>
          <div id="homeFailovers"><p class="small muted" data-i18n="Loading…">Loading…</p></div></section>
      </div>` : ''}`;
  },

  vault() {
    const c = state.health.counts;
    const q = vaultQuery.trim().toLowerCase();
    const statePool = vaultPool();
    const catPool = statePool.filter(k => vaultCategory(k, providerCatOfKey(k)) === vaultCategoryFilter);
    const catLabel = VAULT_TABS.find(t => t.id === vaultCategoryFilter).label;
    const shown = q ? catPool.filter(k => vaultKeySearchText(k).includes(q)) : catPool;
    const broken = state.health.brokenKeys;
    const swapRow = (b) => `<div class="swap-row">
          <div class="grow"><b>${esc(b.name)}</b> ${keyMeta(b.name, b.provider, { inChain: !!b.chainPosition, chainPosition: b.chainPosition })}
            <div class="small muted status-msg">${badge(b.state, b.id)} ${checking.has(b.id) ? '' : esc(statusLine(b.message))}</div></div>
          ${looksOAuth(b.name) ? oauthGetBtn(b) : b.keyPageUrl ? `<button class="btn sm" data-open="${esc(b.keyPageUrl)}">${esc(provShort(b.provider))} key page ↗</button>` : '<span class="small muted">No key page known</span>'}
          ${looksOAuth(b.name) ? `<button class="btn sm primary" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(b.provider))}" data-name="${esc(b.name)}">Add as OAuth token</button>` : `<button class="btn sm primary" data-act="swap" data-id="${esc(b.id)}">Swap key</button>`}
          <button class="btn sm" data-act="edit" data-id="${esc(b.id)}" data-i18n="Edit" title="Fix a typo, the provider or the base URL" data-i18n-title="Fix a typo, the provider or the base URL">Edit</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(b.id)}">Delete</button>
        </div>`;
    const strays = state.keys.filter(k => k.token);
    const otherCount = (state.health.reminders?.length || 0) + state.health.issues.length + (strays.length ? 1 : 0);
    // Categories that hold keys under the current status filter, offered when the open tab has none.
    const filledCats = VAULT_TABS.filter(t => t.id !== 'providers' && t.id !== 'tokens' && t.id !== vaultCategoryFilter && statePool.some(k => vaultCategory(k, providerCatOfKey(k)) === t.id));
    return `
      <div class="head vault-head"><div><h1 data-i18n="Vault">Vault</h1>
        <div class="vault-protect small"><span class="vault-protect-line"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 5 3.500 8 8 9 4.500-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/></svg>${esc(tr('Encrypted on'))} ${esc(thisMachine())}</span>
          <details class="inline-details" id="vaultProtect"${vaultOpen.protect ? ' open' : ''}><summary data-i18n="Protection details">Protection details</summary><p>${state.platform === 'darwin' || !state.platform ? 'Every key is encrypted on this Mac (AES-256-GCM, key held in the macOS Keychain)' : 'Every key is encrypted on this device (AES-256-GCM, key held in a local 0600 key file)'} and health-checked against its provider.</p></details></div></div>
        <div class="row head-actions"><span class="head-secondary"><button class="btn tone tone-ok" data-act="checkAll" ${checking.size ? 'disabled' : ''}><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg><span${checking.size ? '' : ' data-i18n="Check all"'}>${checking.size ? `Checking ${checking.size}…` : 'Check all'}</span></button><button class="btn tone tone-warn" data-act="import"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/></svg><span data-i18n="Import files">Import files</span></button><button class="btn tone tone-info" data-act="paste"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg><span data-i18n="Paste keys">Paste keys</span></button></span><button class="btn primary" data-act="add"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span data-i18n="Add key">Add key</span></button><button class="btn tone tone-bad" data-act="lockNow" data-i18n-title="Lock now" title="Lock now"><svg class="btn-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg><span data-i18n="Lock">Lock</span></button></div></div>
      ${vaultTabs('vault')}
      ${vaultHealth(c)}
      ${broken.length ? `<div class="panel swap-panel exception${broken.some(b => b.state !== 'no_credits') ? ' tone-bad' : ''}" id="vaultIssues" tabindex="-1">
        <div class="exception-h"><h2><span data-i18n="Keys to swap">Keys to swap</span>${broken.length > 1 ? ` (${broken.length})` : ''}</h2><span class="small muted">Opens the provider's API-key page; paste the new key and it's re-checked instantly.</span></div>
        ${swapRow(broken[0])}
        ${broken.length > 1 ? `<details class="more-issues" id="vaultMoreBroken"${vaultOpen.moreBroken ? ' open' : ''}><summary>${broken.length - 1} ${esc(tr(broken.length === 2 ? 'more key to swap' : 'more keys to swap'))}</summary>${broken.slice(1).map(swapRow).join('')}</details>` : ''}</div>` : ''}
      ${otherCount ? `<details class="vault-other" id="vaultOther"${vaultOpen.other ? ' open' : ''}><summary><span data-i18n="Other reminders and checks">Other reminders and checks</span> (${otherCount})</summary>
      ${state.health.reminders?.length ? `<div class="panel swap-panel"><div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">Expiry &amp; rotation</h2><span class="small muted">Set dates under Edit → Rotation. You get a Mac notification ${esc(state.settings.reminderLeadDays ?? 7)} days ahead.</span></div>
        ${state.health.reminders.map(r => `<div class="swap-row">
          <div class="grow"><b>${esc(r.name)}</b> ${keyMeta(r.name, r.provider)}
            <div class="small ${r.overdue ? 's-invalid' : 's-rate_limited'}">${r.kind === 'expires' ? (r.overdue ? 'Expired' : 'Expires') : (r.overdue ? 'Rotation overdue' : 'Rotate')} ${esc(r.overdue ? `on ${dateOnly(r.dueAt)}` : r.daysLeft <= 0 ? 'today' : `in ${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} (${dateOnly(r.dueAt)})`)}</div></div>
          ${looksOAuth(r.name) ? oauthGetBtn(r) : r.keyPageUrl ? `<button class="btn sm" data-open="${esc(r.keyPageUrl)}">${esc(provShort(r.provider))} key page ↗</button>` : ''}
          <button class="btn sm primary" data-act="swap" data-id="${esc(r.id)}">Rotate now</button>
          <button class="btn sm" data-act="markRotated" data-id="${esc(r.id)}">Mark rotated</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(r.id)}">Delete</button>
        </div>`).join('')}</div>` : ''}
      ${state.health.issues.length ? `<div class="panel"><h2>Needs attention</h2><ul class="issues small">${state.health.issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>` : ''}
      ${tokenStrayPanel(state.keys.filter(k => k.token), true)}
      </details>` : ''}
      ${state.keys.length ? `<div class="vault-search"><input type="search" id="vaultQ" value="${esc(vaultQuery)}" placeholder="${esc(tr('Search'))} ${esc(tr(catLabel).toLowerCase())}…" title="${esc(tr('Name, provider, purpose, tags, notes or K-001.'))} ${paletteKey()}: ${esc(tr('Jump to…'))}" data-i18n-label="Search vault" aria-label="Search vault"><button type="button" class="btn" id="vaultClear" data-act="vaultClear"${vaultStateFilter !== 'all' || q ? '' : ' hidden'}>${vaultStateFilter !== 'all' ? `<span class="sr-only">${esc(tr('Showing'))}: ${esc(tr(STATE_LABEL[vaultStateFilter] || vaultStateFilter))}. </span>` : ''}<span data-i18n="Clear filters">Clear filters</span></button></div>` : ''}
      ${vaultKeyGroup(vaultCategoryFilter, catPool, catLabel, q)}
      <div class="tablewrap"${statePool.length ? ` id="vaultEmptyFilter"${shown.length ? ' hidden' : ''}` : ''}>${statePool.length ? `<div class="empty">${!catPool.length ? `<p>No keys in the ${esc(tr(catLabel))} tab${vaultStateFilter !== 'all' ? ` ${esc(tr('with this status'))}` : ''}.</p>${filledCats.map(t => `<button type="button" class="btn sm" data-vault-cat="${t.id}">${esc(tr(t.label))}</button>`).join(' ')}` : `<p data-i18n="No keys match your filter.">No keys match your filter.</p><button type="button" class="btn sm" data-act="vaultClear" data-i18n="Clear filters">Clear filters</button>`}</div>`
        : state.keys.length ? `<div class="empty"><p>No ${esc((STATE_LABEL[vaultStateFilter] || vaultStateFilter).toLowerCase())} keys.</p><button type="button" class="btn sm" data-vault-filter="all" data-i18n="Clear status filter">Clear status filter</button></div>`
        : `<div class="empty"><span class="eyebrow" data-i18n="Local vault">Local vault</span><h2 data-i18n="Your vault is empty">Your vault is empty</h2><p>Keys you add are encrypted on ${thisMachine()}. Drop a <span class="mono">.env</span>, JSON, PDF, spreadsheet or screenshot anywhere on this window and InfinityKeys finds the keys in it, or get a free key from a provider first.</p><button class="btn primary" data-act="import" data-i18n="Import files">Import files</button> <button class="btn" data-act="paste" data-i18n="Paste keys">Paste keys</button> <button class="btn" data-act="add" data-i18n="Add a key">Add a key</button> <button class="btn" data-goto="providers" data-i18n="Browse free providers">Browse free providers</button> <button class="btn" data-act="backupOpen" data-i18n="Restore a recovery backup">Restore a recovery backup</button><p class="small muted" data-style="margin-top:14px"><b>Before you add keys:</b> the app lock and the Allow / Deny prompts stop agents that use the gateway or the MCP tools. An agent that can run shell commands as you can still open the vault, unless you turn on a vault passphrase in Settings → Security. Make a Recovery Backup first: nothing can recover a forgotten passphrase.</p></div>`}</div>
      <div class="panel" id="cloudPanel"><div class="muted small">Loading cloud credentials…</div></div>`;
  },

  tokens() {
    const strays = state.keys.filter(k => k.token);
    const taggedKeys = state.keys.filter(k => !k.token && vaultCategory(k, providerCatOfKey(k)) === 'tokens');
    return `
      <div class="head"><div><h1 data-i18n="Vault">Vault</h1><p class="sub">Tokens are not API keys: they are never health-checked like one and never used by the fallback chain, so they live here.</p></div></div>
      ${vaultTabs('tokens')}
      ${tokenStrayPanel(strays)}
      ${taggedKeys.length ? `<div class="panel"><h2 data-i18n="Keys tagged as tokens">Keys tagged as tokens</h2>
        ${taggedKeys.map(k => `<div class="swap-row"><div class="grow"><b>${esc(k.name)}</b> <span class="small muted">${esc(k.masked)}</span></div>
          <button class="btn sm" data-act="copy" data-id="${esc(k.id)}" data-i18n="Copy">Copy</button>
          <button class="btn sm" data-act="edit" data-id="${esc(k.id)}" data-i18n="Edit">Edit</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(k.id)}" data-i18n="Delete">Delete</button></div>`).join('')}</div>` : ''}
      <div class="panel" id="oauthPanel"><div class="muted small">Loading tokens…</div></div>`;
  },

  universal() {
    const s = state.settings; const port = state.gateway.port;
    const base = `http://127.0.0.1:${port}`;
    const u = ukNow(); const chain = u.chain;
    return `
      <div class="head"><div><h1 data-i18n="Universal Key">Universal Key</h1>
          <details class="inline-details" id="ukAbout"><summary data-i18n="How it works">How it works</summary><p class="sub" data-i18n="One local key for every agent. Requests go to the first working key in the chain; if a key fails (invalid, out of credits, rate-limited, provider down) the next one takes over in the same request, so the agent session keeps going.">One local key for every agent. Requests go to the first working key in the chain; if a key fails (invalid, out of credits, rate-limited, provider down) the next one takes over in the same request, so the agent session keeps going.</p></details></div>
        <div class="row head-actions"><span class="gw-state small">${gatewayStatusHTML(state.gateway)}</span><button class="btn" data-act="gwRestart" data-i18n="Restart gateway">Restart gateway</button></div></div>
      <div class="uk-pick">
        <div class="uk-pick-row"><div class="seg" role="group" aria-label="${esc(tr('Universal keys'))}">${state.universals.map(x => `<button type="button" data-act="ukSlot" data-i="${x.slot}" aria-pressed="${x.slot === u.slot}">${esc(tr(x.name))}</button>`).join('')}</div>
        <label class="muted small" for="ukName" data-i18n="Name">Name</label><input type="text" id="ukName" maxlength="40" value="${esc(u.name === `Universal key ${u.slot}` ? '' : u.name)}" placeholder="${esc(tr(`Universal key ${u.slot}`))}" autocomplete="off" data-style="width:190px" aria-label="${esc(tr('Universal key name'))}" title="${esc(tr('Name this universal key'))}" data-i18n-title="Name this universal key">
          <span class="grow"></span><button class="btn" data-goto="agents" data-i18n="Connect an agent">Connect an agent</button></div>
        <span class="small muted" data-i18n="Three keys, each with its own fallback chain. Unique keys, team members and network access use key 1's chain.">Three keys, each with its own fallback chain. Unique keys, team members and network access use key 1's chain.</span></div>
      <div class="uk-split">
      <section class="panel uk-chain" aria-labelledby="ukChainTitle">
        <div class="row uk-chain-head"><h2 id="ukChainTitle" data-i18n="Fallback chain">Fallback chain</h2> <span class="pill">${esc(tr(u.name))}</span><span class="grow"></span>
          <button class="btn sm primary" data-act="chainSetup" data-i18n="Set it up for me">Set it up for me</button> <button class="btn sm" data-act="chainPick" data-i18n="Add from saved keys">Add from saved keys</button></div>
        <div class="small muted uk-order-label" data-i18n="Configured order">Configured order</div>
        ${state.chainPruned ? `<div class="chain-notice row"><span class="grow small">${state.chainPruned} chain entr${state.chainPruned === 1 ? 'y' : 'ies'} pointed at a key that no longer exists and ${state.chainPruned === 1 ? 'was' : 'were'} removed.</span><button class="btn sm" data-act="chainPrunedOk">OK</button></div>` : ''}
        ${chain.length ? `<div class="chain-list">${chain.map((c, i) => `
          <div class="chain-item" draggable="true" data-chain-key="${esc(c.keyId)}" data-chain-i="${i}">
            <div class="chain-pos" title="Drag to reorder" data-i18n-title="Drag to reorder">${String(i + 1).padStart(2, '0')}</div>
            <div class="chain-body">
              <div class="chain-name">${esc(c.name)}</div>
              <div class="row chain-actions">${isBad(c) ? `<button class="btn sm swap" data-act="swap" data-id="${esc(c.keyId)}">Swap ↗</button>` : ''}
              <button class="btn sm danger" data-act="chainRemove" data-id="${esc(c.keyId)}" data-i18n="Remove">Remove</button>${grip(c.name)}</div>
              <div class="chain-line">${providerBit(c.name, provName(c.provider)) ? `<span class="small muted">${esc(providerBit(c.name, provName(c.provider)))}</span>` : ''}${badge(c.state, c.keyId)}</div>
              ${noteLine(c.notes)}
              <div class="row model-pick"><input type="text" placeholder="Model (default)" data-i18n-placeholder="Model (default)" title="Model to ask this key for. Leave blank to use the provider default." data-i18n-title="Model to ask this key for. Leave blank to use the provider default." value="${esc(c.model)}" data-model="${esc(c.keyId)}" list="models-${i}"><datalist id="models-${i}"></datalist>
              <button class="btn sm" data-act="models" data-i="${i}" data-id="${esc(c.keyId)}" title="Choose a different model for this key" data-i18n-title="Choose a different model for this key" data-i18n="Change model">Change model</button></div>
            </div>
          </div>`).join('')}</div>` : `<div class="empty"><span data-i18n="The chain is empty.">The chain is empty.</span> <button class="btn sm primary" data-act="chainSetup" data-i18n="Set it up for me">Set it up for me</button> <button class="btn sm" data-act="chainPick" data-i18n="Add from saved keys">Add from saved keys</button></div>`}
        <p class="small muted uk-chain-note" data-i18n="The universal key tries these in order. When a key is out of credits, tokens or quota, rate-limited, rejected or down, the same request moves straight to the next key, even on a different provider. Only keys you have already saved can be added. Drag rows or use ↑ ↓ to reorder.">The universal key tries these in order. When a key is out of credits, tokens or quota, rate-limited, rejected or down, the same request moves straight to the next key, even on a different provider. Only keys you have already saved can be added. Drag rows or use ↑ ↓ to reorder.</p>
        <div class="row uk-hosted"><button class="btn sm" data-act="hostedCatalog" data-i18n="Check free hosted models">Check free hosted models</button></div>
        <div id="hostedCatalogResults" aria-live="polite"></div>
      </section>
      <aside class="panel uk-conn" aria-labelledby="ukConnTitle">
        <h2 id="ukConnTitle" data-i18n="Connection">Connection</h2>
        <div class="uk-rows">
          <div class="muted small" data-i18n="Universal key">Universal key</div>
          <div class="row"><span class="mono" id="ukey">${esc(u.masked)}</span>
            <button class="btn sm" data-act="ukCopy" data-i18n="Copy">Copy</button><button class="btn sm" data-act="ukShow" data-i18n="Show">Show</button></div>
          <div class="uk-rotate"><button class="btn sm danger" data-act="ukRotate" data-i18n="Rotate">Rotate</button></div>
          <div class="muted small" data-i18n="Gateway listening on">Gateway listening on</div><div class="row small mono">${esc((state.network?.bound?.length ? state.network.bound : ['127.0.0.1']).map(h => `${h}:${port}`).join(' · '))}</div>
          <div class="muted small" data-i18n="Universal base URL (/v1)">Universal base URL (/v1)</div><div class="row"><span class="mono">${esc(base)}/v1</span><button class="btn sm" data-copy="${esc(base)}/v1" data-i18n="Copy">Copy</button></div>
          <div class="muted small" data-i18n="Model">Model</div><div class="small"><span class="mono">auto</span> uses each chain entry's model. The Anthropic route (Claude Code) tries your Anthropic keys first, then every other key in the chain, translated.</div>
        </div>
        <details class="uk-endpoints" id="ukEndpoints"><summary data-i18n="Other endpoints">Other endpoints</summary>
          <div class="uk-rows">
          <div class="muted small" data-i18n="Anthropic base URL">Anthropic base URL</div><div class="row"><span class="mono">${esc(base)}/anthropic</span><button class="btn sm" data-copy="${esc(base)}/anthropic" data-i18n="Copy">Copy</button></div>
          <div class="muted small" data-i18n="DeepSeek Harness base URL">DeepSeek Harness base URL</div><div class="row"><span class="mono">${esc(base)}/deepseek</span><button class="btn sm" data-copy="${esc(base)}/deepseek" data-i18n="Copy">Copy</button></div>
          </div></details>
      </aside>
      </div>
      <div class="uk-anchors" role="navigation" data-i18n-label="On this page" aria-label="On this page">${[['localModelsPanel', 'Local Models'], ['guardrailsPanel', 'Guardrails'], ['resiliencePanel', 'Provider health'], ['routesPanel', 'Smart routing'], ['combosPanel', 'Combos'], ['gwLogPanel', 'Live activity']]
        .map(([id, label]) => `<button type="button" class="btn sm" data-act="ukJump" data-target="${id}" data-i18n="${label}">${label}</button>`).join('')}</div>
      <div class="panel" id="ukTuning">
        <h2 data-i18n="Timing and load">Timing and load</h2>
        <div class="kv">
          <div class="muted small" data-i18n="Load spreading">Load spreading</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="spreadLoad" ${s.gateway?.spreadLoad ? 'checked' : ''}> Prefer the key with the most rate limit left (from x-ratelimit headers). Nearly exhausted keys always drop behind.</label></div>
          <div class="muted small" data-i18n="First-byte wait">First-byte wait</div><div class="small">Move on to the next key if a provider sends nothing for
            <input type="number" min="1" max="600" class="fbwait" id="firstByteStreamSec" value="${esc(s.gateway?.firstByteStreamSec || 15)}" aria-label="Seconds to wait for a streamed reply"> s (streamed replies),
            <input type="number" min="1" max="600" class="fbwait" id="firstBytePlainSec" value="${esc(s.gateway?.firstBytePlainSec || 60)}" aria-label="Seconds to wait for a plain reply"> s (plain replies), or
            <input type="number" min="1" max="600" class="fbwait" id="localFirstByteSec" value="${esc(s.gateway?.localFirstByteSec || 180)}" aria-label="Seconds to wait for a local model"> s for a key on this machine or your network, such as Ollama, which may need to load the model first.</div>
        </div>
      </div>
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
        <div class="row"><button class="btn primary" data-act="saveGuardrails" data-i18n="Save guardrails">Save guardrails</button></div>
      </div>
      <div class="panel" id="resiliencePanel"><h2 data-i18n="Provider health">Provider health</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <details class="panel" id="additionalGatewayKeys" ${additionalGatewayKeysOpen || mintedKey && !mintedKey.member ? 'open' : ''}>
        <summary><strong>Additional gateway keys</strong></summary>
        ${views.agentkeys(true)}
      </details>
      <div class="panel" id="routesPanel"><h2 data-i18n="Smart routing">Smart routing</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <div class="panel" id="combosPanel"><h2 data-i18n="Combos">Combos</h2><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      <div class="panel row"><span class="grow small muted">LAN and Tailscale access for other machines (and the phone dashboard) are under <b>Settings → Tailscale Settings</b>.</span><button class="btn sm" data-goto="settings" data-i18n="Open Tailscale Settings">Open Tailscale Settings</button></div>
      <div class="panel" id="gwLogPanel" tabindex="-1"><h2 data-i18n="Live activity">Live activity</h2><div class="log" id="gwLog"><div class="muted" data-i18n="Loading…">Loading…</div></div></div>`;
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
          <input type="search" class="search" id="provModelQ-${esc(p.id)}" data-prov-model-q="${esc(p.id)}" value="${esc(pm.filter || '')}" placeholder="Filter live models" aria-label="Filter live models for ${esc(p.name)}">
          <button type="button" class="btn sm" data-act="provModelsRefresh" data-provider="${esc(p.id)}" data-key-id="${esc(chatKey.id)}" ${pm.loading ? 'disabled' : ''}>${pm.loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
        ${pm.error ? `<div class="small warnline" role="status">${esc(pm.error)}</div>` : pm.loading && !pm.models.length ? '<div class="small muted">Loading live models…</div>'
          : pmShown.length ? `<div class="small muted">${pmList.length} of ${pm.models.length} model${pm.models.length === 1 ? '' : 's'}${pmList.length > 60 ? ' (showing first 60)' : ''}</div>
            <div class="prov-models-list">${pmShown.map(m => `<div class="prov-model-row"><span class="mono grow">${esc(m.id)}</span><span class="tag">${esc(m.free ? '$0 listed' : tr(GROUP_LABELS[m.priceClass] || 'Price unknown'))}</span><button type="button" class="btn sm" data-copy="${esc(m.id)}" data-i18n="Copy">Copy</button></div>`).join('')}</div>`
          : `<div class="small muted">${pm.models.length ? 'No models match that filter.' : 'No models reported by this provider.'}</div>`}
      </div>` : '';
      return `
        <article class="card prov free-model-card" data-provider-card="${esc(p.id)}">
          <div class="row"><span aria-hidden="true" class="catalog-mark">${esc(Array.from(p.name).slice(0, 2).join(''))}</span><span class="name grow">${esc(p.name)}</span>${statusPill}</div>
          ${p.defaultModel ? `<div class="small muted mono">${esc(p.defaultModel)}</div>` : ''}
          <div class="row small"><span class="tag">${esc(p.category)}</span>${p.openaiBaseUrl ? '<span class="tag" data-i18n="chain-ready">chain-ready</span>' : ''}${p.check ? '<span class="tag" data-i18n="health check">health check</span>' : ''}${p.keyless ? '<span class="tag" data-i18n="no key needed">no key needed</span>' : ''}${!p.free ? '<span class="tag" data-i18n="paid">paid</span>' : ''}${p.source === 'freellmapi' ? '<span class="tag warn" title="Listed from the community freellmapi list and not reviewed by InfinityKeys. Your prompts and key go to this company." data-i18n-title="Listed from the community freellmapi list and not reviewed by InfinityKeys. Your prompts and key go to this company." data-i18n="unverified third party">unverified third party</span>' : ''}</div>
          <p class="small">${esc(note)}</p>
          <div class="actions">${p.defaultModel ? `<button class="btn sm" data-copy="${esc(p.defaultModel)}" data-i18n="Copy model ID">Copy model ID</button>` : ''}${docsUrl ? `<button class="btn sm" data-open="${esc(docsUrl)}">${detail ? 'Limits &amp; terms ↗' : 'Docs ↗'}</button>` : ''}${detail?.compatibility ? `<button class="btn sm" data-open="${esc(detail.compatibility)}">API compatibility ↗</button>` : ''}${p.id === 'openrouter' ? `<button class="btn sm" data-act="loadFreeModels" data-jump="openrouterCatalog" ${freeModelCatalog.loading ? 'disabled' : ''}>${freeModelCatalog.loaded ? 'Refresh $0 models' : 'Browse $0 models'}</button>` : ''}${chatKey ? `<button class="btn sm" data-act="provModels" data-provider="${esc(p.id)}" data-key-id="${esc(chatKey.id)}" aria-expanded="${!!pm?.expanded}" ${pm?.loading ? 'disabled' : ''}>${pm?.loading ? 'Loading models…' : pm?.expanded ? 'Hide models' : 'Browse models'}</button>` : ''}</div>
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
      <div class="row"><span class="name grow">${esc(m.name)}</span><span class="pill">$0 listed</span></div>
      <div class="small muted mono">${esc(m.id)}</div>
      <p class="small">${esc(m.description || 'No model description provided.')}</p>
      <div class="row small">${m.contextLength ? `<span class="tag">${Number(m.contextLength).toLocaleString()} context</span>` : ''}${m.provider ? `<span class="tag">Hosted by ${esc(m.provider)}</span>` : ''}${(m.inputModalities || []).map(x => `<span class="tag">in: ${esc(x)}</span>`).join('')}${(m.outputModalities || []).map(x => `<span class="tag">out: ${esc(x)}</span>`).join('')}</div>
      <div class="actions"><button class="btn sm" data-copy="${esc(m.id)}" data-i18n="Copy model ID">Copy model ID</button>${m.url ? `<button class="btn sm" data-open="${esc(m.url)}" data-i18n="Open on OpenRouter ↗">Open on OpenRouter ↗</button>` : ''}</div>
    </article>`).join('');
    const openrouterCatalogSection = `<section class="free-alternatives" id="openrouterCatalog" aria-label="OpenRouter live $0 model catalog"><div class="panel free-model-intro"><div class="row"><div class="grow"><h2>OpenRouter live $0 model catalog</h2><p class="small muted">Browse models OpenRouter currently lists at zero prompt and completion price. Only OpenRouter exposes a public no-key catalog with per-model pricing here; prices and free-tier availability can change. InfinityKeys reads the public catalog only—no key or prompt is sent.</p></div><button class="btn" data-open="https://openrouter.ai/models">Browse all models ↗</button><button class="btn" data-act="insert" data-provider="openrouter">Add OpenRouter key</button><button class="btn primary" data-act="loadFreeModels" ${freeModelCatalog.loading ? 'disabled' : ''}>${freeModelCatalog.loaded ? 'Refresh catalog' : 'Load free models'}</button></div></div>
      ${freeModelCatalog.error ? `<div class="empty" role="status">${esc(freeModelCatalog.error)}</div>` : ''}
      ${freeModelCatalog.loaded ? `<div class="row free-model-tools"><input class="search" id="freeModelQ" type="search" placeholder="Search OpenRouter models" value="${esc(freeModelFilter.q)}" aria-label="Search OpenRouter models"><select id="freeModelModality" aria-label="Input modality"><option value="all">All input types</option>${modalitySet.map(x => `<option value="${esc(x)}" ${x === freeModelFilter.modality ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select><select id="freeModelSort" aria-label="Sort models"><option value="name" ${freeModelFilter.sort === 'name' ? 'selected' : ''}>Model name</option><option value="newest" ${freeModelFilter.sort === 'newest' ? 'selected' : ''}>Newest</option><option value="context" ${freeModelFilter.sort === 'context' ? 'selected' : ''}>Largest context</option></select><span class="muted small">${freeModels.length} of ${freeModelCatalog.models.length} verified free listings${freeModelCatalog.fetchedAt ? ` · refreshed ${esc(new Date(freeModelCatalog.fetchedAt).toLocaleTimeString())}` : ''}</span></div>
      ${freeModels.length ? `<div class="grid free-model-grid">${modelCards}</div>` : `<div class="empty">No models match those filters.</div>`}` : '<div class="empty">Load the live catalog to browse OpenRouter models currently listed at $0.</div>'}</section>`;
    const modelList = list.filter(p => p.category === 'llm');
    const apiList = list.filter(p => p.category !== 'llm');
    return `
      <div class="head catalog-head"><h1 data-i18n="Free Providers">Free Providers</h1>
        <div class="row"><span class="small muted"><span data-i18n="List version">List version</span> ${esc(providers.version)} (${esc(providers.origin)})</span>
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
      ${storageOnly || list.length ? '' : `<div class="empty"><span data-i18n="No providers match">No providers match</span>${provFilter.freeOnly ? ' with <b data-i18n="Free only">Free only</b> on. Untick it to include paid providers' : ''}.</div>`}
      ${storageOnly ? '' : provFilter.cat === 'all' ? `
        ${modelList.length ? `<h2 class="vault-group-h" data-i18n="Model providers">Model providers</h2><div class="grid free-model-grid">${modelList.map(provCard).join('')}</div>` : ''}
        ${apiList.length ? `<h2 class="vault-group-h" data-i18n="API providers">API providers</h2><div class="grid free-model-grid">${apiList.map(provCard).join('')}</div>` : ''}`
      : `<div class="grid free-model-grid">${list.map(provCard).join('')}</div>`}
      ${storageOnly || provFilter.cat === 'all' ? storageSection(q, sList) : ''}
      ${openrouterCatalogSection}`;
  },

  agents() {
    return `
      <div class="head"><h1 data-i18n="Agents &amp; MCP">Agents &amp; MCP</h1></div>
      <section class="connect-intro" aria-labelledby="connectionChoiceTitle">
        <h2 id="connectionChoiceTitle" class="sr-only">${esc(tr('Connect an Agent routes AI requests. MCP adds tools.'))}</h2>
        <div class="connect-jumps">
          <button type="button" class="connect-jump" data-act="ukJump" data-target="agentsPanel"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg><span><b data-i18n="Connect an agent">Connect an agent</b><span class="small muted" data-i18n="Route model requests through your local gateway.">Route model requests through your local gateway.</span></span></button>
          <button type="button" class="connect-jump" data-act="ukJump" data-target="mcpPanel"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 21 12l-9 9-9-9z"/></svg><span><b data-i18n="Add MCP tools">Add MCP tools</b><span class="small muted" data-i18n="Let a client use InfinityKeys tools with its existing model.">Let a client use InfinityKeys tools with its existing model.</span></span></button>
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
            <p class="small muted">${esc(tr('Your agent can check provider health with MCP while keeping its current model connection. Raw secret access is controlled separately below.'))}</p>
          </div>
        </div>
        <p class="small connection-choice-note">${esc(tr('You can use either connection on its own, or set up both in a client that supports them.'))}</p>
        </details>
      </section>
      <div class="panel" id="agentsPanel" tabindex="-1"><div class="muted small" data-i18n="Loading agent setup…">Loading agent setup…</div></div>
      <div class="panel" id="mcpPanel" tabindex="-1"><div class="muted" data-i18n="Loading MCP config…">Loading MCP config…</div></div>
      <section class="panel" id="guidedConnect" aria-labelledby="guidedConnectTitle">
        <h2 id="guidedConnectTitle">${esc(tr('Test your connection'))}</h2>
        <p class="small muted">${esc(tr('Choose a Universal Key to test on this computer.'))}</p>
        <div class="seg" role="group" aria-label="${esc(tr('Universal keys'))}">${state.universals.map(x => `<button type="button" data-act="ukSlot" data-i="${x.slot}" aria-pressed="${x.slot === ukNow().slot}">${esc(tr(x.name))}</button>`).join('')}</div>
        <div class="row"><button class="btn primary" data-act="checkClient" data-i18n="Test local connection">Test local connection</button><span class="small muted" data-i18n="No prompt is sent to a provider.">No prompt is sent to a provider.</span></div>
        <p class="small" id="connectResult" role="status"></p>
      </section>
      <div class="panel">
        <h2 data-i18n="Raw secret access">Raw secret access</h2>
        <label for="secretMode"><span data-i18n="When an agent calls">When an agent calls</span> <span class="mono">get_secret</span></label>
        <select id="secretMode" data-style="width:auto">${[['ask', 'Ask me every time (recommended)'], ['off', 'Always refuse'], ['on', 'Always allow']]
          .map(([v, l]) => `<option value="${v}" ${state.settings.secretAccess === v ? 'selected' : ''} data-i18n="${esc(l)}">${esc(l)}</option>`).join('')}</select>
        <p class="small muted">${locale === 'es' ? `<b>Preguntarme siempre</b> muestra un cuadro de diálogo para permitir o denegar cada solicitud en este equipo. Si no respondes en 60 segundos, la solicitud se deniega. Solo funciona mientras InfinityKeys está abierto. Cada solicitud se registra en la auditoría. Los agentes suelen poder usar la clave universal o una clave con permisos limitados sin ver ningún secreto.` : `<b>Ask</b> shows an Allow / Deny dialog on ${thisMachine()} for each request, and denies it if you don't answer within 60 seconds. It only works while InfinityKeys is open. Every request is written to the audit trail. Agents can usually use the universal key or a scoped key instead and never see a real key.`}</p>
      </div>
      <div class="panel">
        <h2 data-i18n="Linked servers from agents">Linked servers from agents</h2>
        <label class="check" data-style="margin-top:8px"><input type="checkbox" id="agentServerControl" ${state.settings.agentServerControl === true ? 'checked' : ''}> <span data-i18n="Let agents start and stop linked servers (MCP server_start / server_stop)">Let agents start and stop linked servers (MCP <span class="mono">server_start</span> / <span class="mono">server_stop</span>)</span></label>
        <p class="small muted">${locale === 'es' ? `Apagado por defecto: <b>Stop</b> en Thunder Compute elimina la instancia, así que ningún agente debería poder hacerlo sin tu permiso. Encendido, cualquier agente MCP en este perfil puede iniciar y detener los servidores vinculados; cada llamada queda en la auditoría. Listar servidores siempre está permitido. El agente no puede cambiar el auto-stop por inactividad ni guardar instantáneas.` : `Off by default: <b>Stop</b> on Thunder Compute deletes the instance, so no agent should be able to do that uninvited. On, any MCP agent on this profile can start and stop the linked servers, and every call lands in the audit trail. Listing servers is always allowed. The agent cannot change the idle auto-stop or save snapshots.`}</p>
      </div>`;
  },

  monitor() {
    const s = state.settings;
    return `
      <div class="head"><div><h1 data-i18n="Agent Monitor">Agent Monitor</h1><p class="sub">Pick which agent reviews your keys. InfinityKeys checks every key, then hands the agent a snapshot with no secrets in it (health, fallback chain, gateway failovers, usage, reminders) and the agent writes the report. Subscription agents use the login already on ${thisMachine()}; InfinityKeys never touches their tokens.</p></div>
        <button class="btn primary" data-act="monitorRun" id="monBtn" data-i18n="Run now">Run now</button></div>
      ${activityTabs('monitor')}
      <p class="small muted" data-i18n="Privacy: the snapshot (key names, providers, chain layout, key states, status codes, usage totals) is sent to whichever model or company you pick below. It never contains a secret, a request URL or a provider's error message.">Privacy: the snapshot (key names, providers, chain layout, key states, status codes, usage totals) is sent to whichever model or company you pick below. It never contains a secret, a request URL or a provider's error message.</p>
      <details class="panel" id="monPreviewBox"><summary data-i18n="Preview what is sent">Preview what is sent</summary>
        <p class="small muted" data-i18n="This is the snapshot as it stands now. A run checks every key first, so states can change before it is sent.">This is the snapshot as it stands now. A run checks every key first, so states can change before it is sent.</p>
        <pre class="mono small" id="monPreviewOut" tabindex="0" data-style="max-height:360px;overflow:auto;white-space:pre-wrap">Loading…</pre></details>
      <div class="feature-grid">
        <div class="feature"><span class="feature-ic" aria-hidden="true">◇</span><b data-i18n="Secret-free snapshot">Secret-free snapshot</b><p>Only health, chain, usage and reminders leave ${thisMachine()}. Your keys stay put.</p></div>
        <div class="feature"><span class="feature-ic" aria-hidden="true">↗</span><b data-i18n="Your choice of agent">Your choice of agent</b><p data-i18n="Use the universal key, a subscription already signed in here, or a key you saved.">Use the universal key, a subscription already signed in here, or a key you saved.</p></div>
        <div class="feature"><span class="feature-ic" aria-hidden="true">◷</span><b data-i18n="Nothing automatic">Nothing automatic</b><p data-i18n="Runs when you press Run now, or on a schedule you switch on yourself.">Runs when you press Run now, or on a schedule you switch on yourself.</p></div>
      </div>
      <div class="panel" id="monPicker"><div class="muted small" data-i18n="Loading agents…">Loading agents…</div></div>
      <div class="panel"><div class="kv">
        <div class="muted small" data-i18n="Automatic runs">Automatic runs</div>
        <div><select id="monInterval" data-style="width:auto">${[[0, 'Off'], [60, 'Every hour'], [360, 'Every 6 hours'], [720, 'Every 12 hours'], [1440, 'Daily']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.monitorIntervalMin) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select>
          <span class="small muted" data-i18n="Each run is one model call with the agent picked above."> Each run is one model call with the agent picked above.</span></div>
      </div></div>
      <div class="panel" id="monLiveWrap" data-style="${monitorLive ? '' : 'display:none'}"><h2 data-i18n="Running…">Running…</h2><div class="report mono" id="monLive">${esc(monitorLive)}</div></div>
      <div id="reports"><div class="muted" data-i18n="Loading reports…">Loading reports…</div></div>`;
  },

  spend() {
    return `
      <div class="head"><div><h1 data-i18n="Usage">Usage</h1><p class="sub" data-i18n="Tokens and estimated cost from every request that goes through the gateway, by provider, model, key and agent. Costs use approximate list prices (free-tier providers count as $0), so treat them as estimates, not a bill.">Tokens and estimated cost from every request that goes through the gateway, by provider, model, key and agent. Costs use approximate list prices (free-tier providers count as $0), so treat them as estimates, not a bill.</p></div>
        <div class="row"><select id="spendPeriod" data-style="width:auto">${[['today', 'Today'], ['month', 'This month'], ['all', 'All time']].map(([v, l]) => `<option value="${v}" ${spendPeriod === v ? 'selected' : ''} data-i18n="${esc(l)}">${esc(l)}</option>`).join('')}</select></div></div>
      ${activityTabs('spend')}
      <div id="spendBody"><div class="panel muted" data-i18n="Loading…">Loading…</div></div>`;
  },

  team() {
    const provOpts = [...new Set(state.keys.map(k => k.provider))];
    const net = state.network || {};
    const remoteHost = (net.bound || []).find(h => !h.startsWith('127.') && !h.startsWith('[::1]') && h !== 'localhost');
    const baseUrl = remoteHost ? `http://${remoteHost}:${state.gateway?.port || 8790}/v1` : `http://127.0.0.1:${state.gateway?.port || 8790}/v1`;
    const remote = !!remoteHost;
    return `
      ${mintedKey?.member ? `<div class="panel swap-panel"><h2>Send this to ${esc(mintedKey.label)} now</h2><p class="small muted" data-i18n="This key can't be shown again. Send the key and the base URL together, over a channel you trust.">This key can't be shown again. Send the key and the base URL together, over a channel you trust.</p>
        <div class="onekey">${esc(mintedKey.key)}</div>
        <div class="row" data-style="margin-top:8px"><button class="btn primary" data-copy="${esc(mintedKey.key)}" data-i18n="Copy key">Copy key</button><button class="btn" data-copy="${esc(mintedKey.baseUrl)}" data-i18n="Copy base URL">Copy base URL</button><button class="btn" data-act="mintDone" data-i18n="I've sent it">I've sent it</button></div>
        <p class="small muted" data-style="margin-top:10px">Their gateway call looks like any OpenAI-compatible endpoint: base URL <span class="mono">${esc(mintedKey.baseUrl)}</span>, their key as <span class="mono">Authorization: Bearer …</span></p></div>` : ''}
      <div class="head"><div><h1 data-i18n="Team Members">Team Members</h1><p class="sub">Give each person their own <span class="mono">ik-</span> key to use ${thisMachine()}'s gateway from their own device — same limits as agent keys (providers, models, budget, expiry), revoke one person without touching anyone else, and every request lands in the audit trail. Only a hash is stored, so each key is shown once.</p></div></div>
      ${net.enabled ? `<div class="panel"><h2 data-i18n="Connection for members">Connection for members</h2>
        <div class="kv">
          <div class="muted small">Base URL</div><div class="row"><span class="mono">${esc(baseUrl)}</span><button class="btn sm" data-copy="${esc(baseUrl)}" data-i18n="Copy">Copy</button>${remote ? '' : `<span class="small muted">— loopback: works only on ${thisMachine()}</span>`}</div>
          <div class="muted small" data-i18n="Each member's key">Each member's key</div><div class="small">Their own <span class="mono">ik-</span> key, shown once when you create it. They pass it as <span class="mono">Authorization: Bearer …</span></div>
        </div>
        <p class="small muted" data-style="margin:10px 0 0">Members reach the gateway over Tailscale. The universal key stays loopback-only, and ${thisMachine()} keeps its own network access key — a member key can never read secrets or change the vault, only make model requests within its limits.</p></div>`
      : `<div class="panel swap-panel team-warning"><h2 data-i18n="Remote members need network access">Remote members need network access</h2>
        <p class="small muted">Tailscale network access is off, so member keys only work on ${thisMachine()}. Turn it on in Settings → Tailscale Settings, then member keys work from any device on your tailnet.</p>
        <div class="row" data-style="margin-top:8px"><button class="btn" data-act="gotoNetwork" data-i18n="Open Tailscale settings">Open Tailscale settings</button></div></div>`}
      <div class="panel" id="teamList"><div class="muted" data-i18n="Loading…">Loading…</div></div>
      <div class="panel access-create"><h2 data-i18n="Add a member">Add a member</h2>
        <div class="formgrid">
          <div><label for="tmName" data-i18n="Name">Name</label><input type="text" id="tmName" placeholder="e.g. Sam, PM" maxlength="80"></div>
          <div><label for="tmProviders" data-i18n="Providers (comma separated, blank = all)">Providers (comma separated, blank = all)</label><input type="text" id="tmProviders" placeholder="${esc(provOpts.slice(0, 3).join(', ') || 'groq, google')}"></div>
          <div><label for="tmModels" data-i18n="Models (blank = all, * = prefix)">Models (blank = all, * = prefix)</label><input type="text" id="tmModels" placeholder="e.g. llama-3.3*, ik:free"></div>
          <div><label for="tmBudget" data-i18n="Estimated budget (USD, 0 = none)">Estimated budget (USD, 0 = none)</label><input type="number" id="tmBudget" min="0" step="0.5" value="0"></div>
          <div><label for="tmPeriod" data-i18n="Budget period">Budget period</label><select id="tmPeriod"><option value="monthly" data-i18n="Monthly">Monthly</option><option value="daily" data-i18n="Daily">Daily</option><option value="total" data-i18n="Total">Total</option></select></div>
          <div><label for="tmExpires" data-i18n="Expires (optional)">Expires (optional)</label><input type="date" id="tmExpires"></div>
        </div>
        <div class="row" data-style="margin-top:14px"><button class="btn primary" data-act="teamCreate" data-i18n="Create member key">Create member key</button>
          <span class="small muted">Providers in your vault: ${provOpts.length ? provOpts.map(p => `<span class="tag mono">${esc(p)}</span>`).join(' ') : 'none yet'}</span></div>
      </div>`;
  },

  agentkeys(embedded = false) {
    const provOpts = [...new Set(state.keys.map(k => k.provider))];
    return `
      ${embedded ? `<p class="small muted">Create a separate key per client on the same gateway URL. Each key has its own limits and can be revoked without rotating your main Universal Key.</p>` : `<div class="head"><div><h1 data-i18n="Unique Keys">Unique Keys</h1><p class="sub">One <span class="mono">ik-</span> key per agent, instead of the universal key. Limit it to certain providers or models, give it a budget and an expiry, and revoke it without touching anything else. Only a hash is stored, so the key is shown once.</p></div></div>`}      ${mintedKey && !mintedKey.member ? `<div class="panel swap-panel"><h2 data-i18n="Copy this key now">Copy this key now</h2><p class="small muted">"${esc(mintedKey.label)}" — <span data-i18n="InfinityKeys can't show it again.">InfinityKeys can't show it again.</span></p>
        <div class="onekey">${esc(mintedKey.key)}</div>
        <div class="row" data-style="margin-top:10px"><button class="btn primary" data-copy="${esc(mintedKey.key)}" data-i18n="Copy key">Copy key</button><button class="btn" data-act="mintDone" data-i18n="I've saved it">I've saved it</button></div></div>` : ''}
      <div class="panel" id="scopedList"><div class="muted" data-i18n="Loading…">Loading…</div></div>
      <div class="panel access-create"><h2 data-i18n="New unique key">New unique key</h2>
        <div class="formgrid">
          <div><label for="skLabel" data-i18n="Label">Label</label><input type="text" id="skLabel" placeholder="e.g. Hermes, Cursor" maxlength="80"></div>
          <div><label for="skTier" data-i18n="Tier">Tier</label><select id="skTier" aria-describedby="skTierHint">
            <option value="free" data-i18n="Free: $0 models only">Free: $0 models only</option>
            <option value="cheap" data-i18n="Cheap: free and cheap models">Cheap: free and cheap models</option>
            <option value="paid" data-i18n="Paid: any model, best first">Paid: any model, best first</option>
            <option value="" selected data-i18n="Custom: provider and model limits only">Custom: provider and model limits only</option></select>
            <p id="skTierHint" class="small muted" data-i18n="A tier key sends model “auto” through ik:free, ik:cheap or ik:best and refuses models outside its tier.">A tier key sends model “auto” through ik:free, ik:cheap or ik:best and refuses models outside its tier.</p></div>
          <div><label for="skProviders" data-i18n="Providers (comma separated, blank = all)">Providers (comma separated, blank = all)</label><input type="text" id="skProviders" placeholder="${esc(provOpts.slice(0, 3).join(', ') || 'groq, google')}"></div>
          <div><label for="skModels" data-i18n="Models (blank = all, * = prefix)">Models (blank = all, * = prefix)</label><input type="text" id="skModels" placeholder="e.g. llama-3.3*, ik:free"></div>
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
    return `
      <div class="head"><div><h1 data-i18n="Leak Scan">Leak Scan</h1><p class="sub">Find exposed keys in local files and repositories. Scanning reads files only.</p></div></div>
      ${diagnosticsTabs('leaks')}
      <div class="panel">
        <p class="small muted" data-style="margin-top:0">Looks for API keys sitting in plain files: known key formats, plus any value that matches a key in your vault (compared by hash). Values are always masked. It only reads files; it never edits, moves or deletes anything.</p>
        <label for="leakRoots">Folders to scan (one per line)</label>
        <textarea id="leakRoots" rows="3" class="mono small">${esc(roots.map(x => (x.dotfilesOnly ? `${x.path}  (dotfiles only)` : x.path)).join('\n'))}</textarea>
        <label class="check" data-style="margin:8px 0 0"><input type="checkbox" id="leakICloud" ${leak.includeICloud ? 'checked' : ''}> Also scan my Obsidian iCloud vaults (if ${thisMachine()} has any)</label>
        <div class="row" data-style="margin-top:10px">
          <label class="check grow" data-style="margin:0"><input type="checkbox" id="leakGit" ${leak.includeGit ? 'checked' : ''}> Also search git history (last 300 commits per repo; slower)</label>
          <button class="btn primary" data-act="leakScan" ${leak.running ? 'disabled' : ''}>${leak.running ? 'Scanning…' : 'Scan now'}</button></div>
        <p class="small muted">Skips node_modules, .git internals, build output, binaries and files over 1 MB. Folders you add are remembered. Add a line ending in "(dotfiles only)" (for example <span class="mono">~  (dotfiles only)</span>) to scan just the hidden files at the top of that folder (.zshrc, .env, .npmrc…); home-folder dotfiles are not scanned unless you add them.</p>
      </div>
      ${leak.failed ? `<div role="alert" class="catalog-notice">${esc(tr('Scan failed. Check your folders and try again.'))}</div>` : ''}
      ${r ? `<div class="cards workspace-stats">
          <div class="card stat"><div class="n">${fmtInt(r.stats.filesScanned)}</div><div class="l">Files read</div></div>
          <div class="card stat"><div class="n">${fmtInt(r.stats.filesSkipped)}</div><div class="l" data-i18n="Files skipped">Files skipped</div></div>
          <div class="card stat"><div class="n s-invalid">${r.findings.filter(f => !f.vaultKey).length}</div><div class="l">Not in vault</div></div>
          <div class="card stat"><div class="n s-rate_limited">${r.stats.inVault}</div><div class="l">Copies of vault keys</div></div>
          <div class="card stat"><div class="n">${r.stats.repos}</div><div class="l">Git repos</div></div>
          <div class="card stat"><div class="n">${(r.stats.durationMs / 1000).toFixed(1)}s</div><div class="l">Took</div></div></div>
        <div class="panel">
          <div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">Findings</h2>
            <select id="leakFilter" data-style="width:auto">${[['new', 'Not in vault'], ['vault', 'Copies of vault keys'], ['all', 'All']].map(([v, l]) => `<option value="${v}" ${leak.filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <label class="check" data-style="margin:0"><input type="checkbox" id="leakChain"> Add to fallback chain</label>
            <button class="btn primary sm" data-act="leakImport" ${leak.selected.size ? '' : 'disabled'}>Import ${leak.selected.size} selected</button></div>
          ${shown.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th></th><th>File</th><th>Line</th><th data-i18n="Provider">Provider</th><th>Value</th><th data-i18n="Status">Status</th><th></th></tr></thead><tbody>
            ${shown.slice(0, 1000).sort((a, b) => a.file.localeCompare(b.file)).map(f => `<tr>
              <td>${f.vaultKey ? '' : `<input type="checkbox" data-leak-sel="${f.id}" ${leak.selected.has(f.id) ? 'checked' : ''} aria-label="Select finding ${f.id}">`}</td>
              <td class="mono small" data-style="max-width:420px">${esc(f.file)}</td><td class="small">${esc(f.line)}</td>
              <td class="small">${esc(f.provider ? provName(f.provider) : '—')}</td><td class="mono">${esc(f.masked)}</td>
              <td>${f.vaultKey ? `<span class="badge s-rate_limited">copy of ${esc(f.vaultKey)}</span>` : `<span class="badge s-invalid">not in vault</span>`}${f.inGitHistory ? ' <span class="tag">git history</span>' : ''}</td>
              <td>${f.inGitHistory ? '' : `<button class="btn sm" data-act="leakReveal" data-file="${esc(f.file)}">Show in ${fileManager()}</button>`}</td></tr>`).join('')}
          </tbody></table></div>` : `<div class="empty">${esc(tr(r.findings.length ? 'No findings match this filter.' : !r.stats.filesScanned && !r.stats.commitsScanned ? 'No files or commits were scanned.' : 'No keys detected in scanned content.'))}</div>`}
          <p class="small muted">Importing copies the key into the vault. The file stays as it is; remove the key from it yourself once it's safe.</p>
        </div>` : ''}
      <div class="panel">
        <h2>Honey tokens</h2>
        <p class="catalog-notice small" data-i18n="These tokens are decoys. Keep them separate from working credentials.">These tokens are decoys. Keep them separate from working credentials.</p>
        <p class="small muted" data-style="margin-top:0">Canary keys for catching leaks. Plant one where a leaker would look — a decoy <span class="mono">.env</span>, a shared note, an old config — like leaving marked bills in a drawer. They aren't real keys: the gateway never serves one. If anyone ever <b>tries</b> one against your gateway, you get an instant notification with the source, it lands in the audit trail, and the caller only ever sees the same generic "Invalid API key" a wrong key gets — so they can't tell it was a tripwire.</p>
        ${honeyMinted ? `<div class="swap-panel" data-style="border:1px solid var(--line-strong);border-radius:12px;padding:12px;margin:10px 0"><b>Plant this token now</b><p class="small muted">"${esc(honeyMinted.label)}" — shown only this once. Paste it into the decoy file or note you want to monitor.</p>
          <div class="onekey">${esc(honeyMinted.token)}</div>
          <div class="row" data-style="margin-top:8px"><button class="btn primary" data-copy="${esc(honeyMinted.token)}">Copy token</button><button class="btn" data-act="honeyMintDone">I've planted it</button></div></div>` : ''}
        <div class="formgrid" data-style="margin-top:10px">
          <div><label for="hLabel">Label (where you planted it)</label><input type="text" id="hLabel" maxlength="80" placeholder="e.g. decoy .env in shared folder"></div>
          <div><label for="hNote">Note (optional)</label><input type="text" id="hNote" maxlength="300" placeholder="e.g. planted 2026-11 in old-api.env"></div>
        </div>
        <div class="row" data-style="margin-top:10px"><button class="btn primary" data-act="honeyAdd">Create honey token</button></div>
        <div id="honeyList" data-style="margin-top:12px"><div class="muted small" data-i18n="Loading…">Loading…</div></div>
      </div>`;
  },

  audit() {
    return `
      <div class="head"><div><h1 data-i18n="Keys Audit">Keys Audit</h1><p class="sub" data-i18n="An append-only record of every gateway request (which agent or unique key, which provider and key, tokens, estimated cost, status), every raw-secret request, and unique-key changes. It never contains secrets. The log rotates at 5 MB and keeps one older file.">An append-only record of every gateway request (which agent or unique key, which provider and key, tokens, estimated cost, status), every raw-secret request, and unique-key changes. It never contains secrets. The log rotates at 5 MB and keeps one older file.</p></div>
        <button class="btn" data-act="auditRefresh" data-i18n="Refresh">Refresh</button></div>
      ${activityTabs('audit')}
      <div class="panel"><div class="formgrid audit-filters">
        <div><label for="auQ" data-i18n="Search">Search</label><input type="text" id="auQ" class="search" value="${esc(auditFilter.q)}" data-i18n-placeholder="Key, model or path…" placeholder="Key, model or path…"></div>
        <div><label for="auAgent" data-i18n="Agent">Agent</label><input type="text" id="auAgent" value="${esc(auditFilter.agent)}" data-i18n-placeholder="label or id" placeholder="label or id"></div>
        <div><label for="auProvider" data-i18n="Provider">Provider</label><input type="text" id="auProvider" value="${esc(auditFilter.provider)}" data-i18n-placeholder="e.g. groq" placeholder="e.g. groq"></div>
        <div><label for="auEvent" data-i18n="Event">Event</label><select id="auEvent">${[['', 'All'], ['request', 'Requests'], ['blocked', 'Blocked'], ['secret_access', 'Secret requests'], ['scoped_key_created', 'Key created'], ['scoped_key_revoked', 'Key revoked']]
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
      <div class="head"><div><h1 data-i18n="Settings">Settings</h1><p class="sub">InfinityKeys ${esc(state.version)} · data in <span class="mono">${esc(state.home)}</span></p></div>
        <button type="button" class="btn" data-goto="localmodels" data-i18n="Local Models">Local Models</button></div>
      <div class="settings-layout">
        <div class="settings-index" role="navigation" data-i18n-label="Settings sections" aria-label="Settings sections">${SETTINGS_INDEX.map(([id, label]) => `<button type="button" data-act="ukJump" data-target="${id}" data-i18n="${label}">${label}</button>`).join('')}</div>
        <div class="settings-jump"><label for="settingsJump" data-i18n="Jump to setting">Jump to setting</label><select id="settingsJump">${SETTINGS_INDEX.map(([id, label]) => `<option value="${id}" data-i18n="${label}">${label}</option>`).join('')}</select></div>
        <div class="settings-form">
      <section class="panel settings-sec" id="languagePanel">
        <label for="desktopLanguage" data-i18n="Language">Language</label>
        <select id="desktopLanguage" data-style="width:auto" aria-describedby="languageCoverage">
          ${Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}" lang="${code}"${code === locale ? ' selected' : ''}>${name}</option>`).join('')}
        </select>
        <p id="languageCoverage" class="small muted" data-i18n="Some screens and messages are still in English.">Some screens and messages are still in English.</p>
      </section>
      <section class="panel settings-sec" id="appearancePanel">${appearancePanel()}</section>
      <section class="panel settings-sec" id="generalPanel">${secH('general', 'General')}<div class="kv">
        <div class="muted small" data-i18n="Gateway">Gateway</div><div class="row small" id="gwStatus">${gatewayStatusHTML(state.gateway)}<button class="btn sm" data-act="gwRestart" data-i18n="Restart">Restart</button></div>
        <div class="muted small" data-i18n="Gateway port">Gateway port</div><div class="row"><input type="number" id="setPort" value="${esc(s.gatewayPort)}" data-style="width:120px" min="1024" max="65535"></div>
        <div class="muted small" data-i18n="Auto health check">Auto health check</div><div><select id="setCheck" data-style="width:auto">${[[0, 'Off'], [15, 'Every 15 min'], [60, 'Every hour'], [360, 'Every 6 hours'], [1440, 'Daily']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.checkIntervalMin) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select></div>
        <div class="muted small" data-i18n="Rotation reminders">Rotation reminders</div><div class="row"><input type="number" id="setLead" min="0" max="365" value="${esc(s.reminderLeadDays ?? 7)}" data-style="width:90px"><span class="small muted" data-i18n="days before a key expires or is due for rotation">days before a key expires or is due for rotation</span></div>
        <div class="muted small" data-i18n="Provider list feed">Provider list feed</div><div><input type="url" id="setFeed" data-i18n-placeholder="https://…/providers.json (optional)" placeholder="https://…/providers.json (optional)" value="${esc(s.providersFeedUrl)}"><div class="small muted" data-i18n="Refreshed daily. Leave blank to use the bundled list.">Refreshed daily. Leave blank to use the bundled list.</div></div>
        ${updates.row}
      </div>
      <div class="row" data-style="margin-top:16px"><button class="btn primary" data-act="saveSettings" data-i18n="Save">Save</button>${updates.buttons}<button class="btn" data-act="openHome" data-i18n="Open data folder">Open data folder</button></div></section>
      <section class="panel settings-sec" id="networkPanel">${secH('tailscale', 'Tailscale Settings')}<div class="muted small" data-i18n="Loading network settings…">Loading network settings…</div></section>
      <section class="panel settings-sec" id="profilesPanel">${profilesPanel()}</section>
      <section class="panel settings-sec" id="securityPanel">${secH('security', 'Security')}<div class="kv">
        <div class="muted small" data-i18n="Auto-lock">Auto-lock</div><div class="row"><select id="setLock" data-style="width:auto">${[[0, 'Off'], [2, 'After 2 idle minutes'], [5, 'After 5 idle minutes'], [15, 'After 15 idle minutes'], [60, 'After 1 idle hour']]
          .map(([v, l]) => `<option value="${v}" ${Number(s.security?.autoLockMin || 0) === v ? 'selected' : ''} data-i18n="${l}">${l}</option>`).join('')}</select><span class="small muted" data-i18n="Hides keys until you unlock. The gateway keeps running.">Hides keys until you unlock. The gateway keeps running.</span></div>
        ${onMac() ? `<div class="muted small">Touch ID</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setTouch" ${s.security?.touchId ? 'checked' : ''}> <span data-i18n="Ask for Touch ID (or the app passcode) before showing or copying a secret">Ask for Touch ID (or the app passcode) before showing or copying a secret</span></label>
          <div class="small muted">${state.touchIdAvailable ? 'Turning security down (Touch ID off, longer auto-lock, agent secret access on, network access) always asks for Touch ID.' : (s.security?.appPass ? `${ThisMachine()} has no Touch ID, so the app passcode is used instead.` : `⚠ ${ThisMachine()} has no Touch ID and no app passcode is set, so the lock and this setting check nothing. Set an app passcode below.`)}</div></div>` : ''}
        ${state.platform === 'win32' ? `<div class="muted small">Windows Hello</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setHello" ${s.security?.windowsHello ? 'checked' : ''} ${!s.security?.windowsHello && (!state.windowsHelloIncluded || !s.security?.appPass || state.profiles.length > 1) ? 'disabled' : ''}> <span data-i18n="Use Windows Hello to unlock InfinityKeys and approve sensitive actions">Use Windows Hello to unlock InfinityKeys and approve sensitive actions</span></label>
          <div class="small muted">${esc(tr(state.profiles.length > 1 ? 'Multiple profiles use their own app passcodes.' : !state.windowsHelloIncluded ? 'Windows Hello is unavailable in this build. Use an app passcode.' : !s.security?.appPass ? 'Set an app passcode below first. It is your fallback if Windows Hello is unavailable.' : 'Requires Windows 11 with Windows Hello set up. Your app passcode still works as a fallback.'))}</div></div>` : ''}
        <div class="muted small">App passcode</div><div class="row"><input type="password" id="appPass" data-i18n-placeholder="${s.security?.appPass ? 'Change app passcode' : 'Set an app passcode (8+ characters)'}" autocomplete="new-password" data-style="max-width:240px">${pwShow('appPass')}
          <button class="btn sm" data-act="appPassSet" data-i18n="Save passcode">Save passcode</button>${s.security?.appPass ? '<button class="btn sm danger" data-act="appPassClear" data-i18n="Remove">Remove</button>' : ''}
          <span class="small muted">Used to unlock and to approve security changes${onMac() ? ' when Touch ID isn\'t available' : ''}.</span></div>
        <div class="muted small">Vault passphrase</div><div>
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
        <div class="muted small" data-i18n="Clipboard auto-clear">Clipboard auto-clear</div><div class="row"><input type="number" id="setClipClear" min="0" max="600" value="${esc(s.security?.clipboardClearSec ?? 30)}" data-style="width:90px"><span class="small muted" data-i18n="seconds after copying a secret (0 = keep). Covers Copy, the universal key, cloud secrets and agent snippets.">seconds after copying a secret (0 = keep). Covers Copy, the universal key, cloud secrets and agent snippets.</span></div>
        <div class="muted small" data-i18n="Clipboard watcher">Clipboard watcher</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setClip" ${s.clipboardWatch ? 'checked' : ''}> <span data-i18n="When I copy something that looks like a new API key, offer to save it">When I copy something that looks like a new API key, offer to save it</span></label><div class="small muted" data-i18n="Off by default. Nothing is saved unless you click the notification and confirm.">Off by default. Nothing is saved unless you click the notification and confirm.</div></div>
        <div class="muted small" data-i18n="Alert webhook">Alert webhook</div><div><input type="url" id="setHook" placeholder="${s.alerts?.webhookHost ? `Set (${esc(s.alerts.webhookHost)}). Type a new URL to replace it` : 'https://… (Discord, Telegram or generic; leave empty)'}" value="">${s.alerts?.webhookHost ? '<button class="btn sm" data-act="hookRemove" data-style="margin-top:6px" data-i18n="Remove webhook">Remove webhook</button>' : ''}<div class="small muted">Optional, empty by default, https only. Sent when every key in the chain fails, a usage cap is reached, or a key stops working. The payload has key names, providers and states only, never a secret. For Telegram, put <span class="mono">?chat_id=…</span> in the URL.</div></div>
      </div><div class="row" data-style="margin-top:12px"><button class="btn primary" data-act="saveSecurity" data-i18n="Save security settings">Save security settings</button></div></section>
      <section class="panel settings-sec" id="exportPanel">${secH('export', 'Export &amp; Import Keys')}
        <p class="small muted" data-i18n="Saves every key (provider, name, label, note, tags, env variable name, value, created date) plus your cloud credentials and OAuth tokens to one file. Files are saved with owner-only permissions (600) and every export is written to the audit log.">Saves every key (provider, name, label, note, tags, env variable name, value, created date) plus your cloud credentials and OAuth tokens to one file. Files are saved with owner-only permissions (600) and every export is written to the audit log.</p>
        <h3 class="sub-h">Encrypted export <span class="tag" data-i18n="recommended">recommended</span></h3>
        <p class="small muted"><span data-i18n="A JSON file with a readable header and the keys encrypted under a password you choose (scrypt + AES-256-GCM). Use the same password to import it.">A JSON file with a readable header and the keys encrypted under a password you choose (scrypt + AES-256-GCM). Use the same password to import it.</span></p>
        <div class="row"><input type="password" id="exPass" data-i18n-placeholder="Export password (10+ characters)" placeholder="Export password (10+ characters)" autocomplete="new-password" data-style="max-width:240px">${pwShow('exPass')}
          <input type="password" id="exPass2" data-i18n-placeholder="Repeat password" placeholder="Repeat password" autocomplete="new-password" data-style="max-width:200px">${pwShow('exPass2')}
          <button class="btn primary" data-act="exportEnc" data-i18n="Export encrypted…">Export encrypted…</button></div>
        <h3 class="sub-h" data-i18n="Unencrypted export">Unencrypted export</h3>
        <div class="warnline small" data-i18n="⚠ Anyone who opens this file can use every key in it. Use it only to move keys into another tool, then delete the file.">⚠ Anyone who opens this file can use every key in it. Use it only to move keys into another tool, then delete the file.</div>
        <div class="row" data-style="margin-top:8px"><select id="exPlainFmt" data-style="width:auto"><option value="plain" data-i18n="Plain JSON (.json)">Plain JSON (.json)</option><option value="env" data-i18n=".env file (NAME=value)">.env file (NAME=value)</option></select>
          <button class="btn danger" data-act="exportPlain" data-i18n="Export without encryption…">Export without encryption…</button></div>
        <h3 class="sub-h">Key register <span class="tag" data-i18n="no secrets">no secrets</span></h3>
        <p class="small muted">A Markdown table of every key in this profile, with purpose, environment, how agents reach it, dates, dashboard link, status and last health. It never contains a key value, not even a masked one, so it's safe to keep in your notes. Agents can get the same table through the MCP <span class="mono">key_register</span> tool.</p>
        <div class="row"><button class="btn" data-act="exportRegister" data-i18n="Export key register…">Export key register…</button></div>
        <h3 class="sub-h" data-i18n="Import an export">Import an export</h3>
        <div class="row"><input type="password" id="imPass" data-i18n-placeholder="Export password (blank for a plain file)" placeholder="Export password (blank for a plain file)" autocomplete="off" data-style="max-width:280px">${pwShow('imPass')}
          <button class="btn" data-act="importExport" data-i18n="Import export file…">Import export file…</button><span class="small muted" data-i18n="Keys you already have are skipped.">Keys you already have are skipped.</span></div></section>
      <section class="panel settings-sec" id="recoveryBackup">${secH('backup', 'Recovery Backup')}
        <p class="small muted" data-i18n="Keep the encrypted backup file somewhere you can reach without this device. Save its backup passphrase separately. You need both to recover your keys; a Web Vault login reset cannot decrypt a backup.">Keep the encrypted backup file somewhere you can reach without this device. Save its backup passphrase separately. You need both to recover your keys; a Web Vault login reset cannot decrypt a backup.</p>
        <p class="small muted" data-i18n="Restore on a new device brings API keys, stored credentials, and fallback order into an empty profile. It keeps this device’s security settings and Universal Key. Set up device unlock again and review routing and spend limits before reconnecting your agents.">Restore on a new device brings API keys, stored credentials, and fallback order into an empty profile. It keeps this device’s security settings and Universal Key. Set up device unlock again and review routing and spend limits before reconnecting your agents.</p>
        <div class="row"><input type="password" id="bkPass" aria-label="${esc(tr('Backup passphrase'))}" data-i18n-placeholder="Backup passphrase (10+ characters)" placeholder="Backup passphrase (10+ characters)" autocomplete="new-password" data-style="max-width:300px">${pwShow('bkPass')}
          <button class="btn primary" data-act="backupCreate" data-i18n="Create backup…">Create backup…</button>
          <select id="bkMode" aria-label="${esc(tr('Restore mode'))}" data-style="width:auto"><option value="recover" data-i18n="Restore on a new device">Restore on a new device</option><option value="merge" data-i18n="Restore: merge into this vault">Restore: merge into this vault</option><option value="replace" data-i18n="Restore: replace this vault">Restore: replace this vault</option></select>
          <button class="btn" data-act="backupRestore" data-i18n="Restore…">Restore…</button></div></section>
      <section class="panel settings-sec" id="gitHookPanel">${secH('git', 'Git Pre-commit Hook')}
        <p class="small muted">Blocks a commit when the staged files contain an API key, using the same detector as Leak Scan. Bypass once with <span class="mono">git commit --no-verify</span>. Existing hooks you wrote are never overwritten.</p>
        <button class="btn" data-act="hookInstall" data-i18n="Install in a repository…">Install in a repository…</button></section>
      <section class="panel settings-sec danger-zone" id="dangerPanel">${secH('danger', 'Danger zone')}
        <p class="small muted">Remove every API key, cloud credential and OAuth token you've inserted into the <b>${esc(state.profile?.name || 'current')}</b> profile. Your settings, passcodes and the universal key stay. You'll see exactly what goes first, then confirm with ${onMac() ? 'Touch ID (or your app passcode)' : 'your app passcode (if set)'} and by typing a phrase. By default an encrypted safety copy is kept so you can undo it. <b>That copy still holds the removed secrets</b> (as do older backups), so removing is not erasing: revoke keys at the provider if they must stop working.</p>
        <button class="btn danger" data-act="removeAll" data-i18n="Remove all data…">Remove all data…</button></section>
        </div>
      </div>`;
  }
};

// Keys the vault holds as API keys that are really tokens (a name like CLAUDE_CODE_OAUTH_TOKEN or DISCORD_BOT_TOKEN). The API-key
// checker reads them as "invalid", and one in the fallback chain would be sent to an LLM provider. One click moves them.
function tokenStrayPanel(strays, compact = false) {
  if (!strays.length) return '';
  return `<div class="panel swap-panel"><div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">${strays.length} ${strays.length === 1 ? 'key is' : 'keys are'} really ${strays.length === 1 ? 'a token' : 'tokens'}</h2>
      <button class="btn sm primary" data-act="moveTokens" data-ids="${esc(strays.map(k => k.id).join(','))}">Move ${strays.length === 1 ? 'it' : 'all'} to Tokens</button></div>
    <p class="small muted">${compact ? 'These are stored as API keys. They are not health-checked, and they are kept out of the fallback chain and every route. ' : ''}Moving one stores its secret in Tokens and removes the API-key entry. The value itself is not changed.</p>
    ${strays.map(k => `<div class="swap-row"><div class="grow"><b>${esc(k.name)}</b> <span class="small muted">${esc(k.masked)}</span>${k.inChain ? ' <span class="pill">in fallback chain</span>' : ''}</div>
      <button class="btn sm" data-act="moveTokens" data-ids="${esc(k.id)}">Move to Tokens</button></div>`).join('')}</div>`;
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
  const jumpToLocalModels = view === 'localmodels';
  if (jumpToLocalModels) { view = 'universal'; localModelsOpen = true; }
  // The Settings gear lives in .nav-bottom (outside #nav), so it is matched by data-view as well.
  for (const b of document.querySelectorAll('#nav button, .nav-bottom button[data-view]')) {
    const parent = view === 'tokens' ? 'vault'
      : view === 'diagnostics' ? 'leaks' : ACTIVITY_VIEWS.includes(view) ? 'activity' : view;
    const on = b.dataset.view === parent;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  renderSidebarUpdate();
  // A sealed (passphrase-protected, not yet unlocked) profile has no vault data to draw any view from.
  // Nothing is drawn behind the lock screen, and nothing else is loaded or asked for while locked.
  if (view !== 'universal' || state.sealed || state.locked) { localModelsOpen = false; clearLocalModels(); }
  if (state.sealed || state.locked) {
    agentSetupCache = null;
    mcpInfoCache = null;
    if (modal.open && modal.classList.contains('client-setup-dialog')) modal.close('cancel');
    main.innerHTML = ''; renderLock(); return;
  }
  const onTab = main.contains(document.activeElement) && document.activeElement.matches('[role="tab"]');
  const focusId = document.activeElement?.id; const pos = document.activeElement?.selectionStart;
  if (!views[view]) view = 'vault';
  document.documentElement.setAttribute('data-view', view);
  const menuLabel = $('#navMenuLabel');
  if (menuLabel) menuLabel.textContent = view === 'settings' ? tr('Settings') : (document.querySelector('#nav button.active span:not(.ico)')?.textContent || '');
  main.innerHTML = views[view]();
  for (const [id, key] of [['vaultProtect', 'protect'], ['vaultMoreBroken', 'moreBroken'], ['vaultOther', 'other'], ['ukAbout', 'ukAbout'], ['ukEndpoints', 'ukEndpoints'], ['connectAbout', 'connectAbout']]) {
    const d = $('#' + id);
    if (d && vaultOpen[key] && !d.open) d.open = true;
    d?.addEventListener('toggle', () => { if (d.isConnected) vaultOpen[key] = d.open; });
  }
  const extraKeys = $('#additionalGatewayKeys');
  extraKeys?.addEventListener('toggle', () => { if (extraKeys.isConnected) additionalGatewayKeysOpen = extraKeys.open; });
  main.insertAdjacentHTML('afterbegin', updateBanner());
  if (focusId && $('#' + focusId)) { const el = $('#' + focusId); el.focus(); if (pos != null && el.setSelectionRange) el.setSelectionRange(pos, pos); }
  // One Tab stop per tab strip; the arrow keys move inside it. Redrawing must not drop focus from the strip.
  for (const tab of main.querySelectorAll('[role="tab"]')) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
  if (onTab) (main.querySelector('[role="tab"][aria-selected="true"]') || main).focus({ preventScroll: true });
  if (view === 'universal') loadLog();
  if (view === 'home') loadHome();
  if (view === 'vault') loadCloud();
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
  if (view === 'settings') { decoratePreviews(); loadNetwork(); }
  renderLock();
  if (view === 'agents') { loadAgents(); loadMcp(); }
  if (view === 'monitor') loadReports();
  if (view === 'universal') { loadRoutes(); loadCombos(); loadResilience(); }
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
      <div class="muted small" data-i18n="Gateway">Gateway</div><div>${d.gateway.running ? `${esc(tr('on'))} :${esc(d.gateway.port)}` : `${esc(tr('off'))}${d.gateway.error ? ` — ${esc(d.gateway.error)}` : ''}`}</div>
      <div class="muted small" data-i18n="Keystore">Keystore</div><div class="mono">${esc(d.keystore)}</div>
      <div class="muted small" data-i18n="Clipboard auto-clear">Clipboard auto-clear</div><div>${esc(d.clipboardClearSec)}s</div>
      <div class="muted small" data-i18n="Alert webhook">Alert webhook</div><div>${esc(tr(d.webhook ? 'set' : 'off'))}</div>
    </div>
    <div class="cards workspace-stats" data-style="margin-top:16px">${[['total','Keys'],['valid','Valid'],['invalid','Invalid'],['provider_down','Provider down'],['no_credits','No credits']].map(([k,l]) => `<div class="card stat"><div class="n">${c[k] ?? 0}</div><div class="l" data-i18n="${esc(l)}">${l}</div></div>`).join('')}</div>
    ${d.health.issues?.length ? `<ul class="issues small">${d.health.issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
    <h2 data-i18n="Usage today by agent">Usage today by agent</h2>
    ${agents.length ? `<table class="mini"><thead><tr><th data-i18n="Agent">Agent</th><th class="num" data-i18n="Requests">Requests</th><th class="num" data-i18n="Est. cost">Est. cost</th></tr></thead><tbody>
      ${agents.map(([id, b]) => `<tr><td>${esc(id)}</td><td class="num">${fmtInt(b.requests)}</td><td class="num">${money(b.cost)}</td></tr>`).join('')}</tbody></table>` : '<p class="small muted" data-i18n="No gateway traffic today.">No gateway traffic today.</p>'}
    <h2 data-i18n="Recent gateway events">Recent gateway events</h2>
    ${(d.log || []).length ? `<div class="diag-events">${d.log.map(e => `<div class="small"><time class="muted">${esc(e.at || '')}</time><b>${esc(e.type || '')}</b><span>${esc(e.key || '')}</span><span class="mono">${esc(e.status || '')}</span></div>`).join('')}</div>` : '<p class="small muted" data-i18n="No events yet.">No events yet.</p>'}`;
}

const PALETTE = [
  ['home', 'Home'],
  ['vault', 'Vault'],
  ...VAULT_TABS.map(({ id, label }) => [
    id === 'tokens' || id === 'providers' ? id : `vault:${id}`,
    `Vault › ${label}`
  ]),
  ['leaks', 'Security & Diagnostics › Leak Scan'], ['universal', 'Universal Key'], ['spend', 'Activity › Usage'], ['agentkeys', 'Unique Keys'], ['team', 'Team Members'],
  ['audit', 'Keys Audit'], ['providers', 'Free Providers'], ['agents', 'Agents & MCP'],
  ['monitor', 'Agent Monitor'], ['localmodels', 'Universal Key › Local Models'], ['diagnostics', 'Security & Diagnostics › Diagnostics'], ['settings', 'Settings'],
  ['settings#networkPanel', 'Settings › Tailscale Settings'], ['settings#exportPanel', 'Settings › Export & Import Keys'], ['settings#appearancePanel', 'Settings › Appearance']
];
// What Search can do besides opening a page. Each runs the same handler as its button, so every existing check and confirmation applies.
const PALETTE_ACTIONS = [['checkAll', 'Check all keys'], ['ukCopy', 'Copy universal key'], ['add', 'Add key'], ['import', 'Import files'], ['paste', 'Paste keys'], ['lockNow', 'Lock now']];
let paletteOpener = null;   // what had focus before Search opened, so Escape can go back to it
function openPalette() {
  if (!state || state.locked || state.sealed || document.querySelector('dialog[open]')) return;
  const box = $('#palette'); if (!box || !box.hidden) return;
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
  const actions = terms.length ? PALETTE_ACTIONS.map(([act, label]) => [act, act === 'ukCopy' ? `${tr(label)}: ${tr(ukNow()?.name || '')}` : tr(label)])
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
  if (e.target.closest?.('#nav button, .nav-bottom button, #navScrim') || !e.target.closest?.('.sidebar')) closeNavDrawer({ toMain: !!e.target.closest?.('#nav button, .nav-bottom button[data-view], #navProfilePill') });
  for (const menu of document.querySelectorAll('.row-more[open]')) if (!menu.contains(e.target)) menu.open = false;
  if (e.target.closest?.('#navPalBtn')) { if ($('#palette').hidden) openPalette(); else closePalette({ restoreFocus: true }); return; }
  if (!e.target.closest?.('#palette')) closePalette();
  // An action chosen in Search closes it; the action itself runs in the main click handler below.
  if (e.target.closest?.('#palette [data-act]')) closePalette();
  if (e.target.closest?.('#navProfilePill')) { view = 'settings'; render(); $('#profilesPanel')?.scrollIntoView({ block: 'start' }); return; }
  const vf = e.target.closest?.('[data-vault-filter]');
  if (vf) { vaultStateFilter = vf.dataset.vaultFilter; render(); return; }
  const vc = e.target.closest?.('[data-vault-cat]');
  if (vc) { vaultCategoryFilter = vc.dataset.vaultCat; view = 'vault'; render(); return; }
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
    ${rows.map(([id, b]) => `<tr><td>${esc(names[id] || id)}${b.unpriced ? ` <span class="tag" title="Requests with no known price" data-i18n-title="Requests with no known price">${b.unpriced} <span data-i18n="unpriced">unpriced</span></span>` : ''}${b.cached ? ` <span class="tag">${b.cached} <span data-i18n="cached">cached</span></span>` : ''}
        <div class="share"><div class="meter" aria-hidden="true"><span data-style="width:${share(b)}%"></span></div><span class="small muted">${share(b)}% <span data-i18n="of requests">of requests</span></span></div></td>
      <td class="num">${fmtInt(b.requests)}</td><td class="num">${fmtInt(b.tokensIn)}</td><td class="num">${fmtInt(b.tokensOut)}</td><td class="num">${money(b.cost)}</td></tr>`).join('')}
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

async function loadSpend() {
  const [u, c] = await Promise.all([call('usage:summary', spendPeriod), call('cache:stats')]);
  const el = $('#spendBody'); if (!el || view !== 'spend') return;
  const s = u.summary; const caps = u.caps; const cfg = u.capsConfig || {};
  state._warnAt = caps.warnAtPct;
  const hit = c.stats.hits + c.stats.misses ? `${Math.round(c.stats.hitRate * 100)}%` : '—';
  el.innerHTML = `
    <div class="cards cards-spend">
      <div class="card stat"><div class="n">${money(s.total.cost)}</div><div class="l" data-i18n="Est. cost">Est. cost</div></div>
      <div class="card stat"><div class="n">${fmtInt(s.total.requests)}</div><div class="l" data-i18n="Requests">Requests</div></div>
      <div class="card stat"><div class="n">${fmtInt(s.total.tokensIn + s.total.tokensOut)}</div><div class="l">Tokens</div></div>
      <div class="card stat"><div class="n ${s.total.errors ? 's-invalid' : ''}">${fmtInt(s.total.errors)}</div><div class="l" data-i18n="Failed">Failed</div></div>
      <div class="card stat"><div class="n">${hit}</div><div class="l" data-i18n="Cache hit rate">Cache hit rate</div></div>
      <div class="card stat" title="Cache: what cache hits would have cost. Free tiers: what free answers would have cost at the same model's list price, where one is known."><div class="n">${money(s.saved?.total || 0)}</div><div class="l" data-i18n="Saved">Saved</div><div class="small muted"><span data-i18n="cache">cache</span> ${money(s.saved?.cache || 0)} · <span data-i18n="free tiers">free tiers</span> ${money(s.saved?.freeTier || 0)}</div></div>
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
          <td><input type="number" min="0" step="0.5" data-capkey="${esc(k.id)}" data-capfield="dailyUsd" value="${esc(cfg.perKey?.[k.id]?.dailyUsd || 0)}" data-style="width:110px" aria-label="Daily cap for ${esc(k.name)}"></td>
          <td><input type="number" min="0" step="1" data-capkey="${esc(k.id)}" data-capfield="monthlyUsd" value="${esc(cfg.perKey?.[k.id]?.monthlyUsd || 0)}" data-style="width:110px" aria-label="Monthly cap for ${esc(k.name)}"></td></tr>`).join('')}</tbody></table>` : '<div class="small muted" data-i18n="Add keys first.">Add keys first.</div>'}
      </details>
      <div class="row" data-style="margin-top:14px"><button class="btn primary" data-act="saveCaps" data-i18n="Save caps">Save caps</button><span class="small muted" data-i18n="You get a Mac notification at the warning level and again when a cap is reached.">You get a Mac notification at the warning level and again when a cap is reached.</span></div>
    </div>
    <div class="split">${breakdown('By provider', s.byProvider, Object.fromEntries(providers.providers.map(p => [p.id, p.name])))}${breakdown('By model', s.byModel)}</div>
    ${speedPanel(s.speed, Object.fromEntries(providers.providers.map(p => [p.id, p.name])))}
    <div class="split">${breakdown('By key', s.byKey, u.keyNames)}${breakdown('By agent', s.byAgent, u.agentNames)}</div>
    <div class="panel"><h2 data-i18n="Response cache">Response cache</h2>
      <div class="formgrid">
        <div><label class="check" data-style="margin:0"><input type="checkbox" id="cacheOn" ${c.settings?.enabled ? 'checked' : ''}> <span data-i18n="Cache identical requests">Cache identical requests</span></label></div>
        <div><label for="cacheTtl" data-i18n="Keep for (seconds)">Keep for (seconds)</label><input type="number" id="cacheTtl" min="10" value="${esc(c.settings?.ttlSeconds || 3600)}"></div>
        <div><label for="cacheMax" data-i18n="Size limit (MB)">Size limit (MB)</label><input type="number" id="cacheMax" min="1" value="${esc(c.settings?.maxMb || 50)}"></div>
      </div>
      <p class="small muted">${locale === 'es' ? `Desactivada por defecto. Solo se reutilizan solicitudes idénticas sin transmisión del mismo agente. Las respuestas en caché cuestan $0. Un cliente puede omitir la caché para una solicitud con <span class="mono">Cache-Control: no-store</span> o <span class="mono">x-infinitykeys-cache: off</span>. Ahora: ${fmtInt(c.stats.entries)} entradas, ${(c.stats.bytes / 1048576).toFixed(1)} MB, ${fmtInt(c.stats.hits)} aciertos / ${fmtInt(c.stats.misses)} fallos.` : `Off by default. Only identical, non-streaming requests from the same agent are reused, and cached answers cost $0. A client can skip the cache for one request with <span class="mono">Cache-Control: no-store</span> or <span class="mono">x-infinitykeys-cache: off</span>. Now: ${fmtInt(c.stats.entries)} entries, ${(c.stats.bytes / 1048576).toFixed(1)} MB, ${fmtInt(c.stats.hits)} hits / ${fmtInt(c.stats.misses)} misses.`}</p>
      <div class="row"><button class="btn primary" data-act="saveCache" data-i18n="Save cache settings">Save cache settings</button><button class="btn danger" data-act="clearCache" data-i18n="Clear cache">Clear cache</button></div>
    </div>
    <div class="panel"><h2 data-i18n="Price overrides">Price overrides</h2>
      <p class="small muted">${locale === 'es' ? `Las estimaciones se basan en precios de lista aproximados en USD por millón de tokens. Puedes fijar un precio por prefijo del nombre del modelo, opcionalmente con el formato <span class="mono">provider/model</span>. Ejemplo: <span class="mono">{"gpt-5": {"in": 1.25, "out": 10}}</span>` : `Estimates use approximate list prices in USD per 1M tokens. Override any model by name prefix, optionally as <span class="mono">provider/model</span>. Example: <span class="mono">{"gpt-5": {"in": 1.25, "out": 10}}</span>`}</p>
      <textarea id="priceOverrides" rows="4" class="mono small">${esc(JSON.stringify(state.settings.pricingOverrides || {}, null, 2))}</textarea>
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
      <td class="small">${k.budgetUsd ? `${money(k.spentUsd)} / ${money(k.budgetUsd)} ${esc(k.budgetPeriod)}<div class="meter ${k.spentUsd >= k.budgetUsd ? 'over' : ''}"><span data-style="width:${Math.min(100, (k.spentUsd / k.budgetUsd) * 100).toFixed(1)}%"></span></div>` : `${money(k.spentUsd)} · <span data-i18n="no budget">no budget</span>`}</td>
      <td class="small">${esc(dateOnly(k.expiresAt))}<div class="small muted"><span data-i18n="Last used">Last used</span> · ${esc(ago(k.lastUsedAt))}</div></td>
      <td>${k.state === 'active' ? '<span class="badge s-valid" data-i18n="active">active</span>' : k.state === 'expired' ? '<span class="badge s-rate_limited" data-i18n="expired">expired</span>' : '<span class="badge s-invalid" data-i18n="revoked">revoked</span>'}</td>
      <td>${k.state === 'revoked' ? '' : `<button class="btn sm danger" data-act="${member ? 'revokeMember' : 'revokeScoped'}" data-id="${esc(k.id)}" data-i18n="Revoke">Revoke</button>`}</td></tr>`).join('')}
  </tbody></table></div>` : `<div class="empty">${esc(tr(empty))}</div>`}`;
}

async function loadHoney() {
  const list = await call('honey:list').catch(() => []);
  const el = $('#honeyList'); if (!el || view !== 'leaks') return;
  el.innerHTML = list.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th>Label</th><th>Token</th><th>Note</th><th>Created</th><th>Triggered</th><th>Last source</th><th></th></tr></thead><tbody>
    ${list.map(h => `<tr><td><b>${esc(h.label)}</b></td><td class="mono">${esc(h.hint)}</td><td class="small muted">${esc(h.note || '—')}</td>
      <td class="small">${esc(dateOnly(h.createdAt))}</td>
      <td>${h.triggeredAt ? `<span class="badge s-invalid">used ×${h.triggerCount}</span><div class="small muted">${esc(ago(h.triggeredAt))}</div>` : '<span class="badge s-valid">untouched</span>'}</td>
      <td class="small mono">${esc(h.lastSource || '—')}</td>
      <td><button class="btn sm danger" data-act="honeyRemove" data-id="${esc(h.id)}">Remove</button></td></tr>`).join('')}
  </tbody></table></div>` : '<p class="small muted">No honey tokens yet. Create one above and paste it into a decoy file, an old config, or any note a leaker would find.</p>';
}

async function loadTeam() {
  const list = await call('team:list');
  const el = $('#teamList'); if (!el || view !== 'team') return;
  el.innerHTML = accessInventory(list, true);
}

let routeCache = [];
async function loadRoutes() {
  const [routes, groups] = await Promise.all([call('routes:get'), call('chain:options').catch(() => [])]);
  routeCache = routes;
  const el = $('#routesPanel'); if (!el || view !== 'universal') return;
  const provOpts = groups.map(g => {
    // Discover with one saved key for this provider, preferring a healthy key already in the chain.
    const key = [...g.keys].sort((a, b) => Number(b.state === 'valid') - Number(a.state === 'valid')
      || (a.chainPosition ?? Infinity) - (b.chainPosition ?? Infinity))[0];
    return `<option value="${esc(g.provider)}" data-catalog-key="${esc(key?.id || '')}">${esc(g.providerName)} (${g.keys.length} key${g.keys.length === 1 ? '' : 's'})</option>`;
  }).join('');
  const explicitAlias = 'ik:uncensored';
  const exactKeys = groups.flatMap(g => g.keys.map(key =>
    `<option value="${esc(key.id)}" data-provider="${esc(g.provider)}" data-catalog-key="${esc(key.id)}">${esc(g.providerName)} · ${esc(key.name)}</option>`)).join('');
  const desc = { [explicitAlias]: 'Opt-in only. Choose a saved endpoint and the exact model it serves. This alias does not change guardrails or use the ordinary fallback chain.', 'ik:free': 'Free-tier keys only', 'ik:cheap': 'Lowest estimated price first', 'ik:fast': 'Free tiers first, then the fastest providers', 'ik:best': 'Most capable models first, free tiers win ties' };
  el.innerHTML = `<h2>Smart routing</h2>
    <p class="small muted" data-i18n="Moderation labels describe catalog metadata, not model behavior or InfinityKeys guardrails.">Moderation labels describe catalog metadata, not model behavior or InfinityKeys guardrails.</p>
    <p class="small muted" data-i18n="Choose a provider, click Choose model, then select a model and click Add to save it to that route.">Choose a provider, click Choose model, then select a model and click Add to save it to that route.</p>
    <p class="small muted">Send one of these as the <span class="mono">model</span> and the gateway picks a healthy key and model for you, then falls back down the list like the chain does. Leave an alias on automatic, or pick providers you have saved keys for, in the order you want.</p>
    ${routes.map(r => `<div class="route-row"><div><span class="pill mono">${esc(r.alias)}</span></div><div>
      <div class="small muted">${esc(desc[r.alias] || '')}</div>
      <div class="row" data-style="margin-top:6px">${r.entries.length ? r.entries.map((e, i) => `<span class="tag">${i + 1}. ${esc(e.keyName || provName(e.provider))}${e.model ? ` · <span class="mono">${esc(e.model)}</span>` : ''}
          ${i ? `<button class="btn sm" data-act="routeUp" data-alias="${esc(r.alias)}" data-i="${i}" aria-label="Move up">↑</button>` : ''}<button class="btn sm" data-act="routeDel" data-alias="${esc(r.alias)}" data-i="${i}" aria-label="Remove">✕</button></span>`).join('')
          + ` <button class="btn sm" data-act="routeAuto" data-alias="${esc(r.alias)}">${r.alias === explicitAlias ? 'Disable route' : 'Back to automatic'}</button>` : `<span class="small muted">${r.alias === explicitAlias ? 'Off until configured' : 'Automatic'}</span>`}</div>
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
      </div>` : '<div class="small muted">Save a key first to pick providers here.</div>'}
      <div class="route-targets">${r.targets.length ? r.targets.slice(0, 8).map((t, i) => `<span class="tag">${i + 1}. ${esc(t.keyName)} · <span class="mono">${esc(t.model)}</span></span>`).join('') : '<span class="small muted">No matching keys yet.</span>'}</div>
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
  el.innerHTML = `<div class="row" data-style="margin-bottom:6px"><h2 class="grow" data-style="margin:0">Provider health</h2>
      ${any ? '<button class="btn sm" data-act="resReset">Reset all</button>' : ''}</div>
    <p class="small muted" data-style="margin:0 0 10px">When a provider fails 3 times in a row (server errors, timeouts, dropped connections), all its keys step back for 30 s, doubling up to 5 min while it keeps failing; then one request is let through to test it. When a provider says a model doesn't exist or your key can't use it, only that key and model step back, for 15 min. Keys that stepped back are still tried last if nothing else answers.</p>
    ${any ? '' : '<div class="small s-valid">Every provider is answering normally.</div>'}
    ${r.circuits.map(c => `<div class="row small res-row"><b>${esc(c.providerName)}</b>
      <span class="grow">${c.state === 'open' ? `<span class="s-rate_limited">paused</span>, ${esc(secs(c.secondsLeft))} left` : c.state === 'half' ? '<b>on trial</b>: the next request decides' : `${esc(c.recentFailures)} failure${c.recentFailures === 1 ? '' : 's'} in a row`}${c.opens > 1 ? ` <span class="muted">(paused ${esc(c.opens)} times)</span>` : ''}</span>
      <button class="btn sm" data-act="resResetCircuit" data-id="${esc(c.id)}">Reset</button></div>`).join('')}
    ${r.lockouts.map(l => `<div class="row small res-row"><b>${esc(l.keyName)}</b> <span class="mono">${esc(l.model)}</span>
      <span class="grow"><span class="s-invalid">model locked out</span>, ${esc(secs(l.secondsLeft))} left <span class="muted">(${esc(l.providerName)} said ${esc(l.status)})</span></span>
      <button class="btn sm" data-act="resResetLock" data-id="${esc(l.keyId)}" data-model="${esc(l.model)}">Reset</button></div>`).join('')}`;
}

// ---- Combos: named model lists sent as the "model", each with a routing strategy
let comboCache = { combos: [], strategies: {} };
async function loadCombos() {
  const r = await call('combos:get').catch(() => null); if (!r) return;
  comboCache = r;
  const el = $('#combosPanel'); if (!el || view !== 'universal') return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:6px"><h2 class="grow" data-style="margin:0" data-i18n="Combos">Combos</h2>
      <button class="btn sm primary" data-act="comboNew" data-i18n="New combo">New combo</button></div>
    <p class="small muted" data-style="margin:0 0 12px">${locale === 'es' ? 'Una combinación es una lista de claves y modelos que tú nombras. Envía el nombre como <span class="mono">model</span> (en <span class="mono">/v1</span> o <span class="mono">/anthropic</span>). La estrategia elige la primera opción; si falla, las demás se prueban en la misma solicitud.' : 'A combo is your own list of keys and models with a name. Send the name as the <span class="mono">model</span> (on <span class="mono">/v1</span> or <span class="mono">/anthropic</span>) and its strategy picks which one goes first; the others take over in the same request if it fails.'}</p>
    ${r.combos.length ? r.combos.map((c, ci) => `<div class="route-row combo-row"><div><span class="pill mono">${esc(c.name)}</span></div><div>
      <div class="row small"><b>${esc(tr(c.strategyLabel))}</b><span class="muted grow">${esc(tr(r.strategies[c.strategy]?.about || ''))}</span>
        <button class="btn sm" data-copy="${esc(c.name)}" data-i18n="Copy name">Copy name</button>
        <button class="btn sm" data-act="comboEdit" data-i="${ci}" data-i18n="Edit">Edit</button>
        <button class="btn sm danger" data-act="comboDelete" data-i="${ci}" data-i18n="Delete">Delete</button></div>
      <div class="route-targets">${c.targets.map((t, i) => `<span class="tag${t.missing || t.usable === false ? ' off' : ''}">${i + 1}. ${esc(t.keyName)}${t.shownModel || t.model ? ` · <span class="mono">${esc(t.model || t.shownModel)}</span>` : ''}${c.strategy === 'weighted' ? ` · ×${esc(t.weight)}` : ''}${c.strategy === 'context-fit' && t.contextTokens ? ` · ${fmtInt(t.contextTokens)} tokens` : ''}${t.missing ? ` (${tr('deleted')})` : t.usable === false ? ` (${tr('retired')})` : ''}</span>`).join('')}</div>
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
      <button type="button" class="btn sm" data-act="comboUp" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up" data-i18n-label="Move up">↑</button>
      <button type="button" class="btn sm" data-act="comboDown" data-i="${i}" ${i === d.targets.length - 1 ? 'disabled' : ''} aria-label="Move down" data-i18n-label="Move down">↓</button>
      <button type="button" class="btn sm danger" data-act="comboDel" data-i="${i}" aria-label="Remove" data-i18n-label="Remove">✕</button></div>`).join('')}</div>
    ${d.groups.length ? '<button type="button" class="btn sm" data-act="comboAddTarget" data-i18n="Add a key">Add a key</button>' : ''}
    <p class="small muted" data-i18n="The same key can appear more than once with different models. Keys that are cooling down or marked invalid are still tried, but last.">The same key can appear more than once with different models. Keys that are cooling down or marked invalid are still tried, but last.</p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button type="button" class="btn primary" data-act="comboSave" data-i18n="Save combo">Save combo</button></div>`;
  $('#cmbStrategy').addEventListener('change', () => { comboSync(); renderComboModal(); });
}

async function loadAudit() {
  const list = await call('audit:search', { ...auditFilter, limit: 300 });
  const el = $('#auditList'); if (!el || view !== 'audit') return;
  el.innerHTML = list.length ? `<div class="tablewrap"><table class="mini"><thead><tr><th data-i18n="When">When</th><th data-i18n="Event">Event</th><th data-i18n="Agent">Agent</th><th data-i18n="Provider · key">Provider · key</th><th data-i18n="Model">Model</th><th class="num" data-i18n="Tokens">Tokens</th><th class="num" data-i18n="Cost">Cost</th><th data-i18n="Status">Status</th></tr></thead><tbody>
    ${list.map(e => `<tr class="audit-row ${e.ok ? '' : 'err'}"><td class="small" data-style="white-space:nowrap">${esc(new Date(e.at).toLocaleString(locale))}</td>
      <td class="small">${esc(e.event)}${e.cached ? ' <span class="tag" data-i18n="cached">cached</span>' : ''}${e.estimated ? ' <span class="tag" data-i18n-title="Tokens estimated from text length" title="Tokens estimated from text length" data-i18n="est.">est.</span>' : ''}</td>
      <td class="small">${esc(e.agentLabel || e.agent || '')}</td><td class="small">${esc([e.provider, e.keyName || e.label].filter(Boolean).join(' · '))}</td>
      <td class="small mono">${esc(e.model || '')}</td><td class="num">${e.tokensIn != null ? `${fmtInt(e.tokensIn)} / ${fmtInt(e.tokensOut)}` : ''}</td>
      <td class="num">${e.event === 'request' ? (e.priced === false && e.ok && !e.cached ? '<span class="muted" data-i18n="unpriced">unpriced</span>' : money(e.cost)) : ''}</td>
      <td class="small">${e.ok ? '<span class="s-valid">ok</span>' : `<span class="s-invalid">${esc(e.reason || e.status || 'error')}</span>`}${e.status && e.event === 'request' && (e.ok || e.reason) ? ` <span class="muted">${esc(e.status)}</span>` : ''}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty" data-i18n="No matching entries yet.">No matching entries yet.</div>';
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
    answer.innerHTML = last
      ? `<p class="small"><span class="muted">${esc(tr('Last answered by'))}</span> <b>${esc(last.key)}</b>${last.provider && providerBit(last.key, provName(last.provider)) ? ` (${esc(provName(last.provider))})` : ''} <span class="muted">${esc(tr('at'))} ${time(last)}${last.type === 'failover_served' ? `, ${esc(tr('after a failover'))}` : ''}</span></p>`
      : `<p class="small muted">${esc(tr('No request has been answered yet in this log.'))}</p>`;
    document.querySelectorAll('.route-stop').forEach(x => x.classList.toggle('is-last', x.dataset.routeKey === last?.key));
  }
  const spend = $('#homeSpendBody');
  if (spend) {
    const t = usage.summary.total;
    const keys = Object.entries(usage.summary.byKey).map(([id, b]) => ({ name: usage.keyNames[id] || id, n: b.requests })).filter(k => k.n > 0).sort((a, b) => b.n - a.n);
    const top = keys.slice(0, 4);
    spend.innerHTML = `<p class="home-lead">${money(t.cost)} <span class="small muted">${esc(tr('Est. cost'))}</span></p>
      <p class="small muted">${fmtInt(t.requests)} ${esc(tr('Requests').toLowerCase())}, <span class="${t.errors ? 's-invalid' : ''}">${fmtInt(t.errors)} ${esc(tr('Failed').toLowerCase())}</span></p>
      ${top.length ? `<ul class="home-bars small" aria-label="${esc(tr('Requests by key'))}">${top.map(k => `<li><span class="home-bar-name">${esc(k.name)}</span><span class="home-bar" aria-hidden="true"><i data-style="width:${Math.max(2, Math.round(k.n / top[0].n * 100))}%"></i></span><span class="home-bar-n">${fmtInt(k.n)}</span></li>`).join('')}</ul>
      ${keys.length > top.length ? `<p class="small muted">+ ${keys.length - top.length} ${esc(tr('more'))}</p>` : ''}` : ''}`;
  }
  const fail = $('#homeFailovers');
  if (fail) {
    const tried = (e) => (e.attempts || []).map(a => `${esc(a.key)} (${esc(a.status ?? a.error)})`).join(', ');
    const rows = log.filter(e => e.type === 'failover_served' || e.type === 'circuit_open' || (e.type === 'all_failed' && !e.probe)).slice(0, 5);
    fail.innerHTML = rows.length ? `<ul class="home-events">${rows.map(e => `<li class="${e.type === 'all_failed' ? 'ev-bad' : 'ev-warn'}"><time class="small muted" datetime="${esc(e.at)}">${time(e)}</time><span>${
      e.type === 'failover_served' ? `<b>${esc(e.key)}</b> ${esc(tr('answered after'))} ${tried(e)}`
      : e.type === 'circuit_open' ? `<b>${esc(provName(e.provider))}</b> ${esc(tr('paused for'))} ${esc(secs(e.seconds))}`
      : `<b>${esc(tr('Every key failed'))}</b>: ${tried(e)}`}</span></li>`).join('')}</ul>`
      : `<p class="small muted">${esc(tr('No failovers in the recent log.'))}</p>`;
  }
}

async function loadLog() {
  const log = await call('gateway:log', 60);
  const el = $('#gwLog'); if (!el) return;
  el.innerHTML = log.length ? log.map(e => `<div><span class="muted">${esc(new Date(e.at).toLocaleTimeString())}</span> ${
    e.type === 'test_prompt' ? `<span class="s-valid">test prompt</span> by <b>${esc(e.key)}</b>`
    : e.type === 'test_prompt_failed' ? `<span class="s-invalid">test prompt failed</span>`
    : e.type === 'served' ? `<span class="s-valid">served</span> by <b>${esc(e.key)}</b>`
    : e.type === 'failover_served' ? `<span class="s-rate_limited">failover</span> → <b>${esc(e.key)}</b> after ${e.attempts.map(a => `${esc(a.key)} (${esc(a.status ?? a.error)})`).join(', ')}`
    : e.type === 'all_failed' && e.probe ? `<span class="muted">not served</span> (not a model request, no alert): ${(e.attempts || []).map(a => `${esc(a.key)} (${esc(a.status ?? a.error)})`).join(', ')}`
    : ['guardrail', 'infinitykeys_guardrail'].includes(e.type) ? `<span class="${e.type === 'infinitykeys_guardrail' ? 's-invalid' : 'muted'}">guardrails: ${e.type === 'infinitykeys_guardrail' ? 'blocked' : esc(e.action)}</span> · ${Number(e.secrets) || 0} secrets, ${Number(e.pii) || 0} personal info, ${Number(e.injection) || 0} prompt injection`
    : e.type === 'circuit_open' ? `<span class="s-rate_limited">provider paused</span> <b>${esc(provName(e.provider))}</b> for ${esc(secs(e.seconds))} after repeated failures`
    : e.type === 'model_locked' ? `<span class="s-invalid">model locked out</span> <b>${esc(e.key)}</b> · <span class="mono">${esc(e.model)}</span> for ${esc(e.minutes)} min (the provider refused the model)`
    : e.type === 'all_failed' ? `<span class="s-invalid">all keys failed</span>: ${(e.attempts || []).map(a => `${esc(a.key)} (${esc(a.status ?? a.error)})`).join(', ')}`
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
  const r = agentSetupCache;
  const a = r?.agents.find(x => x.id === clientId);
  if (!a) return;
  if (['opencode', 'hermes'].includes(clientId) && agentTestResult?.reply !== undefined) {
    const prepared = await call('agents:prepare', { client: clientId, keyId: agentTestKey, model: agentTestModel });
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
    <section class="panel" data-style="margin-top:16px"><h2>Z.ai MCP tools</h2><p class="small muted">Make Z.ai Web Search, Web Reader, and Vision tools available through the local InfinityKeys MCP server. Uses a selected Z.ai key already stored in this profile.</p>
      <label for="zaiMcpKeyId">Z.ai key</label><div class="row"><select id="zaiMcpKeyId" ${zaiKeys.length ? '' : 'disabled'}><option value="">${zaiKeys.length > 1 ? 'Choose a Z.ai key' : 'No Z.ai key selected'}</option>${zaiKeys.map(k => `<option value="${esc(k.id)}"${k.id === zaiKeyId ? ' selected' : ''}>${esc(k.name)} · ${esc(k.masked || '')}</option>`).join('')}</select>${!zaiKeys.length ? '<button class="btn sm" data-goto="providers">Add Z.ai key</button>' : ''}</div>
      <p class="small muted">Requires access to Z.ai’s MCP services. Restart your MCP client after selecting a key. Vision analyzes files the connected agent asks it to inspect.</p></section>
    <p class="small muted">Other clients: Ollama, Obsidian, Grok, Grok Bot, OpenWhispr and OpenMouseBot have no InfinityKeys-specific snippet above. If yours accepts custom stdio MCP servers, use Connect another MCP client for the mcpServers JSON (Obsidian: through an MCP client plugin; bots that run through Hermes, including Grok Bot profiles: use the Hermes snippet). Apps without MCP client support (Ollama, Grok chat, OpenWhispr) reach InfinityKeys through the gateway instead — see Connect an agent above. Grok chat's Connectors page and Grok Bot's Add a custom connector ask for a public HTTPS MCP URL, and Grok Bot's Command option runs on its own cloud computer, not this Mac: the InfinityKeys MCP server runs locally over stdio and serves nothing on the network, so there is no address or command to paste there. The supported Grok connection is Grok Build on this computer.</p>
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
  ? `Where your ${prov.name} runs. Blank uses ${prov.baseUrlHint || prov.openaiBaseUrl}, the address on this computer.`
  : prov?.id === 'runpod' ? tr('Account key (starts with rpa_): leave this blank. Key for a model on a pod: enter the pod\'s address.')
  : prov?.accountBaseUrl ? 'Filled in from your account ID. The universal-key fallback chain sends this key\'s requests here.'
  : prov?.baseUrlRequired ? `Needed to use this key in the universal-key fallback chain: ${prov.baseUrlHint}, with your own account ID in place of <ACCOUNT_ID>.`
  : 'Optional. With it the key can be health-checked and used in the universal-key fallback chain.';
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
function keyModal({ key = null, provider = '' } = {}) {
  const optOf = (p) => `<option value="${esc(p.id)}" ${p.id === (key?.provider || provider) ? 'selected' : ''}>${esc(p.name)}</option>`;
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
    ${prov?.signupUrl && !key ? `<p class="small muted">Need a key? <a href="#" data-open="${esc(prov.signupUrl)}">Get one from ${esc(prov.name)} ↗</a></p>` : ''}
    <label for="fSecret">${esc(tr('API key'))}${key ? esc(tr(' (leave blank to keep current)')) : ''}</label>
    <input type="password" id="fSecret" autocomplete="off" spellcheck="false" ${key ? '' : 'required'} placeholder="Paste the key; formatting is fixed and provider detected automatically" data-i18n-placeholder="Paste the key; formatting is fixed and provider detected automatically">
    ${key ? `<div class="row" data-style="margin-top:6px"><button type="button" class="btn sm" id="fLoadSecret" data-i18n="Show current key to fix a typo">Show current key to fix a typo</button></div>` : ''}
    <div id="fFix" class="small"></div>
    <label for="fProvider" data-i18n="Provider">Provider</label><div class="provider-pick-wrap"><select id="fProvider">${opts}</select>${providerSearchPicker('fProvider')}</div>
    <div class="small muted" data-style="margin-top:4px">Not listed? Pick <b>Custom API key</b> under API providers.</div>
    <div id="fAcctWrap" ${prov?.accountBaseUrl ? '' : 'hidden'}>
      <label for="fAcct" data-i18n="Account ID">Account ID</label><input type="text" id="fAcct" autocomplete="off" spellcheck="false" value="${esc(accountOf(prov, key?.baseUrl))}" placeholder="32 letters and digits" data-i18n-placeholder="32 letters and digits">
      <div class="small muted" id="fAcctHint" data-style="margin-top:4px">${esc(prov?.accountIdHint || '')}</div>
    </div>
    <div id="fBaseWrap" ${needsBase(prov, key) ? '' : 'hidden'}>
      <label for="fBase" data-i18n="Base URL (the provider's OpenAI-compatible /v1 address)">Base URL (the provider's OpenAI-compatible /v1 address)</label><input type="url" id="fBase" value="${esc(key?.baseUrl || '')}" placeholder="${esc(prov?.baseUrlHint || 'https://api.example.com/v1')}">
      <div class="small muted" id="fBaseHint" data-style="margin-top:4px">${esc(baseHint(prov))}</div>
    </div>
    <label for="fName" data-i18n="Name">Name</label><input type="text" id="fName" value="${esc(key?.name || '')}" placeholder="e.g. Groq personal">
    <label for="fTags" data-i18n="Tags (comma separated)">Tags (comma separated)</label><input type="text" id="fTags" value="${esc((key?.tags || []).join(', '))}">
    <div class="small muted" data-style="margin-top:4px" data-i18n="Tags scraper, ssh, secret or token file this key under that tab in the vault.">Tags scraper, ssh, secret or token file this key under that tab in the vault.</div>
    <div id="fCatWrap" ${key?.token ? 'hidden' : ''}>
      <label for="fCategory" data-i18n="Category">Category</label>
      <select id="fCategory" aria-label="${esc(tr('Which tab this key is filed under'))}">
        <option value="" ${!key?.category ? 'selected' : ''} data-i18n="Automatic">Automatic</option>
        ${FILEABLE_CATEGORIES.map(c => `<option value="${c.id}" ${key?.category === c.id ? 'selected' : ''}>${esc(tr(c.label))}</option>`).join('')}
      </select>
      <div class="small muted" data-style="margin-top:4px" data-i18n="Automatic files the key by its name, provider and tags; a choice here always wins.">Automatic files the key by its name, provider and tags; a choice here always wins.</div>
    </div>
    <label class="check" data-style="margin-top:10px"><input type="checkbox" id="fUncensored" ${isUncensored(key) ? 'checked' : ''} ${namedUncensored(key?.name) ? 'disabled' : ''}> <span data-i18n="Uncensored model (shows in the Uncensored section)">Uncensored model (shows in the Uncensored section)</span></label>
    ${key ? '' : `<label class="check" data-style="margin-top:14px"><input type="checkbox" id="fChain" ${prov?.openaiBaseUrl ? 'checked' : ''}> <span data-i18n="Add to universal-key fallback chain">Add to universal-key fallback chain</span></label>
      <input type="text" id="fModel" placeholder="Model for the chain (blank = ${esc(prov?.defaultModel || 'provider default')})" data-style="margin-top:6px">`}
    <details ${key?.expiresAt || key?.rotateEveryDays ? 'open' : ''}><summary data-i18n="Rotation">Rotation</summary>
      <div class="formgrid">
        <div><label for="fExpires" data-i18n="Expires on">Expires on</label><input type="date" id="fExpires" value="${esc(key?.expiresAt ? key.expiresAt.slice(0, 10) : '')}"></div>
        <div><label for="fRotate" data-i18n="Rotate every (days, 0 = never)">Rotate every (days, 0 = never)</label><input type="number" id="fRotate" min="0" max="3650" value="${esc(key?.rotateEveryDays || 0)}"></div>
      </div>
      ${key?.rotatedAt ? `<div class="small muted" data-style="margin-top:6px"><span data-i18n="Last rotated">Last rotated</span> ${esc(dateOnly(key.rotatedAt))}</div>` : ''}
    </details>
    <details ${key?.purpose || key?.environment || key?.issuedAt || isRetired(key) ? 'open' : ''}><summary><span data-i18n="Register">Register</span>${key?.regNo ? ` · ${esc(regLabel(key.regNo))}` : ''}</summary>
      <p class="small muted" data-style="margin:6px 0 0" data-i18n="For the key register (Settings → Export → Key register). Superseded and revoked keys leave the fallback chain and are never used or checked.">For the key register (Settings → Export → Key register). Superseded and revoked keys leave the fallback chain and are never used or checked.</p>
      <label for="fPurpose" data-i18n="Purpose (which app or agent uses it)">Purpose (which app or agent uses it)</label><input type="text" id="fPurpose" maxlength="200" value="${esc(key?.purpose || '')}" placeholder="e.g. Hermes research crew">
      <div class="formgrid">
        <div><label for="fEnv" data-i18n="Environment">Environment</label><input type="text" id="fEnv" list="envList" maxlength="40" value="${esc(key?.environment || '')}" placeholder="personal / school / work / prod / test">
          <datalist id="envList">${['personal', 'school', 'work', 'prod', 'test'].map(e => `<option value="${e}">`).join('')}</datalist></div>
        <div><label for="fIssued" data-i18n="Issued by the provider on">Issued by the provider on</label><input type="date" id="fIssued" value="${esc(key?.issuedAt || '')}"></div>
      </div>
      ${key ? `<div class="formgrid">
        <div><label for="fLife">Status</label><select id="fLife">${['active', 'superseded', 'revoked'].map(l => `<option value="${l}" ${(key.lifecycle || 'active') === l ? 'selected' : ''}>${LIFE_LABEL[l]}</option>`).join('')}</select></div>
        <div><label for="fReplaced" data-i18n="Replaced by">Replaced by</label><select id="fReplaced"><option value="">—</option>${state.keys.filter(x => x.id !== key.id).map(x => `<option value="${esc(x.id)}" ${key.replacedBy === x.id ? 'selected' : ''}>${esc(regLabel(x.regNo) ? `${regLabel(x.regNo)} · ` : '')}${esc(x.name)}</option>`).join('')}</select></div>
      </div>` : ''}
    </details>
    <details><summary data-i18n="Advanced">Advanced</summary>
      <label for="fKeyPage" data-i18n="API key page URL (used by Swap)">API key page URL (used by Swap)</label><input type="url" id="fKeyPage" value="${esc(key?.keyPageUrl || '')}" placeholder="${esc(prov?.signupUrl || 'https://provider.example/api-keys')}">
      <label for="fCheck" data-i18n="Custom health-check URL">Custom health-check URL</label><input type="url" id="fCheck" value="${esc(key?.check?.url || '')}" placeholder="GET request; key sent as Bearer token" data-i18n-placeholder="GET request; key sent as Bearer token">
      <label for="fNotes" data-i18n="Notes">Notes</label><textarea id="fNotes" rows="2">${esc(key?.notes || '')}</textarea>
    </details>
    ${key?.history?.length ? `<details><summary><span data-i18n="History">History</span> (${key.history.length})</summary>
      <p class="small muted" data-style="margin:6px 0 6px" data-i18n="Earlier secrets of this key, newest first (up to 20 are kept). Restoring archives the current secret, so a restore can be undone the same way. A replaced secret may still work at the provider: revoke it there, and delete old versions you no longer need.">Earlier secrets of this key, newest first (up to 20 are kept). Restoring archives the current secret, so a restore can be undone the same way. A replaced secret may still work at the provider: revoke it there, and delete old versions you no longer need.</p>
      ${[...key.history].reverse().map(h => `<div class="ver-row"><span class="small muted">${esc(dateOnly(h.at))} ${esc(new Date(h.at).toLocaleTimeString())}</span><span class="mono small">${esc(h.masked)}</span><button type="button" class="btn sm" data-act="verRestore" data-id="${esc(key.id)}" data-at="${esc(h.at)}" data-i18n="Restore">Restore</button></div>`).join('')}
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
  $('#fLoadSecret')?.addEventListener('click', async () => {
    const secret = await safely(() => call('keys:reveal', key.id));
    if (typeof secret !== 'string') return;
    secretEl.value = secret; secretEl.type = 'text'; secretEl.focus();
    secretEl.dispatchEvent(new Event('input'));
    $('#fLoadSecret').remove();
  });
  const syncBase = () => {
    const p = providers.providers.find(x => x.id === $('#fProvider').value);
    $('#fAcctWrap').hidden = !p?.accountBaseUrl;
    $('#fAcctHint').textContent = p?.accountIdHint || '';
    $('#fBaseWrap').hidden = !needsBase(p, key) && !$('#fBase').value;
    $('#fBase').placeholder = p?.baseUrlHint || 'https://api.example.com/v1';
    $('#fBaseHint').textContent = baseHint(p);
    $('#fCheck').disabled = vaultOnlyProvider(p?.id);
    if ($('#fChain') && vaultOnlyProvider(p?.id)) $('#fModel').disabled = true;
    if (!key) $('#fSave').textContent = tr(vaultOnlyProvider(p?.id) ? 'Add to vault' : 'Add & check');
    if (p?.id === 'typesafe' || vaultOnlyProvider(p?.id)) {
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
      $('#fBase').value = accountUrl(p, id);
      hint.textContent = p.accountIdHint || ''; hint.className = 'small muted';
      const chain = $('#fChain');
      if (chain && !chainTouched && !chain.disabled) chain.checked = true;
    } else {
      if (accountOf(p, $('#fBase').value)) $('#fBase').value = '';   // only clear an address this field filled in
      hint.textContent = raw ? 'That isn\'t an account ID: it is 32 letters (a to f) and digits.' : (p.accountIdHint || '');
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
    if (chainEl && (providerId === 'typesafe' || vaultOnlyProvider(providerId))) {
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
  // fromPaste: the key itself changed, so a recognised shape may pick the provider. A provider you choose yourself is kept.
  const recheck = async ({ fillName = false, fromPaste = false } = {}) => {
    const mine = ++seq;
    const n = await call('keys:normalize', { secret: secretEl.value, name: $('#fName').value, provider: $('#fProvider').value });
    if (mine !== seq) return;   // a newer keystroke already answered
    corrected = n.value;
    if (fromPaste && n.provider && n.provider !== $('#fProvider').value) { $('#fProvider').value = n.provider; syncBase(); }
    if (fillName && !$('#fName').value && (n.varName || n.provider)) $('#fName').value = n.varName || provShort(n.provider);
    token = key ? null : n.token;
    $('#fFix').innerHTML = !secretEl.value ? ''
      : `${n.fixes.length ? `<div class="fixline">✦ Will fix: ${n.fixes.map(esc).join(' · ')} → <span class="mono">${esc(n.value.slice(0, 6))}…${esc(n.value.slice(-4))}</span></div>` : ''}${
        n.warnings.map(w => `<div class="warnline">⚠ ${esc(w)}</div>`).join('')}${
        token ? `<div class="fixline">✦ This ${token.provider === 'custom' ? 'looks like a token' : `is ${/^[AEIOU]/i.test(token.providerName) ? 'an' : 'a'} <b>${esc(token.providerName)}</b> token`}, not an API key. It will be saved under Tokens, where it is never health-checked or added to the fallback chain.</div>
          <label class="check"><input type="checkbox" id="fAsKey" ${asKey ? 'checked' : ''}> It is an API key: save it as a key</label>` : ''}`;
    showKind();
  };
  secretEl.addEventListener('input', () => recheck({ fillName: true, fromPaste: true }));
  if (!key) {
    $('#fName').addEventListener('input', () => { if (secretEl.value) recheck(); });
    $('#fProvider').addEventListener('change', () => { if (secretEl.value) recheck(); });
    $('#fFix').addEventListener('change', e => { if (e.target.id === 'fAsKey') { asKey = e.target.checked; showKind(); } });
  }
  modal.classList.remove('wide');
  modal.showModal();
  modal.onclose = async () => {
    if (modal.returnValue !== 'save') return;
    const secret = corrected || secretEl.value.trim();
    const payload = {
      provider: $('#fProvider').value, name: $('#fName').value.trim(),
      category: $('#fCategory')?.value || '',   // '' = Automatic: the heuristics file the key
      tags: $('#fTags').value.split(',').map(s => s.trim()).filter(Boolean),
      baseUrl: $('#fBase').value.trim(), notes: $('#fNotes').value, keyPageUrl: $('#fKeyPage').value.trim(),
      check: $('#fCheck').value.trim() ? (key?.check?.url === $('#fCheck').value.trim() ? key.check : { url: $('#fCheck').value.trim(), auth: 'bearer', method: 'GET' }) : null,
      expiresAt: $('#fExpires').value ? new Date($('#fExpires').value + 'T12:00:00').toISOString() : null,
      rotateEveryDays: Math.max(0, Number($('#fRotate').value) || 0),
      purpose: $('#fPurpose').value.trim(), environment: $('#fEnv').value.trim(), issuedAt: $('#fIssued').value || null
    };
    if (key) {
      if (secret) payload.secret = secret;
      let life = $('#fLife').value;
      if (life !== (key.lifecycle || 'active') && life !== 'active' && key.inChain
        && !confirm(`Mark "${key.name}" as ${life}? It will be removed from the fallback chain and the gateway will stop using it.`)) life = key.lifecycle || 'active';
      payload.lifecycle = life;
      payload.replacedBy = life === 'active' ? null : ($('#fReplaced').value || null);
      await safely(() => call('keys:update', key.id, payload), 'Key updated');
      const recheck = (payload.secret !== undefined && payload.secret !== '') || payload.provider !== key.provider
        || (payload.baseUrl ?? '') !== (key.baseUrl ?? '') || (key.provider !== 'typesafe' && payload.provider === 'typesafe');
      if (recheck) await safely(() => call('keys:check', key.id));
    } else {
      const r = await safely(() => call('keys:add', { ...payload, secret, asKey, addToChain: $('#fChain').checked, model: $('#fModel').value.trim() }));
      if (r && !r.savedAsToken) { agentTestKey = r.id; agentTestModel = $('#fModel').value.trim(); agentTestResult = null; }
      toast(r?.savedAsToken ? `Saved under Tokens: ${r.name}` : r?.provider === 'nous' ? tr('Nous Portal key added (it spends Nous credits when used)') : r?.provider === 'openwhispr' ? tr('OpenWhispr key saved to vault') : 'Key added — checking…');
    }
    refresh();
  };
}

// ---------------------------------------------------------------- remove all data (Settings → Danger zone)
async function removeAllModal() {
  const p = await safely(() => call('data:removePreview')).catch(() => null); if (!p) return;
  const nothing = !p.keys && !p.credentials && !p.oauthTokens && !p.chain;
  const s = (n, one, many) => `<b>${n}</b> ${n === 1 ? one : many}`;
  if (modal.open) modal.close('cancel');
  modal.classList.remove('wide');
  modalForm.innerHTML = `
    <h2 class="danger-h">Remove all data</h2>
    ${nothing ? `<p class="muted">There are no keys or credentials in <b>${esc(p.profile)}</b> to remove.</p>` : `
    <p>This permanently removes from <b>${esc(p.profile)}</b>:</p>
    <ul class="rm-list"><li>${s(p.keys, 'API key', 'API keys')}</li><li>${s(p.credentials, 'cloud credential', 'cloud credentials')}</li><li>${s(p.oauthTokens || 0, 'OAuth token', 'OAuth tokens')}</li><li>the fallback chain (${s(p.chain, 'entry', 'entries')})</li></ul>
    <p class="small muted">Settings, passcodes and the universal key stay as they are.</p>
    <label class="check"><input type="checkbox" id="rmScoped"> Also remove the ${s(p.scopedKeys, 'unique key', 'unique keys')} (agents using them stop working)</label>
    <label class="check"><input type="checkbox" id="rmHistory"> Also clear history: usage metering, audit trail, gateway log, monitor reports and the response cache</label>
    <label class="check"><input type="checkbox" id="rmCopy" checked> Keep an encrypted safety copy so I can undo this</label>
    <p class="small muted">The copy is saved in the data folder as <span class="mono">vault.enc.bak-pre-removeall-…</span>. To undo, quit InfinityKeys and copy it back over <span class="mono">vault.enc</span>. It still holds your keys (encrypted), so delete it yourself once you're sure.</p>
    <label for="rmPhrase">Type <b>${esc(p.phrase)}</b> to confirm</label>
    <input type="text" id="rmPhrase" autocomplete="off" spellcheck="false" placeholder="${esc(p.phrase)}">`}
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${nothing ? 'Close' : 'Cancel'}</button>
      ${nothing ? '' : '<button class="btn danger" value="remove" id="rmGo" disabled>Remove everything</button>'}</div>`;
  const go = $('#rmGo'); const ph = $('#rmPhrase');
  if (ph) ph.addEventListener('input', () => { go.disabled = ph.value !== p.phrase; });
  modal.showModal(); ph?.focus();
  modal.onclose = async () => {
    if (modal.returnValue !== 'remove' || !ph) return;
    const r = await safely(() => call('data:removeAll', { confirm: ph.value, scopedKeys: $('#rmScoped').checked, history: $('#rmHistory').checked, keepSafetyCopy: $('#rmCopy').checked })).catch(() => null);
    if (!r) return refresh();
    toast(`Removed ${r.removed.keys} key(s) and ${r.removed.credentials} credential(s)${r.removed.oauthTokens ? ` and ${r.removed.oauthTokens} OAuth token(s)` : ''}.${r.safetyCopy ? ` Safety copy: ${r.safetyCopy}` : ''}`);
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
    <div class="small muted" data-style="margin-bottom:6px">${badge(k.status?.state, k.id)} ${checking.has(k.id) ? '' : esc(statusLine(k.status?.message))}</div>
    <ol class="steps">
      <li>${k.keyPage ? `${esc(provName(k.provider))}'s API-key page is open in your browser. <a href="#" data-open="${esc(k.keyPage)}" data-i18n="Open it again ↗">Open it again ↗</a>`
        : `No key page is known for this provider. Set one under Edit → Advanced.`}</li>
      <li>Create a new key there and <b>copy it</b>. InfinityKeys picks it up from your clipboard automatically, or paste it below.</li>
      <li data-i18n="Save. The new key is fixed up, stored and health-checked right away.">Save. The new key is fixed up, stored and health-checked right away.</li>
    </ol>
    <label for="sSecret" data-i18n="New key">New key</label>
    <input type="password" id="sSecret" autocomplete="off" spellcheck="false" required placeholder="Paste the new ${esc(provShort(k.provider))} key">
    <div id="sFix" class="small"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate data-i18n="Cancel">Cancel</button><button class="btn primary" value="save" id="sSave" data-i18n="Save &amp; check">Save &amp; check</button></div>`;
  const input = $('#sSecret');
  const showFix = async (from) => {
    if (!input.value) { $('#sFix').innerHTML = ''; return; }
    const n = await call('keys:normalize', input.value);
    $('#sFix').innerHTML = `${from ? `<div class="fixline">✦ Picked up from your clipboard</div>` : ''}${
      n.fixes.length ? `<div class="fixline">✦ Will fix: ${n.fixes.map(esc).join(' · ')}</div>` : ''}${
      n.provider && n.provider !== k.provider ? `<div class="warnline">⚠ This looks like a ${esc(provShort(n.provider))} key, not ${esc(provShort(k.provider))}</div>` : ''}${
      n.warnings.map(w => `<div class="warnline">⚠ ${esc(w)}</div>`).join('')}`;
  };
  input.addEventListener('input', () => showFix(false));
  const peek = async () => {
    if (!modal.open || input.value) return;
    const hit = await call('clipboard:peekKey', id).catch(() => null);
    if (hit && !input.value) { input.value = hit.value; showFix(true); $('#sSave').focus(); }
  };
  clearInterval(swapPoll);
  swapPoll = setInterval(peek, 1500);
  window.addEventListener('focus', peek);
  modal.showModal();
  input.focus();
  modal.onclose = async () => {
    clearInterval(swapPoll); window.removeEventListener('focus', peek);
    if (modal.returnValue !== 'save') return;
    const r = await safely(() => call('keys:replace', id, input.value));
    toast(r.status.state === 'valid' ? `✓ ${k.name} swapped. New key works.` : `New key saved but it is ${STATE_LABEL[r.status.state] || r.status.state}: ${r.status.message}`);
    refresh();
  };
}

// ---------------------------------------------------------------- import
let imp = null;

function importModal() {
  imp = null;
  modal.classList.add('wide');
  modalForm.innerHTML = `
    <h2>Import keys from files</h2>
    <p class="small muted">Drop any file that has keys in it: <b>PDF</b>, <b>Word</b>, <b>Excel</b>, <b>PowerPoint</b>, OpenDocument, RTF, <b>screenshots and photos</b> (read on-device with Apple's text recognition), zip archives, <span class="mono">.env</span>, JSON, YAML, CSV, shell scripts or plain notes. InfinityKeys finds the API keys, identifies each provider and fixes broken formatting. Spreadsheet password columns are never imported. Nothing is saved until you click Import.</p>
    <div id="drop" class="drop" tabindex="0">${ikMark('ik-mark ik-mark-sm')}<b>Drop files here</b><span class="small muted">or click to choose · up to 25 MB each</span>
      <input type="file" id="fileInput" multiple hidden></div>
    <div id="impResult"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Close</button></div>`;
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
  out.innerHTML = `<div class="muted small" data-style="margin-top:12px">Scanning ${files.length} file(s)…${ocrLikely ? ' Reading images and scans can take a few seconds.' : ''}</div>`;
  const payload = []; const tooBig = [];
  for (const f of files) {
    if (f.size > 25 * 1024 * 1024) { tooBig.push({ skipped: true, file: f.name, reason: 'File is larger than 25 MB' }); continue; }
    payload.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  imp = payload.length ? await safely(() => call('import:scan', payload)) : { scanId: null, candidates: [] };
  imp.candidates.push(...tooBig);
  renderImport();
}

function renderImport() {
  const out = $('#impResult'); if (!out || !imp) return;
  const rows = imp.candidates.filter(c => !c.skipped);
  const skipped = imp.candidates.filter(c => c.skipped);
  if (!rows.length) { out.innerHTML = `<div class="empty">No API keys found in those files.${skipped.map(s => `<div class="small">${esc(s.file)}: ${esc(s.reason)}</div>`).join('')}</div>`; return; }
  const opts = (sel) => providersAZ().map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const nSel = rows.filter(r => r.selected).length;
  const clouds = rows.filter(r => r.kind === 'cloud');
  const oauths = rows.filter(r => r.kind === 'oauth');
  out.innerHTML = `
    <div class="imp-summary"><b>${rows.length - clouds.length - oauths.length}</b> key(s)${clouds.length ? `, <b>${clouds.length}</b> cloud credential(s)` : ''}${oauths.length ? `, <b>${oauths.length}</b> token(s) (kept in the Tokens tab, never in the chain)` : ''} found · <b>${rows.filter(r => r.fixes.length).length}</b> repaired · <b>${rows.filter(r => r.duplicateOf).length}</b> already stored · <b>${rows.filter(r => r.placeholder).length}</b> placeholder(s)</div>
    ${skipped.map(s => `<div class="warnline small">⚠ Skipped ${esc(s.file)}: ${esc(s.reason)}</div>`).join('')}
    <div class="imp-list">${rows.map(c => c.kind === 'oauth' ? `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="Import ${esc(c.name)}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" class="imp-name"><span class="tag">Token · ${esc(c.providerName)}</span></div>
          <div class="row small"><span class="mono">${esc(c.masked)}</span><span class="tag">${esc(c.oauthField === 'refreshToken' ? 'refresh token' : 'access token')}</span>
            <span class="tag">${esc(c.source.file)}:${esc(c.source.line)}</span>
            ${c.duplicateOf ? `<span class="badge s-unchecked">already stored as ${esc(c.duplicateOf)}</span>` : ''}</div>
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" placeholder="Notes (optional)" class="imp-notes">
        </div>
      </div>` : c.kind === 'cloud' ? `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="Import ${esc(c.name)}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" class="imp-name"><span class="tag">cloud credential · ${esc(c.providerName)}</span></div>
          <div class="small">${Object.entries(c.fields || {}).map(([, f]) => `<div><span class="muted">${esc(f.label)}:</span> <span class="mono">${esc(f.value)}</span> <span class="muted">(${esc(f.from || 'derived')})</span></div>`).join('')}</div>
          ${c.duplicateOf ? `<span class="badge s-unchecked">already stored as ${esc(c.duplicateOf)}</span>` : ''}
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" placeholder="Notes (optional)" class="imp-notes">
        </div>
      </div>` : `
      <div class="imp-row ${c.selected ? '' : 'off'}">
        <input type="checkbox" data-imp-sel="${c.id}" ${c.selected ? 'checked' : ''} aria-label="Import ${esc(c.name)}">
        <div class="imp-main">
          <div class="row"><input type="text" value="${esc(c.name)}" data-imp-name="${c.id}" class="imp-name">
            <select data-imp-prov="${c.id}">${opts(c.provider)}</select></div>
          <input type="text" value="${esc(c.notes || '')}" data-imp-notes="${c.id}" placeholder="Notes — e.g. used for n8n" class="imp-notes">
          <div class="row small"><span class="mono">${esc(c.masked)}</span>
            <span class="tag">${c.source.kind && c.source.kind !== 'text' ? `${esc(c.source.kind)} · ` : ''}${esc(c.source.file)}:${esc(c.source.line)}</span>
            ${c.confidence === 'high' ? '<span class="tag">matched key format</span>' : '<span class="tag">identified from its label</span>'}
            ${c.duplicateOf ? `<span class="badge s-unchecked">already stored as ${esc(c.duplicateOf)}</span>` : ''}</div>
          ${c.fixes.length ? `<div class="fixline small">✦ Fixed: ${c.fixes.map(esc).join(' · ')}</div>` : ''}
          ${c.warnings.map(w => `<div class="warnline small">⚠ ${esc(w)}</div>`).join('')}
        </div>
      </div>`).join('')}</div>
    <div class="row" data-style="margin-top:14px"><label class="check grow" data-style="margin:0"><input type="checkbox" id="impChain" checked> Add chain-ready keys to the universal-key fallback chain</label>
      <button type="button" class="btn primary" data-act="impCommit" ${nSel ? '' : 'disabled'}>Import ${nSel} ${rows.some(r => r.kind === 'cloud' || r.kind === 'oauth') ? 'item(s)' : 'key(s)'}</button></div>`;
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
  const go = e.target.closest('[data-goto]'); if (go) { view = go.dataset.goto; if (ACTIVITY_VIEWS.includes(view)) lastActivity = view; render(); return; }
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
    case 'add': return keyModal();
    case 'import': return importModal();
    case 'paste': return pasteModal();
    case 'pasteScan': return scanPasted();
    case 'pasteClip': {   // the main process reads the clipboard and returns a masked scan; the page never sees the raw text
      const out = $('#impResult'); if (out) out.innerHTML = `<div class="muted small" data-style="margin-top:12px">Scanning the clipboard…</div>`;
      const r = await safely(() => call('clipboard:scanPaste')).catch(() => null);
      if (r) { imp = r; renderImport(); }
      return;
    }
    case 'cloudAdd': return cloudModal();
    case 'cloudAddFor': return cloudModal(null, b.dataset.cloud);
    case 'cloudEdit': return cloudModal(id);
    case 'cloudDelete': if (!confirm('Delete this cloud credential from the vault? It cannot be undone.')) return; await safely(() => call('cloud:remove', id), 'Credential deleted'); return loadCloud();
    case 'moveTokens': {
      e.preventDefault?.();
      const ids = String(b.dataset.ids || '').split(',').filter(Boolean);
      const r = await safely(() => call('keys:moveToTokens', ids)).catch(() => null);
      if (!r) return refresh();
      toast(r.moved.length ? `Moved ${r.moved.length} to Tokens${r.skipped.length ? `; ${r.skipped.length} left as they were (${r.skipped[0].why})` : ''}` : `Nothing moved: ${r.skipped[0]?.why || 'not found'}`);
      return refresh();
    }
    case 'oauthAdd': return oauthModal();
    case 'oauthFromKey': e.preventDefault?.(); return oauthModal(null, { provider: b.dataset.provider, name: b.dataset.name });
    case 'oauthEdit': return oauthModal(id);
    case 'oauthDelete': if (!confirm('Delete this OAuth token from the vault? It cannot be undone.')) return; await safely(() => call('oauth:remove', id), 'Token deleted'); return refresh();
    case 'oauthCopyField': return safely(() => call('oauth:copyField', id, b.dataset.field), 'Copied');
    case 'cloudCopyField': return safely(() => call('cloud:copyField', id, b.dataset.field), 'Copied');
    case 'cloudCopySnippet': return safely(() => call('cloud:copySnippet', id, b.dataset.snippet), copiedText('Copied with real values'));
    case 'agentCopy': return safely(() => call('agents:copy', { id: b.dataset.agent, baseUrl: b.dataset.baseUrl }), 'Setup copied with the key filled in');
    case 'agentPick': return agentModal(b.dataset.client);
    case 'agentDisconnect': await call('agents:disconnect', b.dataset.session); if (modal.open) modal.close(); return loadAgents();
    case 'agentCopyPrepared': return safely(() => call('agents:copyPrepared', b.dataset.session), tr('Setup copied'));
    case 'agentTestModels': {
      const models = await call('models:list', agentTestKey, true);
      modalForm.innerHTML = `<h2>${esc(tr('Choose model'))}</h2><select id="agentTestModelPick">${groupModels(models).map(g => `<optgroup label="${esc(tr(g.label))}">${g.models.map(m => `<option value="${esc(m.id)}">${esc(m.id)}</option>`).join('')}</optgroup>`).join('')}</select><div class="foot"><button class="btn" value="cancel">${esc(tr('Cancel'))}</button><button class="btn primary" value="save">${esc(tr('Save'))}</button></div>`;
      modal.showModal(); modal.onclose = () => { if (modal.returnValue === 'save') { agentTestModel = $('#agentTestModelPick').value; agentTestResult = null; loadAgents(); } };
      return;
    }
    case 'agentTestPrompt': {
      if (agentTestBusy) return;
      const keyId = agentTestKey, model = agentTestModel, profile = state?.profile?.id;
      agentTestBusy = true; agentTestResult = null; await loadAgents();
      let result;
      try { result = await call('agents:testPrompt', { keyId, model }); }
      catch (error) { result = { message: state?.locked || state?.sealed || /locked|sealed|passphrase/i.test(error.message || '') ? 'Unlock the vault and try again.' : 'The test could not run. Check the gateway and try again.' }; }
      finally {
        if (agentTestKey === keyId && agentTestModel === model && state?.profile?.id === profile && !state?.locked && !state?.sealed) agentTestResult = result;
        agentTestBusy = false; await loadAgents();
      }
      return;
    }
    case 'mcpPick': return mcpModal(b.dataset.client);
    case 'localModelsRefresh': return loadLocalModels();
    case 'localCaption': return captionLocalModel(i);
    case 'localCaptionClear': localModels.caption = null; drawLocalModels(); return;
    case 'models': return pickModels(i, id, b);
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
      await safely(() => call('network:set', { enabled, hosts, remoteUi: $('#netUi').checked, allowLan: !!$('#netLan')?.checked }), enabled ? 'Network access on' : 'Network access off');
      agentBase = null; return refresh();
    }
    case 'ukJump': {
      const target = document.getElementById(b.dataset.target);
      if (!target) return;
      if (target.tagName === 'DETAILS') target.open = true;
      target.scrollIntoView({ block: 'start' });
      (target.querySelector('summary') || target).focus({ preventScroll: true });
      return;
    }
        case 'palKey': {
      const key = state.keys.find(k => k.id === id); if (!key) return;
      const cat = vaultCategory(key, providerCatOfKey(key));
      if (cat === 'providers' || cat === 'tokens') { view = cat; render(); main.scrollTop = 0; return; }
      vaultCategoryFilter = cat; vaultStateFilter = 'all'; vaultQuery = key.name; view = 'vault';
      render(); main.scrollTop = 0;
      document.querySelector('[data-vault-row]:not([hidden])')?.scrollIntoView({ block: 'center' });
      return;
    }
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
      if ($('#bkPass')) $('#bkPass').value = ''; return toast(`Backup saved: ${r.keys} key(s), ${r.credentials} credential(s)${r.oauthTokens ? `, ${r.oauthTokens} OAuth token(s)` : ''}`);
    }
    case 'backupRestore': {
      const p = $('#bkPass').value; const mode = $('#bkMode').value;
      if (mode === 'replace' && !confirm(tr('Replace everything in this vault with the backup?'))) return;
      const r = await safely(() => call('backup:restore', { passphrase: p, mode }, locale)).catch(() => null); if (!r) return;
      if ($('#bkPass')) $('#bkPass').value = '';
      if (mode === 'recover') view = 'vault';
      toast(`Restored ${r.keys} key(s), ${r.credentials} credential(s)${r.oauthTokens ? `, ${r.oauthTokens} OAuth token(s)` : ''}`); return refresh();
    }
    case 'exportEnc': {
      const p = $('#exPass').value; const p2 = $('#exPass2').value;
      if (p.length < 10) return toast('Use an export password of at least 10 characters');
      if (p !== p2) return toast('The two passwords don\'t match');
      const r = await safely(() => call('export:keys', { format: 'encrypted', password: p }, locale)); if (!r) return;
      $('#exPass').value = ''; $('#exPass2').value = '';
      return toast(`Encrypted export saved: ${r.keys} key(s), ${r.credentials} credential(s)${r.oauthTokens ? `, ${r.oauthTokens} OAuth token(s)` : ''}`);
    }
    case 'exportPlain': return plainExportModal($('#exPlainFmt').value);
    case 'exportRegister': {
      const r = await safely(() => call('register:export', locale)); if (!r) return;
      return toast(`Key register saved (${r.keys} key${r.keys === 1 ? '' : 's'}, no secrets)`);
    }
    case 'importExport': {
      const p = $('#imPass').value;
      const r = await safely(() => call('export:import', { password: p }, locale)); if (!r) return;
      $('#imPass').value = ''; toast(`Imported ${r.added} key(s)${r.skipped ? `, skipped ${r.skipped} already in the vault` : ''}${r.credentials ? `, ${r.credentials} credential(s)` : ''}`); return refresh();
    }
    case 'hookInstall': { const f = await safely(() => call('hooks:install', locale)); if (f) toast(`Hook installed: ${f}`); return; }

    case 'swap': return swapModal(id);
    case 'impCommit': {
      const items = imp.candidates.filter(c => !c.skipped && c.selected).map(c => ({ id: c.id, name: c.name, provider: c.provider, notes: c.notes || '' }));
      if (!items.length) return toast('Select at least one item');
      const r = await safely(() => call('import:commit', { scanId: imp.scanId, items, addToChain: $('#impChain').checked }));
      modal.close('done');
      toast(`Imported ${r.added} item(s)${r.errors.length ? ` · ${r.errors.length} skipped` : ''} — checking health…`);
      if (r.errors.length) console.warn(r.errors);
      view = 'vault'; return refresh();
    }
    case 'insert': return keyModal({ provider: b.dataset.provider });
    case 'edit': return keyModal({ key: state.keys.find(k => k.id === id) });
    case 'serverLink': return serverLinkModal(state.keys.find(k => k.id === id));
    case 'serverStart': {
      const k = state.keys.find(x => x.id === id);
      const warned = /website/.test(k.server?.message || '');
      if (warned && !await confirmModal({ title: 'Start another server?', body: esc(k.server.message), confirmLabel: 'Start', danger: true })) return;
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
    case 'check': {
      b.disabled = true; b.textContent = 'Checking…';
      try { toast(checkSummary([await call('keys:check', id)])); } catch (err) { toast(err.message); }
      return refresh();   // always refresh, so the button never stays stuck on "Checking…"
    }
    case 'checkAll': {
      b.disabled = true; b.textContent = 'Checking…';
      try { toast(checkSummary(await call('keys:checkAll'))); } catch (err) { toast(err.message); }
      return refresh();
    }
    case 'reveal': {
      const cell = document.querySelector(`[data-secret="${CSS.escape(id)}"]`);
      if (b.textContent === 'Hide') { cell.textContent = state.keys.find(k => k.id === id).masked; b.textContent = 'Show'; return; }
      cell.textContent = await call('keys:reveal', id); b.textContent = 'Hide';
      setTimeout(() => { if (b.isConnected && b.textContent === 'Hide') b.click(); }, 15000); return;
    }
    case 'copy': return safely(() => call('keys:copy', id), copiedText('Copied'));
    case 'verClear': {
      if (!confirm('Delete every earlier version of this key from the vault? This cannot be undone. Old backups and safety copies still hold them.')) return;
      await safely(() => call('keys:clearHistory', id), 'Earlier versions deleted');
      if (modal.open) modal.close('cancel');
      return refresh();
    }
    case 'verRestore': {
      if (!confirm('Put this earlier secret back? The current secret is archived first, so you can restore it again.')) return;
      await safely(() => call('keys:restore', id, b.dataset.at), 'Earlier secret restored');
      if (modal.open) modal.close('cancel');
      return refresh();
    }
    case 'delete': {
      const k = state.keys.find(x => x.id === id);
      if (!confirm(`Delete "${k.name}"? This removes it from the vault and the fallback chain. It cannot be undone.`)) return;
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
    case 'appTheme': return setAppearance({ theme: b.dataset.themeId });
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
    case 'ukSlot': ukSlot = i; return render();
    case 'ukCopy': return safely(() => call('universal:copy', ukSlot), tr('Universal key copied'));
    case 'ukShow': $('#ukey').textContent = await safely(() => call('universal:reveal', ukSlot)); setTimeout(() => { const el = $('#ukey'); if (el && ukNow()) el.textContent = ukNow().masked; }, 15000); return;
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
      toast(r.updated ? `Provider list updated (${r.count})` : r.reason);
      providers = await call('providers:list'); return render();
    }
    case 'monitorRun': monitorLive = ''; b.disabled = true; b.textContent = 'Running…';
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
    case 'honeyRemove': if (!confirm('Remove this honey token? It will no longer alert if someone uses it.')) return;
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
      await safely(() => call('routes:set', { alias: a, entries: b.dataset.act === 'routeAuto' ? [] : cur }), `${a} saved`); return loadRoutes();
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
      if (!confirm(`Import ${leak.selected.size} key(s) into the vault? The files themselves won't be changed.`)) return;
      const r = await safely(() => call('leaks:import', { scanId: leak.result.scanId, ids: [...leak.selected], addToChain: $('#leakChain').checked }));
      for (const f of leak.result.findings) if (leak.selected.has(f.id)) f.vaultKey = f.vaultKey || 'imported';
      leak.selected = new Set();
      toast(`Imported ${r.added} key(s)${r.errors.length ? ` · ${r.errors.length} skipped` : ''}`); return refresh();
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
          const msg = $('#updMsg'); if (msg) msg.textContent = u.message;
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
        const msg = $('#updMsg'); if (msg) msg.textContent = u.message;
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
  if (t.id === 'desktopLanguage') {
    locale = writeLocale(languageStorage(), t.value);
    document.documentElement.lang = locale;
    applyLocale(document.body);
    renderPaletteHint();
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
  if (t.id === 'secretMode') { await safely(() => call('settings:update', { secretAccess: t.value }), tr({ ask: 'Agents must ask first', off: 'Raw secret access off', on: 'Agents can read raw secrets' }[t.value])); return refresh(); }
  if (t.id === 'agentServerControl') { await safely(() => call('settings:update', { agentServerControl: t.checked }), t.checked ? tr('Agents can start and stop linked servers') : tr('Server control from agents is off')); return refresh(); }
  if (t.id === 'agentTestKey') { agentTestKey = t.value; agentTestModel = ''; agentTestResult = null; return loadAgents(); }
  if (t.id === 'zaiMcpKeyId') { await safely(() => call('settings:update', { zaiMcpKeyId: t.value }), 'Z.ai MCP key saved. Restart your MCP client to load its tools.'); return refresh(); }
  if (t.id === 'spendPeriod') { spendPeriod = t.value; return loadSpend(); }
  if (t.id === 'leakFilter') { leak.filter = t.value; return render(); }
  if (t.dataset.leakSel !== undefined) { const n = Number(t.dataset.leakSel); if (t.checked) leak.selected.add(n); else leak.selected.delete(n); return render(); }
  if (['auEvent', 'auStatus'].includes(t.id)) { auditFilter[t.id === 'auEvent' ? 'event' : 'status'] = t.value; return loadAudit(); }
  if (t.id === 'agentBase') {
    agentBase = t.value;
    agentSetupCache = null;
    return loadAgents();
  }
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
    return;
  }
  if (e.target.id === 'palQ') fillPalette(e.target.value);
  if (imp && e.target.dataset.impNotes !== undefined) { const c = imp.candidates.find(x => x.id === Number(e.target.dataset.impNotes)); if (c) c.notes = e.target.value; }
  if (imp && e.target.dataset.impName !== undefined) imp.candidates.find(x => x.id === Number(e.target.dataset.impName)).name = e.target.value;
});

// Drop files anywhere on the window to import them.
let dragDepth = 0;
document.addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
document.addEventListener('dragover', e => e.preventDefault());
// Reorder a fallback list by dragging a row: the saved chain, or the proposal in "Set it up for me". Dropping on the
// top half of a row puts the key before it, on the bottom half after it. The handle also takes the ↑ and ↓ keys.
const grip = (name, off = false) => `<button type="button" class="grip" data-grip ${off ? 'disabled' : ''} title="${esc(tr('Drag to reorder, or press ↑ ↓'))}" aria-label="${esc(`${tr('Reorder')}: ${name}. ${tr('Drag to reorder, or press ↑ ↓')}`)}">
  <svg aria-hidden="true" viewBox="0 0 10 16" width="10" height="16" fill="currentColor">${[3, 8, 13].map(y => `<circle cx="2.5" cy="${y}" r="1.4"/><circle cx="7.5" cy="${y}" r="1.4"/>`).join('')}</svg></button>`;
const ORDER_ROW = '[data-chain-key], [data-setup-row]';
const orderKey = (row) => row.dataset.setupRow || row.dataset.chainKey;
const orderRows = (row) => [...row.parentElement.querySelectorAll(`:scope > :is(${ORDER_ROW})`)];
async function moveOrderRow(row, to, focus = false) {
  const key = orderKey(row); const from = orderRows(row).indexOf(row);
  if (to === from || to < 0 || to >= orderRows(row).length) return;
  if (row.dataset.setupRow) {
    if (!chainSetup || chainSetup.testing) return;
    chainSetup.rows.splice(to, 0, ...chainSetup.rows.splice(from, 1));
    return renderChainSetup(focus ? `[data-setup-row="${CSS.escape(key)}"] [data-grip]` : '');
  }
  await safely(() => call('chain:move', { keyId: key, to, slot: ukSlot })); await refresh();
  if (focus) document.querySelector(`[data-chain-key="${CSS.escape(key)}"] [data-grip]`)?.focus();
}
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
  const row = (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.closest?.('[data-grip]')?.closest(ORDER_ROW); if (!row) return;
  e.preventDefault(); moveOrderRow(row, orderRows(row).indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1), true);
});
document.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  if (orderDrag) {
    const spot = dropSpot(e); const row = orderDrag; orderDrag = null; clearDrop(); row.classList.remove('dragging-row');
    if (spot) { const rest = orderRows(row).filter(x => x !== row); moveOrderRow(row, rest.indexOf(spot.row) + (spot.after ? 1 : 0)); }
    return;
  }
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) handleFiles(files);
});

window.ik.on('state:changed', async (p) => {
  if (p?.what === 'profile') { try { window.IKTheme.apply(await call('appearance:get')); } catch {} }   // each profile has its own theme
  refresh();
});

// ---- profiles: sidebar switcher, lock-screen picker, Settings → Profiles
function profileOptions(withManage) {
  return state.profiles.map(p => `<option value="${esc(p.id)}" ${p.id === state.profile.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
    + (withManage ? '<option value="__create">+ New profile…</option><option value="__manage">Manage profiles…</option>' : '');
}
// The profile switcher is in Settings → Profiles now; with several profiles the gear says which one is active.
function renderProfileSwitch() {
  const g = document.querySelector('.nav-bottom [data-view="settings"]'); if (!g || !state?.profiles) return;
  const multi = state.profiles.length > 1;
  const label = multi ? `${tr('Settings')} (${locale === 'es' ? 'perfil' : 'profile'}: ${state.profile.name})` : tr('Settings');
  g.title = label; g.setAttribute('aria-label', label);
  const pill = $('#navProfilePill');
  if (pill) {
    pill.hidden = !multi;
    if (multi) { pill.textContent = state.profile.name; pill.title = `Active profile: ${state.profile.name} — click to manage`; }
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
    body: 'A profile is its own vault: keys, notes, settings and lock. The current profile is locked when the new one opens.' });
  if (!v) return;
  await safely(() => call('profiles:create', { name: v.text, switchTo: true }), 'Profile created. Unlock it to continue.').catch(() => {});
  return refresh();
}
async function deleteProfileFlow(id) {
  const p = state.profiles.find(x => x.id === id); if (!p) return;
  const v = await askText({ title: `Delete "${p.name}"?`, okLabel: 'Delete profile', placeholder: p.name, extraPass: p.hasPasscode,
    body: `The profile's folder (vault, settings, logs) is moved to <span class="mono">deleted-profiles</span> in the data folder, so it can be recovered by hand. Nothing is erased: delete that folder yourself, and revoke keys at their providers, if they must not survive. Type <b>${esc(p.name)}</b> to confirm.${p.hasPasscode ? ' Its passcode is needed too.' : ''}` });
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
      <span class="small muted">${Number.isInteger(p.keyCount) ? `${p.keyCount} key${p.keyCount === 1 ? '' : 's'}` : ''}</span>
      ${p.id !== cur ? `<button class="btn sm" data-act="profSwitch" data-id="${esc(p.id)}" data-i18n="Switch">Switch</button>` : ''}
      <button class="btn sm" data-act="profRename" data-id="${esc(p.id)}" data-i18n="Rename">Rename</button>
      ${p.id !== 'default' && p.id !== cur ? `<button class="btn sm danger" data-act="profDelete" data-id="${esc(p.id)}" data-i18n="Delete…">Delete…</button>` : ''}</div>`).join('')}</div>
    <div class="row" data-style="margin-top:12px"><input type="text" id="profNew" maxlength="40" data-i18n-placeholder="New profile name" placeholder="New profile name" autocomplete="off" data-style="max-width:240px">
      <label class="check" data-style="margin:0"><input type="checkbox" id="profNewSwitch" checked> <span data-i18n="Switch to it">Switch to it</span></label>
      <button class="btn primary" data-act="profCreate" data-i18n="Create profile">Create profile</button></div>
    <p class="small muted">When several people share ${thisMachine()}, set an app passcode in each profile (Security, below). ${onMac() ? 'Touch ID belongs to the computer, so once there are several profiles a profile with a passcode unlocks only with that passcode. ' : ''}Agents and the CLI choose a profile with <span class="mono">--profile &lt;name&gt;</span> or <span class="mono">INFINITYKEYS_PROFILE</span>, otherwise the profile that was active when they started.</p>`;
}
window.ik.on('ui:swap', async (id) => { view = 'vault'; await refresh(); if (modal.open) modal.close('cancel'); swapModal(id, { alreadyOpened: true }); });
window.ik.on('keys:checking', ids => { checking = new Set(ids); if (['home', 'vault', 'universal'].includes(view) && !modal.open) { clearTimeout(refresh.c); refresh.c = setTimeout(render, 60); } });
window.ik.on('keys:checked', () => { clearTimeout(refresh.t); refresh.t = setTimeout(refresh, 300); });
window.ik.on('gateway:event', () => {
  if (view === 'home') { clearTimeout(loadHome.t); loadHome.t = setTimeout(() => loadHome().catch(() => {}), 300); }
  if (view === 'universal') { loadLog(); clearTimeout(loadResilience.t); loadResilience.t = setTimeout(loadResilience, 300); }
  if (view === 'spend') { clearTimeout(loadSpend.t); loadSpend.t = setTimeout(loadSpend, 500); }
  if (view === 'audit') { clearTimeout(loadAudit.t); loadAudit.t = setTimeout(loadAudit, 500); }
});
window.ik.on('ui:clipKey', async ({ provider, masked }) => {
  if (modal.open) modal.close('cancel');
  modal.classList.remove('wide');
  modalForm.innerHTML = `<h2>Save the key you copied?</h2><p class="small">Looks like a <b>${esc(provShort(provider))}</b> key: <span class="mono">${esc(masked)}</span></p>
    <label for="ckName">Name</label><input type="text" id="ckName" value="${esc(provShort(provider))}">
    <label class="check"><input type="checkbox" id="ckChain" checked> Add to the universal-key fallback chain</label>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Not now</button><button class="btn primary" value="save">Save &amp; check</button></div>`;
  modal.showModal();
  modal.onclose = async () => {
    if (modal.returnValue !== 'save') { call('clipwatch:dismiss').catch(() => {}); return; }
    await safely(() => call('clipwatch:save', { name: $('#ckName').value.trim(), addToChain: $('#ckChain').checked }), 'Key saved, checking…');
    refresh();
  };
});
window.ik.on('ui:view', (v) => { if (views[v]) { view = v; render(); } });
// Agent Monitor: load the snapshot preview each time it is opened ('toggle' doesn't bubble, so listen in the capture phase).
document.addEventListener('toggle', async (e) => {
  if (e.target?.id !== 'monPreviewBox' || !e.target.open) return;
  const out = $('#monPreviewOut');
  out.textContent = 'Loading…';
  try { out.textContent = await call('monitor:preview'); } catch (err) { out.textContent = `Could not build the preview: ${err.message}`; }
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
  const what = format === 'env' ? 'a .env file' : 'a plain JSON file';
  modalForm.innerHTML = `
    <h2 data-i18n="Export without encryption?">Export without encryption?</h2>
    <div class="warnline">⚠ This writes every key in your vault, in readable form, to ${what}. Anyone or any app that can read the file can use your keys. Prefer the encrypted export unless another tool needs plain values.</div>
    <label for="exConfirm" data-style="margin-top:12px">Type <b class="mono">EXPORT</b> to continue</label>
    <input type="text" id="exConfirm" autocomplete="off" spellcheck="false" data-style="max-width:200px">
    <p class="small muted">Next you'll ${onMac() ? `confirm with Touch ID (if ${thisMachine()} has it) and ` : state.platform === 'win32' ? 'verify with Windows Hello or your app passcode and ' : ''}choose where to save. The file is saved with owner-only permissions (600).</p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn danger" value="go" id="exGo" disabled>Export…</button></div>`;
  const inp = $('#exConfirm');
  inp.addEventListener('input', () => { $('#exGo').disabled = inp.value.trim() !== 'EXPORT'; });
  modal.showModal(); inp.focus();
  modal.onclose = async () => {
    if (modal.returnValue !== 'go') return;
    const r = await safely(() => call('export:keys', { format, confirm: 'EXPORT' }, locale)); if (!r) return;
    toast(`Unencrypted export saved: ${r.keys} key(s). Delete it when you're done.`);
  };
}

function pasteModal() {
  imp = null;
  modal.classList.add('wide');
  modalForm.innerHTML = `
    <h2>Paste multiple keys</h2>
    <p class="small muted">Paste as many keys as you like, one per line. <span class="mono">NAME=value</span>, <span class="mono">export NAME=value</span>, JSON, or bare keys all work. Cloud and storage variables (access key ID, secret, bucket, endpoint, region, account ID) are grouped into one credential. <b>Tokens</b> go to the Tokens tab, not the fallback chain, and are never health-checked like an API key. They are recognised by name: a name containing <span class="mono">OAUTH</span> (<span class="mono">CLAUDE_CODE_OAUTH_TOKEN=…</span>, <span class="mono">GITHUB_OAUTH_REFRESH_TOKEN=…</span>) or ending in <span class="mono">_TOKEN</span> (<span class="mono">DISCORD_BOT_TOKEN=…</span>), or by value (an Anthropic <span class="mono">sk-ant-oat…</span> token). <span class="mono">GITHUB_TOKEN</span> and <span class="mono">HF_TOKEN</span> stay API keys because those providers accept them as keys. Nothing is saved until you click Import.</p>
    <textarea id="pasteBox" class="mono paste-box" rows="12" spellcheck="false" autocomplete="off" placeholder="# API keys&#10;OPENAI_API_KEY=sk-...&#10;GROQ_API_KEY=gsk_...&#10;&#10;# Tokens (kept in the Tokens tab, never in the chain)&#10;CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...&#10;DISCORD_BOT_TOKEN=...&#10;GITHUB_OAUTH_TOKEN=gho_...&#10;&#10;# Cloud storage (grouped into one credential)&#10;CLOUDFLARE_R2_ACCESS_KEY_ID=...&#10;CLOUDFLARE_R2_SECRET_ACCESS_KEY=..."></textarea>
    <div class="row" data-style="margin-top:10px"><span class="small muted grow" id="pasteCount">0 lines</span>
      <button type="button" class="btn" data-act="pasteClip">Paste from clipboard</button>
      <button type="button" class="btn primary" data-act="pasteScan" disabled>Find keys</button></div>
    <div id="impResult"></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Close</button></div>`;
  const box = $('#pasteBox');
  const upd = () => { const n = box.value.split('\n').filter(l => l.trim()).length; $('#pasteCount').textContent = `${n} line${n === 1 ? '' : 's'}`; $('[data-act="pasteScan"]').disabled = !n; };
  box.addEventListener('input', upd);
  if (!modal.open) modal.showModal();
  box.focus();
  modal.onclose = () => { imp = null; };
}

async function scanPasted() {
  const box = $('#pasteBox'); if (!box || !box.value.trim()) return;
  const out = $('#impResult');
  out.innerHTML = `<div class="muted small" data-style="margin-top:12px">Scanning pasted text…</div>`;
  const text = box.value;
  box.value = ''; $('#pasteCount').textContent = 'Pasted text cleared after scanning'; $('[data-act="pasteScan"]').disabled = true;
  imp = await safely(() => call('import:scan', [{ name: 'Pasted keys', text }]));
  renderImport();
}

// ---- Cloud / storage credentials
let cloudMeta = null;
async function loadCloud() {
  const el = $('#cloudPanel'); if (!el) return;
  const [list, meta] = await Promise.all([call('cloud:list'), cloudMeta ? cloudMeta : call('cloud:providers')]);
  cloudMeta = meta;
  if (!$('#cloudPanel')) return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">Cloud &amp; storage credentials</h2>
      <button class="btn sm primary" data-act="cloudAdd">Add credential</button></div>
    <p class="small muted">Access key ID, secret, endpoint, bucket, region and account ID kept together as one encrypted entry (Cloudflare R2, AWS S3, Backblaze B2, DigitalOcean Spaces, Wasabi, S3-compatible, Cloudflare API tokens). Never used by the universal key.</p>
    ${list.length ? list.map(c => `<div class="cloud-item">
      <div class="row"><div class="grow"><b>${esc(c.name)}</b> <span class="small muted">${esc(c.providerName)}</span>${addedLine(c.createdAt)}</div>
        ${c.consoleUrl ? `<button class="btn sm" data-open="${esc(c.consoleUrl)}">Console ↗</button>` : ''}
        <button class="btn sm" data-act="cloudEdit" data-id="${esc(c.id)}">Edit</button>
        <button class="btn sm danger" data-act="cloudDelete" data-id="${esc(c.id)}">Delete</button></div>
      <div class="cloud-fields">${cloudMeta.fields.filter(f => c.has[f.id]).map(f => `<div class="cf"><span class="muted small">${esc(f.label)}</span>
        <span class="mono small">${esc(c.fields[f.id])}</span><button class="btn sm" data-act="cloudCopyField" data-id="${esc(c.id)}" data-field="${esc(f.id)}">Copy</button></div>`).join('')}</div>
      ${c.notes ? `<div class="small muted">${esc(c.notes)}</div>` : ''}
      ${c.snippets.length ? `<details><summary class="small">Copy-ready setup (${c.snippets.map(s => esc(s.label)).join(' · ')})</summary>${c.snippets.map(s => `
        <label>${esc(s.label)}</label><div class="codebox">${esc(s.text)}<button class="btn sm" data-act="cloudCopySnippet" data-id="${esc(c.id)}" data-snippet="${esc(s.id)}">Copy</button></div>`).join('')}</details>` : ''}
    </div>`).join('') : '<div class="small muted">None yet. Paste your Cloudflare or AWS variables with <b>Paste keys</b>, or click Add credential.</div>'}`;
}

/** "Free cloud storage": same cards-with-links layout as the provider list, shown under it. */
function storageSection(q) {
  const list = (storageList.storage || []).filter(s => !q || `${s.name} ${s.free} ${s.kind === 'drive' ? 'file sync drive' : 'object storage s3'}`.toLowerCase().includes(q));
  const card = (s) => `
    <article class="card prov free-model-card" data-provider-card="${esc(s.id)}">
      <div class="row"><span class="name grow">${esc(s.name)}</span><span class="pill" data-i18n="Free tier">Free tier</span></div>
      <div class="row small"><span class="tag">${s.kind === 'drive' ? 'file sync · no API keys' : 'object storage'}</span>${s.s3 ? '<span class="tag">S3-compatible</span>' : ''}</div>
          <p class="small">${esc(s.free)}</p>
          <div class="actions">${s.signupUrl ? `<button class="btn sm" data-open="${esc(s.signupUrl)}">Sign up ↗</button>` : ''}
        ${s.keysUrl ? `<button class="btn sm" data-open="${esc(s.keysUrl)}">Get access keys ↗</button>` : ''}
        ${s.cloudId ? `<button class="btn sm primary" data-act="cloudAddFor" data-cloud="${esc(s.cloudId)}">Add credential</button>` : ''}</div>
    </article>`;
  return `<div class="head" data-style="margin-top:34px"><div><h2 data-style="margin:0">Free cloud storage</h2><p class="sub">Free space you can use for backups and assets. <b>Object storage</b> gives you access keys (an access key ID and secret) that you can save under Cloud &amp; storage credentials in the Vault; <b>file sync</b> services are for personal files and don't issue keys. Free amounts change, so confirm on each site.</p></div></div>
    ${list.length ? `<div class="grid free-model-grid">${list.map(card).join('')}</div>` : '<div class="empty">No storage providers match the search.</div>'}`;
}

async function cloudModal(id = null, preset = '') {
  cloudMeta = cloudMeta || await call('cloud:providers');
  const c = id ? await call('cloud:get', id) : null;
  modal.classList.remove('wide');
  const prov = c?.provider || preset || 'cloudflare-r2';
  modalForm.innerHTML = `
    <h2>${c ? 'Edit' : 'Add'} cloud credential</h2>
    <label for="cProv">Provider</label><select id="cProv">${cloudMeta.providers.map(p => `<option value="${esc(p.id)}" ${p.id === prov ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <label for="cName">Name</label><input type="text" id="cName" value="${esc(c?.name || '')}" placeholder="e.g. Valhalla site R2">
    <div class="formgrid">${cloudMeta.fields.map(f => `<div><label for="cf_${f.id}">${esc(f.label)}${f.secret && c?.has[f.id] ? ' (blank = keep)' : ''}</label>
      <input type="${f.secret ? 'password' : 'text'}" id="cf_${f.id}" autocomplete="off" spellcheck="false" value="${f.secret || f.partial ? '' : esc(c?.fields[f.id] || '')}"
        placeholder="${f.partial && c?.has[f.id] ? esc(c.fields[f.id]) + ' (blank = keep)' : f.id === 'endpoint' ? 'filled in from provider + account ID / region' : ''}"></div>`).join('')}</div>
    <label for="cNotes">Notes</label><textarea id="cNotes" rows="2">${esc(c?.notes || '')}</textarea>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${c ? 'Save' : 'Add'}</button></div>`;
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
const oauthGetBtn = (k) => `<button class="btn sm" data-act="oauthFromKey" data-provider="${esc(oauthProviderFor(k.provider))}" data-name="${esc(k.name)}">Where to get it</button>`;
// Ghost text for the Add-token dialog: what each field should look like.
const OAUTH_HINTS = {
  accessToken: 'the token only, e.g. sk-ant-oat01-… or gho_… (no "Bearer ")',
  refreshToken: 'optional, e.g. sk-ant-ort01-… or ghr_…',
  clientId: 'optional: the OAuth app\'s client ID',
  clientSecret: 'optional: the OAuth app\'s client secret',
  scopes: 'space or comma separated, e.g. user:inference user:profile'
};
const expiryBadge = (e) => e.state === 'expired' ? `<span class="badge s-invalid">Expired ${e.daysAgo ? `${e.daysAgo} day${e.daysAgo === 1 ? '' : 's'} ago` : 'today'}</span>`
  : e.state === 'soon' ? `<span class="badge s-rate_limited">Expires in ${e.daysLeft} day${e.daysLeft === 1 ? '' : 's'}</span>`
  : e.state === 'ok' ? `<span class="badge s-valid">Expires ${esc(dateOnly(e.at))}</span>` : '';
async function loadOAuth() {
  const el = $('#oauthPanel'); if (!el) return;
  const [list, meta] = await Promise.all([call('oauth:list'), oauthMeta ? oauthMeta : call('oauth:providers')]);
  oauthMeta = meta;
  if (!$('#oauthPanel')) return;
  el.innerHTML = `<div class="row" data-style="margin-bottom:10px"><h2 class="grow" data-style="margin:0">Tokens</h2>
      <button class="btn sm primary" data-act="oauthAdd">Add token</button></div>
    <p class="small muted">A safe place for tokens: OAuth access and refresh tokens (for example a Claude Code login token) and bot tokens (for example Discord), with their expiry and scopes. Encrypted in your vault with everything else. They are not API keys, so they are never health-checked like one, never used by the universal key or the fallback chain, and InfinityKeys never sends them anywhere.</p>
    ${list.length ? list.map(t => `<div class="cloud-item">
      <div class="row"><div class="grow"><b>${esc(t.name)}</b> <span class="small muted">${esc(t.providerName)}</span> ${expiryBadge(t.expiry)}${addedLine(t.createdAt)}</div>
        <button class="btn sm" data-act="oauthEdit" data-id="${esc(t.id)}">Edit</button>
        <button class="btn sm danger" data-act="oauthDelete" data-id="${esc(t.id)}">Delete</button></div>
      <div class="cloud-fields">${oauthMeta.fields.filter(f => t.has[f.id] && f.id !== 'expiresAt').map(f => `<div class="cf"><span class="muted small">${esc(f.label)}</span>
        <span class="mono small">${esc(t.fields[f.id])}</span>${f.id === 'scopes' ? '<span></span>' : `<button class="btn sm" data-act="oauthCopyField" data-id="${esc(t.id)}" data-field="${esc(f.id)}">Copy</button>`}</div>`).join('')}</div>
      ${t.notes ? `<div class="small muted">${esc(t.notes)}</div>` : ''}
    </div>`).join('') : '<div class="small muted">None yet. Paste a line like <span class="mono">CLAUDE_CODE_OAUTH_TOKEN=…</span> or <span class="mono">DISCORD_BOT_TOKEN=…</span> with <b>Paste keys</b> and it lands here, or click Add token.</div>'}`;
}

function oauthHelpHtml(pid) {
  const g = oauthMeta?.providers.find(p => p.id === pid)?.get;
  if (!g) return '<div class="small muted">No single page hands these out. Copy the token from the tool or service that issued it.</div>';
  return `<div class="small"><b>Where to get it</b></div>
    ${g.command ? `<div class="row"><code class="mono small grow">${esc(g.command)}</code><button type="button" class="btn sm" data-copy="${esc(g.command)}">Copy command</button></div>` : ''}
    ${g.url ? `<div><button type="button" class="btn sm" data-open="${esc(g.url)}">${esc(g.urlLabel || 'Open the console')} ↗</button></div>` : ''}
    <div class="small muted">${esc(g.note || '')}</div>`;
}

async function oauthModal(id = null, preset = {}) {
  oauthMeta = oauthMeta || await call('oauth:providers');
  const t = id ? await call('oauth:get', id) : null;
  modal.classList.remove('wide');
  modalForm.innerHTML = `
    <h2>${t ? 'Edit' : 'Add'} token</h2>
    <p class="small muted">Stored encrypted in your vault. Never used by the fallback chain and never sent anywhere.</p>
    <label for="oProv">Provider</label><div class="provider-pick-wrap"><select id="oProv">${oauthMeta.providers.map(p => `<option value="${esc(p.id)}" ${p.id === (t?.provider || preset.provider || 'anthropic') ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>${providerSearchPicker('oProv')}</div>
    <div id="oHelp" class="oauth-help">${oauthHelpHtml(t?.provider || preset.provider || 'anthropic')}</div>
    <label for="oName">Name</label><input type="text" id="oName" value="${esc(t?.name || preset.name || '')}" placeholder="e.g. Claude Code login">
    <div class="formgrid">${oauthMeta.fields.map(f => `<div><label for="of_${f.id}">${esc(f.label)}${f.secret && t?.has[f.id] ? ' (blank = keep)' : ''}</label>
      <input type="${f.secret ? 'password' : f.id === 'expiresAt' ? 'date' : 'text'}" id="of_${f.id}" autocomplete="off" spellcheck="false"
        value="${f.secret || f.partial ? '' : f.id === 'expiresAt' ? esc((t?.fields[f.id] || '').slice(0, 10)) : esc(t?.fields[f.id] || '')}"
        placeholder="${f.partial && t?.has[f.id] ? esc(t.fields[f.id]) + ' (blank = keep)' : esc(OAUTH_HINTS[f.id] || '')}"></div>`).join('')}</div>
    <label for="oNotes">Notes</label><textarea id="oNotes" rows="2">${esc(t?.notes || '')}</textarea>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${t ? 'Save' : 'Add'}</button></div>`;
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
      <select id="agentBase" data-style="width:auto">${r.baseUrls.map(u => `<option value="${esc(u.url)}" ${u.url === r.baseUrl ? 'selected' : ''}>${esc(u.label)} · ${esc(u.url)}</option>`).join('')}</select>` : ''}</div>
    <p class="small muted">${esc(tr('Choose a client to set up model routing through InfinityKeys.'))}</p>
    <section class="agent-test" aria-labelledby="agentTestTitle"><h3 id="agentTestTitle" data-i18n="Test your provider">Test your provider</h3><div class="agent-test-grid"><div><label for="agentTestKey" data-i18n="Validated provider key">Validated provider key</label><select id="agentTestKey"><option value="">Choose a validated key</option>${eligible.map(k => `<option value="${esc(k.id)}" ${k.id === agentTestKey ? 'selected' : ''}>${esc(k.name)} · ${esc(k.provider)}</option>`).join('')}</select>${selected?.status?.message ? `<p class="small muted">${esc(selected.status.message)}</p>` : ''}</div><div><label for="agentTestModel" data-i18n="Model">Model</label><div class="row agent-test-row"><button type="button" class="btn sm" data-act="agentTestModels" ${!selected ? 'disabled' : ''}>${esc(tr('Choose model'))}</button><input type="text" class="grow" id="agentTestModel" value="${esc(agentTestModel)}" placeholder="Enter a model for this provider"><button type="button" class="btn primary" data-act="agentTestPrompt" ${selected?.status?.state !== 'valid' || !agentTestModel.trim() || agentTestBusy ? 'disabled' : ''}>${esc(tr(agentTestBusy ? 'Testing…' : 'Send a test prompt'))}</button></div></div></div>
      <p class="small agent-test-cost" data-i18n="The test sends one short prompt to the provider you choose. It can use credits on that key.">The test sends one short prompt to the provider you choose. It can use credits on that key.</p>
      ${agentTestResult ? `<div id="agentTestFeedback" class="agent-test-result"><div class="small muted" data-i18n="Provider test result">Provider test result</div><p role="status">${agentTestResult.reply !== undefined ? `Reply: ${esc(agentTestResult.reply)} · ${esc(agentTestResult.provider)} · ${esc(agentTestResult.model)} · ${esc(agentTestResult.latencyMs)} ms` : esc(tr(agentTestResult.message || 'The test could not run. Check the gateway and try again.'))}</p>
      ${agentTestResult.reply !== undefined && r.agents.some(a => a.id === 'hermes') ? `<button type="button" class="btn" data-act="agentPick" data-client="hermes">${esc(tr('Continue to Hermes setup'))}</button>` : ''}</div>` : `<p class="small muted agent-test-result">${esc(tr(!eligible.length ? 'No saved key can be tested yet. Add a key in the Vault first.' : !selected ? 'Choose a key to run a test.' : selected.status?.state !== 'valid' ? 'This key has not passed a health check, so it cannot be tested here.' : !agentTestModel.trim() ? 'Choose or enter a model to run a test.' : 'Nothing has been sent yet.'))}</p>`}</section>
    <h3 class="client-h" data-i18n="Choose a client">Choose a client</h3>
    ${clientPicker('agentPick', r.agents.filter(a => a.id !== 'generic'))}
    ${generic ? otherClientButton('agentPick', generic, 'For agents that support a custom OpenAI-compatible endpoint', 'agent-other-description') : ''}
    ${r.connections?.length ? `<details><summary>${esc(tr('Saved agent setups'))}</summary>${r.connections.map(c => `<div class="row"><span class="grow">${esc(c.client)} · ${esc(c.keyName)} · ${esc(c.model)}</span><button type="button" class="btn sm" data-act="agentDisconnect" data-session="${esc(c.id)}">${esc(tr('Disconnect setup'))}</button></div>`).join('')}</details>` : ''}
    ${r.baseUrls.length === 1 ? `<p class="small muted">${esc(tr('Connecting from another computer? Enable network access in Settings → Tailscale Settings first.'))}</p>` : ''}`;
}

// ---- Network / Tailscale / remote dashboard
async function loadNetwork() {
  const el = $('#networkPanel'); if (!el) return;
  const n = await call('network:get');
  if (!$('#networkPanel')) return;
  const ifs = n.interfaces.filter(i => i.kind !== 'loopback');
  el.innerHTML = `${secH('tailscale', 'Tailscale Settings')}
    <h3 class="sub-h" data-i18n="Network access">Network access</h3>
    <p class="small muted"><span data-i18n="Off by default: the gateway only listens on 127.0.0.1. Turn this on so Hermes on another machine (or your phone over Tailscale) can use it. Remote callers must use the network access key (or a unique key). The universal key only works on this computer. Browser pages and unknown host names are refused.">Off by default: the gateway only listens on 127.0.0.1. Turn this on so Hermes on another machine (or your phone over Tailscale) can use it. Remote callers must use the network access key (or a unique key). The universal key only works on this computer. Browser pages and unknown host names are refused.</span></p>
    <p class="small warnline" data-i18n="⚠ The network access key can use every key in your fallback chain, with no budget. Give other machines a unique key with a budget when you can. Tailscale traffic is encrypted; plain local-network (LAN) traffic is not, so the key and your prompts are readable by anyone on that network.">⚠ The network access key can use every key in your fallback chain, with no budget. Give other machines a unique key with a budget when you can. Tailscale traffic is encrypted; plain local-network (LAN) traffic is not, so the key and your prompts are readable by anyone on that network.</p>
    <label class="check"><input type="checkbox" id="netOn" ${n.enabled ? 'checked' : ''}> <span data-i18n="Allow network access">Allow network access</span></label>
    <h3 class="sub-h" data-i18n="Listen on">Listen on</h3>
    <label class="check"><input type="checkbox" id="netLan" ${n.allowLan ? 'checked' : ''}> <span data-i18n="Also allow plain local network (LAN) addresses (unencrypted)">Also allow plain local network (LAN) addresses (unencrypted)</span></label>
    ${ifs.length ? ifs.map(i => `<label class="check"><input type="checkbox" data-nethost="${esc(i.address)}" ${n.hosts.includes(i.address) ? 'checked' : ''}> <span class="mono">${esc(i.address)}</span> <span class="tag">${i.kind === 'tailscale' ? 'Tailscale' : 'LAN'}</span> <span class="small muted">${esc(i.name)}</span>${n.bound.includes(i.address) ? ' <span class="badge s-valid" data-i18n="listening">listening</span>' : ''}</label>`).join('')
      : '<div class="small muted" data-i18n="No LAN or Tailscale address found. Connect to Wi-Fi or start Tailscale, then reopen this view.">No LAN or Tailscale address found. Connect to Wi-Fi or start Tailscale, then reopen this view.</div>'}
    ${n.magicDns ? `<div class="small">MagicDNS name: <span class="mono">${esc(n.magicDns)}</span></div>` : ''}
    ${n.listenErrors.length ? n.listenErrors.map(e => `<div class="warnline small">⚠ Could not listen on ${esc(e.host)}: ${esc(e.error)}</div>`).join('') : ''}
    <h3 class="sub-h" data-i18n="Network access key &amp; URLs">Network access key &amp; URLs</h3>
    <div class="kv">
      <div class="muted small" data-i18n="Network access key">Network access key</div><div class="row"><span class="mono">${esc(n.accessKeyMasked || 'created when you turn this on')}</span>
        ${n.accessKeyMasked ? '<button class="btn sm" data-act="netCopy" data-i18n="Copy">Copy</button><button class="btn sm danger" data-act="netRotate" data-i18n="Rotate">Rotate</button>' : ''}</div>
      <div class="muted small">URLs</div><div>${n.baseUrls.map(u => `<div class="mono small">${esc(u.url)}/v1 <span class="muted">(${esc(u.label)})</span></div>`).join('')}</div>
    </div>
    <h3 class="sub-h" data-i18n="Phone dashboard (Tailscale only)">Phone dashboard (Tailscale only)</h3>
    <div class="phone-dash">
    <div class="phone-dash-controls">
    <p class="small muted"><span data-i18n="The phone dashboard shows key status, broken keys, the gateway log and agent setup. It can run health checks, change the fallback chain and accept pasted keys. It needs its own passcode, masks secrets and is served only on Tailscale addresses.">The phone dashboard shows key status, broken keys, the gateway log and agent setup. It can run health checks, change the fallback chain and accept pasted keys. It needs its own passcode, masks secrets and is served only on Tailscale addresses.</span> <span class="mono">http://&lt;tailscale-ip&gt;:port/ui</span></p>
    <div class="row"><input type="password" id="netPass" data-i18n-placeholder="${n.hasPasscode ? 'Change remote passcode' : 'Set a remote passcode (8+ characters)'}" autocomplete="new-password" data-style="max-width:280px">${pwShow('netPass')}<button class="btn sm" data-act="netPass" data-i18n="Save passcode">Save passcode</button></div>
    <label class="check"><input type="checkbox" id="netUi" ${n.remoteUi ? 'checked' : ''} ${n.hasPasscode ? '' : 'disabled'}> <span data-i18n="Serve the phone dashboard on Tailscale">Serve the phone dashboard on Tailscale</span></label>
    <div class="row"><button class="btn primary" data-act="netSave" data-i18n="Apply network settings">Apply network settings</button></div>
    </div>
    ${n.uiUrl ? `<aside class="qr-card" data-i18n-label="Phone dashboard QR code" aria-label="Phone dashboard QR code"><b data-i18n="Scan with your iPhone">Scan with your iPhone</b><img src="${esc(n.uiQr)}" alt="QR code for ${esc(n.uiUrl)}" width="180" height="180">
      <div class="mono small">${esc(n.uiUrl)}</div><div class="small muted" data-i18n="Your phone must be on the same tailnet. In Safari, Share → Add to Home Screen for an app icon.">Your phone must be on the same tailnet. In Safari, Share → Add to Home Screen for an app icon.</div>
      <button class="btn sm" data-copy="${esc(n.uiUrl)}" data-i18n="Copy link">Copy link</button></aside>` : ''}
    </div>`;
}

// ---- model picker
async function pickModels(i, keyId, btn) {
  btn.disabled = true; btn.textContent = '…';
  try {
    if (!modelLoads.has(keyId)) modelLoads.set(keyId, call('models:list', keyId, true).finally(() => modelLoads.delete(keyId)));
    const models = await modelLoads.get(keyId);
    const inp = document.querySelector(`[data-model="${CSS.escape(keyId)}"]`);
    const groups = groupModels(models);
    modalForm.innerHTML = `<h2>${esc(tr('Choose model'))}</h2>
      <p class="small muted">${esc(tr('Choose another model for this provider. You can change it again at any time.'))}</p>
      <label for="chainModelChoice" class="small muted">${esc(tr('Model'))}</label>
      <input type="search" id="chainModelSearch" placeholder="${esc(tr('Search models'))}" autocomplete="off">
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
  } catch (e) { toast(e.message); } finally { btn.disabled = false; btn.textContent = tr('Change model'); }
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
  if (!state?.locked) { if (el) el.remove(); return; }
  closePalette();
  closeNavDrawer();
  closeDialogsForLock(!el);
  if (!el) { el = document.createElement('div'); el.id = 'lockVeil'; el.className = 'lock-veil'; document.body.appendChild(el); }
  const multi = (state.profiles || []).length > 1;
  if (state.dpapiRecovery) {
    el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="Windows vault recovery required">Windows vault recovery required</h2>
      ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
      <p class="muted small" data-i18n="Windows could not protect this vault key. The vault is locked and the gateway is off.">Windows could not protect this vault key. The vault is locked and the gateway is off.</p>
      <p class="muted small" data-i18n="Keep your vault files. Fully quit InfinityKeys and reopen it under the Windows account that created the vault to retry. If it still fails, contact support before deleting or replacing anything.">Keep your vault files. Fully quit InfinityKeys and reopen it under the Windows account that created the vault to retry. If it still fails, contact support before deleting or replacing anything.</p></div>`;
    return;
  }
  // A passphrase-protected vault stays sealed (the gateway isn't running either) until the passphrase is entered.
  if (state.sealed) {
    el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="Vault passphrase">Vault passphrase</h2>
      ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
      <p class="muted small" data-i18n="This profile's vault key is encrypted. Enter its passphrase to open it. The gateway starts once it's unlocked.">This profile's vault key is encrypted. Enter its passphrase to open it. The gateway starts once it's unlocked.</p>
      <div class="row" data-style="justify-content:center;margin-top:6px"><input type="password" id="vaultPass" autocomplete="current-password" data-i18n-placeholder="Passphrase" placeholder="Passphrase" aria-label="Vault passphrase" data-style="max-width:240px">
      <button class="btn primary" data-act="vaultUnlock" data-i18n="Unlock vault">Unlock vault</button></div></div>`;
    applyDataStyles(el);
    $('#vaultPass')?.focus();
    return;
  }
  el.innerHTML = `<div>${ikMark('ik-mark ik-mark-lg')}<h2 data-i18n="InfinityKeys is locked">InfinityKeys is locked</h2>
    ${multi ? `<div class="lock-profile"><label class="small muted" for="lockProfileSel" data-i18n="Profile">Profile</label> <select id="lockProfileSel" class="profile-sel">${profileOptions(false)}</select></div>` : ''}
    <p class="muted small">${esc(tr(multi ? "The gateway keeps serving agents for the active profile." : "The gateway keeps serving agents."))}</p>
    <button class="btn primary" data-act="unlock">${esc(tr(state.unlockWith === "windows-hello" ? "Unlock with Windows Hello" : state.unlockWith === "touchid" ? "Unlock with Touch ID" : state.unlockWith === "passcode" ? "Unlock with passcode" : "Unlock"))}</button>
    ${state.unlockWith === 'windows-hello' ? '<button class="btn" data-act="unlock" data-method="passcode" data-i18n="Use app passcode">Use app passcode</button>' : ''}</div>`;
}

// ---- fallback-chain picker: only providers that already have saved keys
function updatePickCount() {
  const n = modalForm.querySelectorAll('[data-pick-prov]:checked:not(:disabled)').length;
  const btn = modalForm.querySelector('button[value="add"]'); if (btn) { btn.disabled = !n; btn.textContent = n ? `Add ${n} to chain` : 'Add to chain'; }
}
async function chainPickModal() {
  const slot = ukSlot;   // the key this dialog was opened for
  const groups = await safely(() => call('chain:options', slot)); if (!groups) return;
  groups.sort((x, y) => x.providerName.localeCompare(y.providerName, undefined, { sensitivity: 'base', numeric: true }));
  for (const g of groups) g.keys = [...g.keys].sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }));
  if (modal.open) modal.close('cancel');
  modal.classList.add('wide');
  const free = groups.filter(g => g.keys.some(k => !k.inChain));
  modalForm.innerHTML = `<h2>Add to the fallback chain</h2>
    <p class="small muted">Pick from the providers you already have keys for. Keys are added to the end of the chain; reorder them afterwards.</p>
    ${groups.length ? `<input type="search" id="chainPickQ" placeholder="${esc(tr('Search by name, provider or notes…'))}" data-style="margin:0 0 12px" aria-label="${esc(tr('Search saved keys'))}" autocomplete="off">
    <p class="small muted" id="chainPickNone" data-i18n="No saved keys match your search." hidden>No saved keys match your search.</p>` : ''}
    ${groups.length ? `<div class="pick-list">${groups.map(g => `
      <div class="pick-group">
        <div class="row"><b class="grow">${esc(g.providerName)}</b>${g.free ? '<span class="tag">free tier</span>' : ''}<span class="small muted">${g.keys.length} key${g.keys.length === 1 ? '' : 's'}</span>
          ${g.keys.filter(k => !k.inChain).length > 1 ? `<button type="button" class="btn sm" data-act="chainPickAll" data-prov="${esc(g.provider)}">Select all</button>` : ''}</div>
        ${g.keys.map(k => `<label class="pick-key ${k.inChain ? 'off' : ''}" data-pick-search="${esc(`${g.providerName} ${k.name} ${k.notes || ''}`.toLowerCase())}"><input type="checkbox" data-pick-prov="${esc(g.provider)}" value="${esc(k.id)}" ${k.inChain ? 'disabled checked' : ''}>
          <span class="grow"><span>${esc(k.name)}</span> <span class="mono small muted">${esc(k.masked)}</span>${k.notes ? `<div class="small muted notes-snip" title="${esc(k.notes)}">${esc(noteSnippet(k.notes))}</div>` : ''}</span>
          ${badge(k.state, k.id)}${k.inChain ? ` <span class="pill">chain #${k.chainPosition}</span>` : ''}</label>`).join('')}
      </div>`).join('')}</div>
      ${free.length ? '' : '<p class="small muted">Every saved key is already in the chain.</p>'}`
    : `<div class="empty">No saved keys can go in the chain yet. Add one first, then come back here.</div>`}
    <div class="row small"><span class="muted grow">Need another provider?</span><button type="button" class="btn sm" data-act="chainPickGoAdd" data-i18n="Add a key">Add a key</button><button type="button" class="btn sm" data-act="chainPickGoPaste" data-i18n="Paste keys">Paste keys</button></div>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="add" disabled>Add to chain</button></div>`;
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
    await safely(() => call('chain:add', { keyIds, slot }), `Added ${keyIds.length} key${keyIds.length === 1 ? '' : 's'} to the chain`);
    refresh();
  };
}

// ---- "Set it up for me": a proposed fallback order to look over, adjust and save in one go
let chainSetup = null;
let chainTests = { profile: null, byKey: {} };   // this session's test results, for the open profile only
const CHAIN_WINS = [['fast', 'Fastest'], ['best', 'Best'], ['free', 'Best free'], ['cheap', 'Cheapest'], ['sale', 'On sale'], ['uncensored', 'Uncensored']];
const CHAIN_MODES = [['keep', 'Keep my order'], ...CHAIN_WINS];
const CHAIN_MODE_NOTES = {
  keep: 'Your current order stays as it is, and your other keys are added after it.',
  fast: 'The keys that answered quickest come first.',
  best: 'The keys that got the most answers right come first. Ties go to the quicker one.',
  free: 'Free keys come first, best ones on top. Paid keys are the backup.',
  cheap: 'The keys that cost least to answer come first, free ones included. Unknown prices go last.',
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
  c.mode = mode; c.tests = testsOf(c.groups); c.rows = suggestChain(c.groups, mode, c.tests, c.uncensored);
  renderChainSetup(focus);
}
const costText = (t) => (!Number.isFinite(t.cost) ? tr('price unknown') : t.cost === 0 ? tr('no cost') : tr('about ${n} per 1,000 tests').replace('{n}', (t.cost * 1000).toFixed(2)));
const saleText = (x) => (x.until ? tr('{n}% off until {time}').replace('{n}', x.percent).replace('{time}', new Date(x.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
  : tr('{n}% under list price').replace('{n}', x.percent));
function renderChainSetup(focus = '') {
  const el = $('#chainSetup'); if (!el) return;
  const { rows, mode, modes, groups, tests, testing, uncensored } = chainSetup;
  const top = el.querySelector('.setup-list')?.scrollTop || 0;
  const wins = testWinners(groups, tests, uncensored); const tested = !!wins.fast; const ticked = rows.filter(k => k.use).length;
  const outcome = (k) => {
    if (testing?.now.has(k.id)) return `<span class="small muted setup-why">${esc(tr('Testing…'))}</span>`;
    const t = tests[k.id];
    if (!t) return NEEDS_FIXING.has(k.state) ? `<span class="small muted setup-why">${esc(tr(k.state === 'invalid' ? 'The provider rejected this key.' : 'This key is out of credits.'))}</span>` : '';
    if (!Number.isFinite(t.ms)) return `<span class="small muted setup-why">${esc(tr('Test failed'))}: ${esc(tr(t.message))}</span>`;
    return `<span class="small muted setup-why">${(t.ms / 1000).toFixed(1)} s · ${esc(tr('{n} of {total} right').replace('{n}', t.score).replace('{total}', t.total))} · ${esc(costText(t))}${t.sale ? ` · ${esc(saleText(t.sale))}` : ''} · <span class="mono">${esc(t.for)}</span></span>`;
  };
  // What each category needs before it can be used; the button's tooltip says so.
  const needs = (id) => (testing ? 'Wait for the test to finish.' : id === 'uncensored' ? (uncensored.size ? '' : 'None of these keys is marked uncensored.')
    : id === 'keep' || id === 'free' ? '' : !tested ? 'Run the test first.' : id === 'sale' && !wins.sale ? 'None of the tested keys is on sale right now.' : '');
  let n = 0;
  el.innerHTML = `<div class="setup-test"><div class="grow"><b>${esc(tr('Test my keys'))}</b>
      <div class="small muted">${esc(tr('Asks each ticked key the same 8 short questions, then ranks them by speed, right answers and cost. Takes up to 30 seconds, and keys that don’t answer in time are left out. Paid keys may be charged a small amount.'))}</div></div>
      <button type="button" class="btn sm" data-act="chainSetupTest" ${testing || !ticked ? 'disabled' : ''}>${esc(testing ? tr('{n} of {total} done').replace('{n}', testing.done).replace('{total}', testing.total) : tr(tested ? 'Test again' : 'Run the test'))}</button></div>
    <div class="seg" role="group" aria-label="${esc(tr('Order'))}">${modes.map(([id, label]) => `<button type="button" data-act="chainSetupMode" data-mode="${id}" aria-pressed="${id === mode}" ${needs(id) ? `disabled title="${esc(tr(needs(id)))}"` : ''}>${esc(tr(label))}</button>`).join('')}</div>
    <p class="small muted">${esc(tr(CHAIN_MODE_NOTES[mode]))}${tested || testing ? '' : ` ${esc(tr('Run the test to use the other choices.'))}`}</p>
    <div class="setup-list">${rows.map((k) => `<div class="setup-row ${k.use ? '' : 'off'}" data-setup-row="${esc(k.id)}" draggable="${!testing}">
      <span class="setup-pos">${k.use ? ++n : '–'}</span>
      <label class="setup-key"><input type="checkbox" data-setup-key="${esc(k.id)}" ${k.use ? 'checked' : ''} ${testing ? 'disabled' : ''}>
        <span class="grow"><b>${esc(k.name)}</b> ${providerBit(k.name, k.providerName) ? `<span class="small muted">${esc(k.providerName)}</span>` : ''}${outcome(k)}<span class="setup-tags">${CHAIN_WINS.filter(([id]) => wins[id] === k.id).map(([, label]) => `<span class="tag setup-win">${esc(tr(label))}</span>`).join('')}${k.test?.sale && wins.sale !== k.id ? `<span class="tag">${esc(tr('On sale'))}</span>` : ''}${k.test?.cheap && wins.cheap !== k.id ? `<span class="tag">${esc(tr('Cheap'))}</span>` : ''}${k.free ? `<span class="tag">${esc(tr('free tier'))}</span>` : ''}</span></span></label>
      ${k.test ? '' : badge(k.state, k.id)}
      ${grip(k.name, testing)}</div>`).join('')}</div>`;
  el.querySelector('.setup-list').scrollTop = top;
  el.querySelectorAll('[data-setup-key]').forEach(x => x.addEventListener('change', () => {
    rows.find(k => k.id === x.dataset.setupKey).use = x.checked;
    renderChainSetup(`[data-setup-key="${CSS.escape(x.dataset.setupKey)}"]`);
  }));
  if (focus) el.querySelector(focus)?.focus();
  modalForm.querySelector('.setup-routes').hidden = !tested;
  const save = modalForm.querySelector('button[value="use"]');
  save.disabled = !n || !!testing;
  save.textContent = n === 1 ? tr('Use this 1 key') : tr('Use these {n} keys').replace('{n}', n);
  const dropped = rows.filter(k => k.inChain && !k.use).length;
  $('#chainSetupDrop').textContent = !dropped ? '' : dropped === 1 ? tr('1 key will leave the chain. It stays in your vault.') : tr('{n} keys will leave the chain. They stay in your vault.').replace('{n}', dropped);
}
/** Quiz every ticked key at the same time, so the whole run is over in about 30 seconds however many there are. */
async function testChainKeys() {
  const c = chainSetup; if (!c || c.testing) return;
  const picked = c.rows.filter(k => k.use); if (!picked.length) return;
  testsOf(c.groups);
  const results = chainTests;   // closing the dialog, locking or switching profile leaves this run's answers behind
  const live = () => chainSetup === c && modal.open && !!$('#chainSetup') && !state?.locked && chainTests === results;
  c.testing = { done: 0, total: picked.length, now: new Set() };
  for (const k of picked) delete results.byKey[k.id];
  c.tests = testsOf(c.groups); renderChainSetup();
  await Promise.all(picked.map(async (k) => {
    c.testing.now.add(k.id);
    let r;
    try { r = await call('chain:test', { keyId: k.id, slot: c.slot }); }
    catch { r = { code: 'stopped', message: 'The test could not run. Check the gateway and try again.' }; }
    if (!live()) return;
    results.byKey[k.id] = { ...r, for: k.model };
    c.testing.now.delete(k.id); c.testing.done++; c.tests = testsOf(c.groups); renderChainSetup();
  }));
  c.testing = null;
  if (!live()) return;
  const fresh = await safely(() => call('chain:options', c.slot));   // the checks may have changed a key's state
  if (!live()) return;
  if (fresh) c.groups = fresh;
  // Keep the owner's ticks: a key they left out before the test stays out.
  const out = new Set(c.rows.filter(k => !k.use).map(k => k.id));
  c.tests = testsOf(c.groups);
  c.rows = suggestChain(c.groups, c.mode, c.tests, c.uncensored).map(k => (out.has(k.id) ? { ...k, use: false } : k));
  renderChainSetup('[data-act="chainSetupTest"]');
}
async function chainSetupModal() {
  const slot = ukSlot;   // the universal key this dialog was opened for
  const groups = await safely(() => call('chain:options', slot)); if (!groups) return;
  if (!groups.length) return chainPickModal();   // nothing to order yet: that dialog offers Add a key and Paste keys
  const started = groups.some(g => g.keys.some(k => k.inChain));
  const mode = started ? 'keep' : 'free';
  const tests = testsOf(groups);
  const uncensored = new Set(state.keys.filter(k => vaultCategory(k, providerCatOfKey(k)) === 'uncensored').map(k => k.id));
  for (const id of uncensored) if (!groups.some(g => g.keys.some(k => k.id === id))) uncensored.delete(id);
  chainSetup = { slot, groups, mode, tests, uncensored, testing: null, modes: started ? CHAIN_MODES : CHAIN_MODES.slice(1), rows: suggestChain(groups, mode, tests, uncensored) };
  if (modal.open) modal.close('cancel');
  modal.classList.add('wide');
  modalForm.innerHTML = `<h2>${esc(tr('Set up the fallback chain'))}</h2>
    <p class="small muted">${esc(tr('InfinityKeys tries these from top to bottom and moves on when one fails. Nothing changes until you save.'))}</p>
    <div id="chainSetup"></div>
    <label class="check small setup-routes" hidden><input type="checkbox" id="chainSetupRoutes"> <span>${esc(tr('Also use these results for smart routing (ik:fast, ik:best, ik:cheap and ik:free). This replaces any order you set there.'))}</span></label>
    <p class="small" id="chainSetupDrop" role="status"></p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr('Cancel'))}</button><button class="btn primary" value="use"></button></div>`;
  renderChainSetup();
  modal.showModal();
  modal.onclose = async () => {
    modal.onclose = null;
    if (modal.returnValue !== 'use') return;
    const keyIds = chainSetup.rows.filter(k => k.use).map(k => k.id);
    if (!keyIds.length) return;
    const routes = modalForm.querySelector('#chainSetupRoutes').checked ? smartRoutes(chainSetup.groups, chainSetup.tests, id => keyIds.includes(id)) : {};
    await safely(async () => {
      await call('chain:order', { keyIds, slot });
      for (const [alias, entries] of Object.entries(routes)) await call('routes:set', { alias, entries });
    }, tr(Object.keys(routes).length ? 'Fallback chain and smart routing saved' : 'Fallback chain saved'));
    refresh();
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
  const status = (st) => `<span class="badge ${st === 'ready' ? 's-valid' : st === 'not signed in' ? 's-rate_limited' : 's-unchecked'}">${esc(st === 'ready' ? 'Signed in' : st === 'not signed in' ? 'Not signed in' : 'Not installed')}</span>`;
  const models = cur?.models || [];
  el.innerHTML = `<h2 data-i18n="Agent">Agent</h2>
    <div class="mon-group"><div class="small muted">InfinityKeys</div>
      ${radio('universal', `<span class="grow"><b data-i18n="Universal key">Universal key</b> <span class="small muted" data-i18n="auto-failover across your fallback chain: if one provider runs out, the next one answers">auto-failover across your fallback chain: if one provider runs out, the next one answers</span></span>
        ${o.universal.available ? (o.gatewayRunning ? '<span class="badge s-valid" data-i18n="Ready">Ready</span>' : '<span class="badge s-rate_limited" data-i18n="Gateway off">Gateway off</span>') : '<span class="badge s-unchecked" data-i18n="Chain empty">Chain empty</span>'}`)}</div>
    <div class="mon-group"><div class="small muted" data-i18n="Subscriptions (uses your existing login, no API key)">Subscriptions (uses your existing login, no API key)</div>
      ${o.subscriptions.map(x => radio(x.id, `<span class="grow"><b>${esc(x.name)}</b> <span class="small muted">${esc(x.plan)}</span>${x.hint ? `<div class="small muted">${esc(x.hint)}</div>` : ''}</span>${status(x.status)}`, !x.installed)).join('')}</div>
    <div class="mon-group"><div class="small muted" data-i18n="API keys you've saved">API keys you've saved</div>
      ${o.keys.length ? o.keys.map(g => g.keys.map(k => radio(k.id, `<span class="grow"><b>${esc(g.providerName)}</b> · ${esc(k.name)} <span class="mono small muted">${esc(k.masked)}</span>${k.notes ? `<div class="small muted notes-snip" title="${esc(k.notes)}">${esc(noteSnippet(k.notes))}</div>` : ''}</span>${badge(k.state, k.id)}`)).join('')).join('')
        : '<div class="small muted">No chain-ready keys yet. <button class="btn sm" data-act="add" data-i18n="Add a key">Add a key</button></div>'}</div>
    <div class="row" data-style="margin-top:10px"><label for="monModel" class="small muted" data-style="margin:0" data-i18n="Model">Model</label>
      <input type="text" id="monModel" list="monModels" value="${esc(o.choice.model || '')}" placeholder="${esc(cur?.defaultModel ? `default: ${cur.defaultModel}` : 'default (the agent picks)')}" data-style="max-width:280px">
      <datalist id="monModels">${models.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
      <span class="small muted" data-i18n="Optional. Leave blank for the default.">Optional. Leave blank for the default.</span></div>`;
}

// ---- Appearance: themes with live preview cards, accent, text size, effects, roundness
const THEME_INFO = [
  ['system', 'System default', 'Follows system light or dark'], ['dark', 'Dark', 'Deep-space violet'], ['light', 'Light', 'Soft white and violet'],
  ['dark-red', 'Dark & Red', 'Black with crimson, red sidebar'], ['modern-galaxy', 'Modern Galaxy', 'Parchment pages, purple-galaxy nav'],
  ['pro-terminal', 'Pro Terminal', 'Terminal “Pro” style: dark gray, mono'], ['colorblind', 'Colorblind', 'Okabe-Ito colors + shapes'],
  ['cotton-candy', 'Cotton Candy', 'Pink and lilac with royal blue and yellow'],
  ['lagoon', 'Lagoon', 'Deep teal with turquoise'],
  ['matcha', 'Matcha', 'Forest green, sage and ivory'],
  ['blue-hour', 'Blue Hour', 'Midnight navy, white and warm yellow'],
  ['daybreak', 'Daybreak', 'Cream with brick red and mint'],
  ['graphite', 'Graphite', 'Woven carbon fiber and violet'],
  ['onyx', 'Onyx', 'Warm charcoal, ivory and brushed copper'],
  ['california-coast', 'California Coast', 'Sunlit sandstone, Pacific teal and golden poppy']];
// Previews are real full-window screenshots of each theme (fake demo keys), bundled in assets/themes/.
function themeShot(id) {
  if (id === 'system') return `<div class="tp-shot tp-shot-split"><img src="assets/themes/system-light.jpg" alt="" decoding="async"><img src="assets/themes/system-dark.jpg" alt="" decoding="async"></div>`;
  return `<div class="tp-shot"><img src="assets/themes/${id}.jpg" alt="" decoding="async"></div>`;
}
function themeMock(id) {
  return `<div class="tp" data-theme="${id}" data-tp="${id}">
    <div class="tp-side"><i class="on"></i><i></i><i></i><i></i></div>
    <div class="tp-main">
      <div class="tp-title">Vault</div>
      <div class="tp-muted">Sample text · <span class="mono">gsk_…1234</span></div>
      <div class="tp-row"><span class="btn tone tone-ok">✓ Check</span><span class="btn tone tone-warn">Import</span><span class="btn tone tone-info">Paste</span><span class="btn primary">+ Add</span><span class="btn tone tone-bad" data-i18n="Lock">Lock</span></div>
      <div class="tp-row"><span class="stat stat-valid"><b class="s-valid">3</b><span class="l">valid</span></span><span class="stat stat-invalid"><b class="s-invalid">1</b><span class="l">invalid</span></span><span class="stat stat-rate_limited"><b class="s-rate_limited">1</b><span class="l">limited</span></span></div>
      <div class="tp-surf"><span class="grow">Groq main</span><span class="badge s-valid">Valid</span><span class="badge s-no_credits">No credits</span></div>
    </div></div>`;
}
function appearancePanel() {
  const a = window.IKTheme.current();
  const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-act="appSet" data-key="${key}" data-val="${v}" aria-pressed="${String(a[key]) === v}" data-i18n="${l}">${l}</button>`).join('')}</div>`;
  return `${secH('appearance', 'Appearance')}
    <p class="small muted" data-i18n="Pick a theme. Each preview is a full-window screenshot of the app in that theme. Text size and corners below apply on top of any theme. Use the arrow keys to move between themes.">Pick a theme. Each preview is a full-window screenshot of the app in that theme. Text size and corners below apply on top of any theme. Use the arrow keys to move between themes.</p>
    <div class="theme-grid" role="radiogroup" data-i18n-label="Theme" aria-label="Theme">${THEME_INFO.map(([id, name, note]) => `
      <button type="button" class="theme-card" role="radio" aria-checked="${a.theme === id}" tabindex="${a.theme === id ? 0 : -1}" data-act="appTheme" data-theme-id="${id}" aria-label="${esc(name)} theme">
        ${themeShot(id)}
        <div class="theme-name">${esc(name)}</div><div class="theme-note">${esc(note)}</div></button>`).join('')}</div>
    <div class="kv">
      <div class="muted small" data-i18n="Text size">Text size</div><div>${seg('fontSize', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']])}</div>
      <div class="muted small" data-i18n="Corners">Corners</div><div>${seg('radius', [['sharp', 'Sharp'], ['normal', 'Normal'], ['round', 'Round']])}</div>
      <div class="muted small" data-i18n="Background effects">Background effects</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="appEffects" ${a.effects ? 'checked' : ''}> <span data-i18n="Starfield, glows and blur (turn off for a calmer, faster look)">Starfield, glows and blur (turn off for a calmer, faster look)</span></label></div>
    </div>`;
}
function decoratePreviews() {
  const a = window.IKTheme.current();
  document.querySelectorAll('[data-tp]').forEach(el => window.IKTheme.decorate(el, el.dataset.tp, a));
}
async function setAppearance(patch) {
  const next = await safely(() => call('appearance:set', patch)); if (!next) return;
  window.IKTheme.apply(next);
  const el = $('#appearancePanel'); if (el) { const focused = document.activeElement?.dataset?.themeId; el.innerHTML = appearancePanel(); decoratePreviews(); if (focused) el.querySelector(`[data-theme-id="${focused}"]`)?.focus(); }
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
  const card = e.target.closest?.('.theme-card'); if (!card) return;
  const cards = [...document.querySelectorAll('.theme-card')]; const i = cards.indexOf(card);
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (step) { e.preventDefault(); const n = cards[(i + step + cards.length) % cards.length]; setAppearance({ theme: n.dataset.themeId }); }
});
window.IKTheme.onChange(() => decoratePreviews());

// ---- small windows: Menu opens the one #nav as a drawer. Mid-width windows: the icon rail names each icon on hover or focus.
const stripMq = window.matchMedia('(max-width: 719px)');
const railMq = window.matchMedia('(min-width: 720px) and (max-width: 959px)');
function openNavDrawer() {
  if (!state || state.locked || state.sealed || !stripMq.matches) return;
  closePalette();
  const side = document.querySelector('.sidebar');
  document.documentElement.style.setProperty('--strip-bottom', `${Math.round(side.getBoundingClientRect().bottom)}px`);
  side.classList.add('nav-open');
  $('#navScrim').hidden = false;
  $('#navMenuBtn').setAttribute('aria-expanded', 'true');
  ($('#nav button.active') || $('#nav button'))?.focus();
}
function closeNavDrawer({ restoreFocus = false, toMain = false } = {}) {
  const side = document.querySelector('.sidebar');
  if (!side?.classList.contains('nav-open')) return;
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
  try { storageList = await call('storage:list'); } catch {}
  try { window.IKTheme.apply(await call('appearance:get')); } catch {}
  await refresh();
})();
