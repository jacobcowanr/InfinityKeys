// Remote connections: the window that asks whether an app may connect, and the panel in Tools & Permissions that lists them.
// The names and addresses come from the app that asks, so they are only ever shown as text.
const STATUS = {
  connecting: 'Connecting to the relay…',
  online: 'Ready. The apps below can ask this computer.',
  waiting: 'Can’t reach the relay. InfinityKeys keeps trying.',
  unlinked: 'This computer is no longer linked. Remove these connections, then connect again.',
  off: 'Off. Connected apps get no answer.'
};
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (slot, k) => (k in values ? values[k] : slot));
const fours = code => code.match(/.{1,4}/g).join('-');

/** request: what the relay says about it, with the open profile's name, whether connections are switched off and
 *  whether view-only calls are still answered while locked. Whether the address is this computer is worked out here
 *  from the address itself: the relay's word for it is not trusted. */
export function linkDialog({ clientName, redirectHost, mayManage, profile, turnsOn, lockedAnswers }, { tr, esc }) {
  const choice = (value, label, note) => `<label class="remote-choice"><input type="radio" name="access" value="${value}" ${value === 'view' ? 'checked' : ''}><span><b>${esc(tr(label))}</b><span class="small muted">${esc(tr(note))}</span></span></label>`;
  return `<h2 class="steel-plate" id="remoteTitle">${esc(fill(tr('Connect “{name}” to InfinityKeys?'), { name: clientName }))}</h2>
    <dl class="remote-facts">
      <div><dt>${esc(tr('Access goes to'))}</dt><dd>${HERE.test(redirectHost) ? `<b>${esc(tr('An app on this computer'))}</b><span class="small muted">${esc(redirectHost)}</span>` : `<b>${esc(redirectHost)}</b>`}</dd></div>
      <div><dt>${esc(tr('Name'))}</dt><dd>${esc(clientName)}<span class="small muted">${esc(tr('The app chose this name. InfinityKeys can’t check it.'))}</span></dd></div>
      <div><dt>${esc(tr('Profile'))}</dt><dd>${esc(profile)}</dd></div>
    </dl>
    <p>${esc(tr('Connect only if you just started this yourself. If someone sent you here, choose Cancel.'))}</p>
    ${lockedAnswers ? `<p class="small muted">${esc(tr('View-only calls are still answered while InfinityKeys is locked. This app can then see key names, health and usage. Changes always wait until you unlock.'))}</p>` : ''}
    <fieldset class="remote-choices"><legend>${esc(tr('What it may do'))}</legend>
      ${choice('view', 'View only', 'See key names, health, usage and reminders.')}
      ${mayManage ? choice('manage', 'View and ask', 'Also run key checks and ask to change your fallback chain. You approve each change here.') : ''}</fieldset>
    <p class="remote-never">${esc(tr('It can never read your keys.'))}</p>
    ${turnsOn ? `<p class="small muted">${esc(tr('Remote connections are off. Connecting turns them on again, also for the apps you connected before.'))}</p>` : ''}
    <p class="remote-error" role="alert" hidden></p>
    <div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr('Cancel'))}</button><button type="button" class="btn primary" data-remote="connect">${esc(tr('Connect'))}</button></div>`;
}

const plate = (title, { tr, esc }) => `<h2 class="steel-plate" id="remoteTitle" tabindex="-1">${esc(tr(title))}</h2>`;
const close = ({ tr, esc }) => `<div class="foot"><button class="btn" value="cancel" formnovalidate>${esc(tr('Close'))}</button></div>`;

/** Shown once the person said yes. The browser carries on by itself; the code is for when it doesn't. */
const approvedDialog = (code, ctx) => `${plate('Approved. Continue in your browser.', ctx)}
    <div data-remote-done><p>${ctx.esc(ctx.tr('You can close this window.'))}</p>
    <details><summary>${ctx.esc(ctx.tr('Browser didn’t continue?'))}</summary><p>${ctx.esc(ctx.tr('Type this only into the page where you started. If someone sent you a link, or asks for this code, don’t share it.'))}</p><p class="remote-code">${ctx.esc(fours(code))}</p></details></div>${close(ctx)}`;

export function remotePanel({ on, viewWhileLocked, connections, status, lost }, { tr, esc, ago }) {
  const state = on && status !== 'off' ? status : 'off';
  const check = (id, checked, label, note) => `<div class="ws-perm"><div><label for="${id}">${esc(tr(label))}</label><p class="small muted">${esc(tr(note))}</p></div><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}></div>`;
  const row = c => {
    const used = lost.includes(c.id) ? tr('No longer linked. Remove it, then connect again.') : !c.linked ? tr('Not finished in the browser yet.')
      : c.lastUsedAt ? fill(tr('Last used: {when}'), { when: ago(c.lastUsedAt) }) : tr('Not used yet');
    return `<div class="ws-perm"><div><b>${esc(c.name)}</b><span class="pill">${esc(tr(c.access === 'manage' ? 'View and ask' : 'View only'))}</span>
      <p class="small muted">${esc(HERE.test(c.redirectHost) ? tr('An app on this computer') : c.redirectHost)}</p><p class="small muted">${esc(used)}</p></div>
      <button type="button" class="btn sm" data-remote="remove" data-id="${esc(c.id)}" aria-label="${esc(fill(tr('Remove {name}'), { name: c.name }))}">${esc(tr('Remove'))}</button></div>`;
  };
  return `<h2 class="steel-plate" id="remotePanelTitle">${esc(tr('Remote connections'))}</h2>
    <p>${esc(tr('Let an agent on another service see this computer’s key health and usage.'))}</p>
    <p class="small muted">${esc(tr('Key names, health and usage pass through the InfinityKeys relay to the agent you connected. The relay and the agent never get your keys.'))}</p>
    ${connections.length ? `<p class="remote-status" role="status">${esc(tr(STATUS[state] || STATUS.off))}</p>
    <div class="ws-perms">${connections.map(row).join('')}
      ${check('remoteOn', on, 'Answer connected apps', 'Turn this off to stop every one at once. They stay in this list.')}
      ${check('remoteLocked', viewWhileLocked, 'Answer view-only calls while locked', 'Changes and key checks always wait until you unlock.')}</div>`
    : `<p class="remote-status">${esc(tr('Nothing is connected. Start from Composio, Claude or another app that supports remote MCP.'))}</p>`}
    <div class="row remote-foot"><button type="button" class="btn" data-remote="code">${esc(tr('Enter a request code'))}</button>
      ${connections.length > 1 ? `<button type="button" class="btn" data-remote="removeAll">${esc(tr('Remove all'))}</button>` : ''}</div>`;
}

/** ctx: { tr, esc, call, toast, confirm, askText, ago, open(): unlocked }. Everything the page does with remote connections. */
export function createRemoteConnections(ctx) {
  const { tr, esc, call } = ctx;
  let data = null, dialog = null, turn = 0;

  const html = () => (data ? remotePanel(data, ctx) : `<h2 class="steel-plate" id="remotePanelTitle">${esc(tr('Remote connections'))}</h2><p class="muted">${esc(tr('Loading…'))}</p>`);
  function draw() {
    const el = document.querySelector('#remotePanel'); if (!el) return;
    const f = el.contains(document.activeElement) ? document.activeElement : null;
    const again = f && (f.id ? `#${f.id}` : f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : f.dataset.remote ? `[data-remote="${f.dataset.remote}"]` : '');
    el.innerHTML = html();
    if (again) (el.querySelector(again) || el.querySelector('[data-remote="code"]'))?.focus({ preventScroll: true });
  }

  /** The newest answer wins, and one that comes back after a lock is thrown away. */
  async function load() {
    if (!ctx.open()) return;
    const mine = ++turn, next = await call('remote:get').catch(() => null);
    if (mine !== turn || !next || !ctx.open()) return;
    data = next; draw(); showPending();
  }
  /** A request never pushes another window aside: it comes when that one is closed. */
  function showPending() { if (data?.pending && ctx.open() && !document.querySelector('dialog[open]')) { const id = data.pending; data.pending = null; ask(id); } }

  async function ask(typed) {
    const d = dialog = document.createElement('dialog'), form = document.createElement('form');
    d.className = 'remote-dialog steel'; d.setAttribute('aria-labelledby', 'remoteTitle'); form.method = 'dialog'; d.append(form);
    const say = (title, text) => { form.innerHTML = `${plate(title, ctx)}<p ${text ? 'class="remote-error" role="alert"' : ''}>${esc(tr(text || 'Loading…'))}</p>${close(ctx)}`; };
    say('Connection request');
    let approved = false;
    d.addEventListener('close', () => { d.remove(); if (dialog === d) dialog = null; if (!approved && ctx.open()) call('remote:cancel').catch(() => {}); load(); });
    document.body.append(d); d.showModal();
    let request;
    try { request = await call('remote:lookup', typed); } catch (e) { if (d.open) say('Connection request', e.message); return; }
    if (!d.open) return;
    form.innerHTML = linkDialog({ ...request, profile: data?.profile || '', turnsOn: !!data && !data.on && data.connections.length > 0, lockedAnswers: !!data?.viewWhileLocked }, ctx);
    form.querySelector('[name="access"]').focus();
    const button = form.querySelector('[data-remote="connect"]'), error = form.querySelector('.remote-error'), parts = form.querySelectorAll('[name="access"], [data-remote="connect"]');
    button.addEventListener('click', async () => {
      const access = form.querySelector('[name="access"]:checked').value;
      parts.forEach(x => { x.disabled = true; }); error.hidden = true; button.textContent = tr('Connecting…');
      try {
        const { finishCode } = await call('remote:approve', { requestId: request.requestId, access });
        approved = true; if (!d.open) return;
        form.innerHTML = approvedDialog(finishCode, ctx); form.querySelector('h2').focus();
      } catch (e) {
        if (!d.open) return;
        parts.forEach(x => { x.disabled = false; }); button.textContent = tr('Connect'); button.focus();
        if (e.message !== 'Cancelled') { error.textContent = tr(e.message); error.hidden = false; }
      }
    });
  }

  const change = async (...args) => { try { await call(...args); } catch (e) { if (e.message !== 'Cancelled') ctx.toast(e.message); } await load(); };
  document.addEventListener('click', async e => {
    const b = e.target.closest?.('#remotePanel [data-remote]'); if (!b) return;
    if (b.dataset.remote === 'code') {
      const typed = await ctx.askText({ title: 'Enter a request code', body: esc(tr('It is on the page that asked you to open InfinityKeys.')), placeholder: 'Request code', okLabel: 'Continue' });
      if (typed && ctx.open()) ask(typed.text);
    } else if (b.dataset.remote === 'remove') {
      const c = data.connections.find(x => x.id === b.dataset.id); if (!c) return;
      if (await ctx.confirm({ title: fill(tr('Remove {name}?'), { name: c.name }), body: esc(tr('It can no longer see anything here. To use it again, connect it again.')), confirmLabel: 'Remove' })) change('remote:remove', c.id);
    } else if (await ctx.confirm({ title: 'Remove every remote connection?', body: esc(tr('None of these apps can see anything here any more. To use one again, connect it again.')), confirmLabel: 'Remove all' })) change('remote:removeAll');
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'remoteOn') change('remote:set', { on: e.target.checked });
    if (e.target.id === 'remoteLocked') change('remote:set', { viewWhileLocked: e.target.checked });
  });
  document.addEventListener('close', () => setTimeout(showPending), true);   // any other window closed

  return { html, load, reset() { turn++; data = null; } };
}
