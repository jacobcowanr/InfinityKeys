// InfinityKeys remote dashboard (phone). Talks only to /ui/api/* on the same origin.
const $ = (s) => document.querySelector(s);
const main = $('#main');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let state = null; let tab = 'health'; let scan = null;
const LABEL = { valid: 'Valid', invalid: 'Invalid', rate_limited: 'Rate-limited', no_credits: 'No credits', error: 'Error', unchecked: 'Unchecked' };
// Same rule as the desktop vault: drop a catalog suffix, and don't repeat a provider the name already states.
const keyProvider = (keyName, providerName) => {
  const s = String(providerName || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const n = String(keyName || '').trim().toLowerCase();
  const sl = s.toLowerCase();
  if (!s || n === sl || n.startsWith(`${sl} `) || n.startsWith(`${sl}(`)) return '';
  return s;
};

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
async function api(path, body) {
  const r = await fetch(`/ui/api/${path}`, body === undefined ? { credentials: 'same-origin' }
    : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-IK-UI': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login' && path !== 'reveal-access-key') { state = null; renderLogin(); throw new Error('Log in again'); }
  if (r.status === 423 && path !== 'login') { state = null; renderLogin(j.error); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

function renderLogin(msg = '') {
  $('#tabs').hidden = true; $('#logout').hidden = true; $('#gw').textContent = 'locked';
  main.innerHTML = `<form class="card login" id="loginForm"><h2>Unlock</h2><p class="muted small">Enter the remote passcode you set in InfinityKeys → Universal Key → Remote access.</p>
    <input type="password" id="pass" autocomplete="current-password" placeholder="Passcode" required>
    <p class="small s-invalid">${esc(msg)}</p><button class="primary w100">Unlock</button></form>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('login', { passcode: $('#pass').value }); await load(); } catch (err) { renderLogin(err.message); }
  };
}

async function load() { state = await api('state'); if (state.appearance && window.IKTheme) window.IKTheme.apply(state.appearance); render(); }

function render() {
  if (!state) return renderLogin();
  $('#tabs').hidden = false; $('#logout').hidden = false;
  $('#gw').textContent = state.gateway.running ? `gateway :${state.gateway.port}` : 'gateway off';
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  main.innerHTML = VIEWS[tab]();
}

const VIEWS = {
  health() {
    const c = state.health.counts || {};
    return `<div class="card stats">${[['total', 'Keys'], ['valid', 'Valid'], ['invalid', 'Invalid'], ['no_credits', 'No credits'], ['rate_limited', 'Limited'], ['unchecked', 'Unchecked']]
      .map(([k, l]) => `<div class="stat"><div class="n s-${k}">${c[k] ?? 0}</div><div class="small muted">${l}</div></div>`).join('')}</div>
      <div class="row mb"><button class="primary grow" data-act="checkAll">Run health check</button></div>
      ${state.health.brokenKeys?.length ? `<div class="card"><h3>Keys to swap</h3>${state.health.brokenKeys.map(b => `<div class="row my"><div class="grow"><b>${esc(b.name)}</b>
        <div class="small s-${esc(b.state)}">${esc(LABEL[b.state] || b.state)} · ${esc(b.message || '')}</div></div>
        ${b.keyPageUrl ? `<a class="btn small" href="${esc(b.keyPageUrl)}" target="_blank" rel="noopener">Key page ↗</a>` : ''}</div>`).join('')}
        <p class="small muted">Swap the key itself in the desktop app.</p></div>` : ''}
      <div class="card"><h3>All keys</h3>${state.keys.length ? state.keys.map(k => `<div class="row my"><div class="grow"><b>${esc(k.name)}</b>
        <div class="small muted">${keyProvider(k.name, k.providerName) ? `${esc(keyProvider(k.name, k.providerName))} · ` : ''}<span class="mono">${esc(k.masked)}</span></div>
        <div class="small s-${esc(k.status?.state)}">${esc(LABEL[k.status?.state] || k.status?.state)}</div></div>
        <button class="ghost" data-act="check" data-id="${esc(k.id)}">Check</button></div>`).join('') : '<p class="muted">No keys yet.</p>'}</div>`;
  },
  chain() {
    const opts = state.chainOptions || [];
    const n = state.chain.length;
    return `<div class="card"><h3>Fallback chain</h3><p class="small muted">Tried in order. A key that is out of credits, rate-limited or down passes the request to the next one, even on another provider.</p>
      ${n ? state.chain.map((c, i) => `<div class="row my"><div class="grow"><b>${i + 1}. ${esc(c.name)}</b>
        <div class="small muted">${keyProvider(c.name, c.providerName || c.provider) ? `${esc(keyProvider(c.name, c.providerName || c.provider))} · ` : ''}<span class="s-${esc(c.state)}">${esc(LABEL[c.state] || c.state)}</span></div></div>
        <button class="ghost" data-act="chainMove" data-move="up" data-id="${esc(c.keyId)}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
        <button class="ghost" data-act="chainMove" data-move="down" data-id="${esc(c.keyId)}" ${i === n - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        <button class="ghost" data-act="chainRemove" data-id="${esc(c.keyId)}" aria-label="Remove">✕</button></div>`).join('') : '<p class="muted">The chain is empty.</p>'}</div>
      <div class="card"><h3>Add from saved keys</h3>
      ${opts.length ? opts.map(g => { const free = g.keys.filter(k => !k.inChain); return `<div class="mt"><div class="row"><b class="grow">${esc(g.providerName)}</b>
          ${free.length > 1 ? `<button class="ghost" data-act="chainAddAll" data-ids="${esc(free.map(k => k.id).join(','))}">Add all ${free.length}</button>` : ''}</div>
        ${g.keys.map(k => `<div class="row my"><div class="grow">${esc(k.name)} <span class="mono small muted">${esc(k.masked)}</span>
          <div class="small s-${esc(k.state)}">${esc(LABEL[k.state] || k.state)}</div></div>
          ${k.inChain ? `<span class="small muted">#${k.chainPosition}</span>` : `<button class="ghost" data-act="chainAdd" data-id="${esc(k.id)}">Add</button>`}</div>`).join('')}</div>`; }).join('')
      : '<p class="muted">No saved keys can go in the chain yet. Use Paste keys, or add a key in the Mac app.</p>'}
      <div class="row mt"><button class="ghost grow" data-tab="paste">Paste keys</button></div></div>`;
  },
  paste() {
    const rows = scan?.candidates?.filter(c => !c.skipped) || [];
    return `<div class="card"><h3>Paste keys</h3><p class="small muted">Paste NAME=value lines, JSON or bare keys. Nothing is saved until you tap Import. The text is cleared after scanning.</p>
      <textarea id="pasteBox" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="GROQ_API_KEY=gsk_…"></textarea>
      <div class="row mt"><button class="primary grow" data-act="scan">Find keys</button></div></div>
      ${scan ? `<div class="card"><h3>${rows.length} found</h3>${rows.map(c => `<label class="check"><input type="checkbox" data-pick="${c.id}" ${c.selected ? 'checked' : ''}>
        <span class="grow"><b>${esc(c.name)}</b><br><span class="small muted">${c.kind === 'cloud' ? 'Cloud credential · ' + esc(Object.keys(c.fields || {}).join(', ')) : `<span class="mono">${esc(c.masked)}</span>`}${c.duplicateOf ? ` · already stored as ${esc(c.duplicateOf)}` : ''}</span></span></label>`).join('')}
        ${rows.length ? `<label class="check"><input type="checkbox" id="pasteChain" checked> Add chain-ready keys to the chain</label><button class="primary w100" data-act="commit">Import selected</button>` : ''}</div>` : ''}`;
  },
  agents() {
    return `<div class="card"><h3>Connect an agent</h3><p class="small muted">Base URL: <span class="mono">${esc(state.gateway.baseUrl)}/v1</span>. These use your ${esc(state.keyKind)} (shown masked).</p>
      <div class="row"><input type="password" id="rePass" placeholder="Passcode to copy the key" autocomplete="current-password"><button data-act="copyKey">Copy ${esc(state.keyKind)}</button></div></div>
      ${state.agents.map(a => `<div class="card"><b>${esc(a.name)}</b><div class="small muted">${esc(a.where)}</div><pre>${esc(a.text)}</pre>${a.note ? `<div class="small muted">${esc(a.note)}</div>` : ''}</div>`).join('')}`;
  },
  log() {
    return `<div class="card"><h3>Gateway activity</h3>${state.log.length ? state.log.map(e => `<div class="small my"><span class="muted">${esc(new Date(e.at).toLocaleTimeString())}</span>
      <b>${esc(e.type)}</b> ${esc(e.key || '')} ${e.attempts ? `<span class="muted">after ${e.attempts} failed</span>` : ''} <span class="mono muted">${esc(e.path || '')}</span></div>`).join('') : '<p class="muted">No requests yet.</p>'}</div>`;
  }
};

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; return render(); }
  const b = e.target.closest('[data-act]'); if (!b) return;
  try {
    switch (b.dataset.act) {
      case 'chainAdd': await api('chain', { keyIds: [b.dataset.id] }); toast('Added to chain'); return load();
      case 'chainAddAll': await api('chain', { keyIds: b.dataset.ids.split(',') }); toast('Added to chain'); return load();
      case 'chainRemove': await api('chain', { keyId: b.dataset.id, inChain: false }); toast('Removed from chain'); return load();
      case 'chainMove': await api('chain', { keyId: b.dataset.id, move: b.dataset.move }); return load();
      case 'checkAll': b.disabled = true; b.textContent = 'Checking…'; await api('check', {}); toast('All keys checked'); return load();
      case 'check': b.disabled = true; await api('check', { id: b.dataset.id }); return load();
      case 'scan': {
        const box = $('#pasteBox'); const text = box.value; box.value = '';
        scan = await api('paste/scan', { text }); return render();
      }
      case 'commit': {
        const ids = [...document.querySelectorAll('[data-pick]')].filter(x => x.checked).map(x => Number(x.dataset.pick));
        const r = await api('paste/commit', { scanId: scan.scanId, ids, addToChain: $('#pasteChain')?.checked });
        scan = null; toast(`Imported ${r.added}${r.errors.length ? `, ${r.errors.length} skipped` : ''}`); tab = 'health'; return load();
      }
      case 'copyKey': {
        const r = await api('reveal-access-key', { passcode: $('#rePass').value, which: state.keyKind.startsWith('universal') ? 'universal' : 'network' });
        $('#rePass').value = '';
        await navigator.clipboard.writeText(r.key).then(() => toast('Copied'), () => toast('Clipboard blocked by the browser'));
        return;
      }
    }
  } catch (err) { toast(err.message); b.disabled = false; }
});
$('#logout').onclick = async () => { await api('logout', {}).catch(() => {}); state = null; renderLogin(); };
load().catch(() => renderLogin());
setInterval(() => { if (state && document.visibilityState === 'visible' && tab !== 'paste') load().catch(() => {}); }, 20_000);
