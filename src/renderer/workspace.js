// Agent Workspace: the built-in chat, its permissions, and the advanced settings. Everything shown comes from the main
// process ('agentws:*'); this page never holds a key, and model output only reaches it through markdown.js.
import { markdown } from './markdown.js';
import { durationText } from './response-performance.js';

export const GOALS = [
  ['auto', 'Auto', 'Follows your Universal Key order.'],
  ['balanced', 'Balanced', 'Working keys first, spread across providers.'],
  ['best', 'Best', 'Strongest model first.'],
  ['fast', 'Fastest', 'Quickest response first.'],
  ['cheap', 'Cheapest', 'Free first, then lowest price.'],
];
/** Kept out of GOALS: it never mixes with the Universal Key's models. */
export const LOCAL = ['local', 'Local / Uncensored', 'First one that answers, in your order.'];
export const LOCAL_USE = 'Only the models in your ik:uncensored list that run on this computer. If they fail you get an error, never a cloud model.';
export const PERMISSIONS = [
  ['read', 'Read project files', 'Only inside the folder you open for a conversation.', ['off', 'ask', 'allow']],
  ['write', 'Change project files', 'You see the change before it is made.', ['off', 'ask', 'allow']],
  ['run', 'Run commands', 'You see each command first. It runs confined to the project folder.', ['off', 'ask']],
  ['network', 'Internet for commands', 'Lets approved commands reach the internet.', ['off', 'on']],
];
export const CHOICES = { off: 'Off', ask: 'Ask every time', allow: 'Allow without asking', on: 'On' };
export const NOTES = {
  'history-trimmed': 'This chat is longer than the local model can read, so its oldest messages were left out.',
  'no-tools': 'This model can’t use tools, so it answered without your files.',
  'images-left-out': 'This model can’t see pictures, so earlier ones were left out.',
  'engine-fallback': 'The chosen agent engine wasn’t ready, so InfinityKeys’ own agent answered.',
};
export const ASKS = { read: 'The agent wants to read', write: 'The agent wants to change', run: 'The agent wants to run a command' };
export const ENGINE_STATES = { ready: 'Ready', missing: 'Not installed', unsupported: 'Not available on this computer', unknown: 'Not checked' };
export const ENGINE_CODES = {
  'no-program': 'Its program was not found on this computer.', 'no-node': 'It needs a newer Node.js than the one found.',
  'no-sandbox': 'It can’t be confined on this computer, so InfinityKeys doesn’t start it.', untested: 'This version has not been tested with InfinityKeys.',
};
const PLAN_USE = 'Chats with a ChatGPT model use your ChatGPT plan. You can manage usage in ChatGPT settings.', USAGE = 'https://chatgpt.com/settings/usage';
const ICON = {
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2zM8 9h8m-8 4h5',
  plus: 'M12 5v14M5 12h14', send: 'M12 19V5M6 11l6-6 6 6', stop: 'M7 7h10v10H7z', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  clip: 'm20 11-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a2 2 0 0 1-3-3L14 7', chats: 'M4 6h16M4 12h16M4 18h10', down: 'm6 9 6 6 6-6', x: 'M6 6l12 12M18 6 6 18',
  edit: 'M4 20h4L19 9l-4-4L4 16z', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', shield: 'M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z',
};
const icon = (name, size = 16) => `<svg class="btn-ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;
const $ = (s, el = document) => el.querySelector(s);

/** ctx: { tr, esc, call, safely, toast, confirm, askText, ago, money, ikMark, render, active() } */
export function createWorkspace(ctx) {
  const { tr, esc, call, toast, money, ago } = ctx;
  const fill = (text, values) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);
  const act = fn => ctx.safely(fn).catch(() => undefined);   // the message is on screen already
  let s, epoch = 0, tab = 'chat', focusChat = false;
  const fresh = () => ({ state: null, loadError: false, chats: [], open: null, draft: '', files: [], folder: null, pick: null, live: null, sending: false, picker: false, more: null, query: '', gpt: null, side: false, projectOpen: null, catalog: null, prices: null, priceQuery: '', checked: false, busy: '', stick: true });
  s = fresh();
  const current = () => s.open?.id || null;
  const folder = () => s.open ? s.open.folder : s.folder;
  const starting = () => !current() && !liveHere() && !s.sending && !folder();
  const pick = (st = s.state) => s.pick || st?.pick || { mode: 'auto' };
  const onPlan = () => pick().mode === 'plan', onLocal = () => pick().mode === 'local', locals = (st = s.state) => st?.local || [];
  const gpt = (st = s.state) => st?.chatgpt || { accounts: [], connecting: false }, account = st => gpt(st).accounts.find(a => a.active);
  const running = () => s.sending || !!s.live;
  function blocked(st = s.state) {
    if (!st) return 'loading';
    const p = pick(st), shut = ['revoked', 'expired'].includes(st.access.state);
    if (p.mode === 'plan') { const a = account(st); return shut ? 'revoked' : a?.id === p.accountId && a.state === 'connected' ? '' : 'chatgpt'; }   // needs no key and no gateway
    if (p.mode === 'local' && !locals(st).length) return 'no-local';
    return p.mode !== 'local' && !st.models.length ? 'no-key' : shut ? 'revoked' : !st.gateway ? 'gateway' : '';
  }
  const liveHere = () => s.live && (s.live.chatId === current() || (!s.live.chatId && s.live.from === current()));
  const btn = (action, name, label, extra = '') => `<button type="button" class="btn sm" data-ws="${action}" ${extra}>${icon(name)}<span>${esc(label)}</span></button>`;
  const iconBtn = (action, name, label, extra = '') => `<button type="button" class="ws-icon" data-ws="${action}" title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon(name)}</button>`;
  const base = p => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
  const pickLabel = () => { const p = pick(); return p.mode === 'model' || p.mode === 'plan' || (p.mode === 'local' && p.model) ? p.model : tr([...GOALS, LOCAL].find(g => g[0] === p.mode)?.[1] || 'Auto'); };

  // ---------------------------------------------------------------- page
  function html({ tools, external }) {
    const tabs = [['chat', tr('Chat'), 'chat'], ['tools', tr('Tools & Permissions'), 'shield'], ['advanced', tr('Advanced'), 'settings']];
    return `<div class="head ws-head"><h1>${esc(tr('Agent Workspace'))}</h1>
      ${tab === 'chat' ? `<div id="wsNewSlot"><button type="button" class="btn primary ws-new" data-ws="new">${icon('plus')}${esc(tr('New chat'))}</button></div>` : ''}
      <div class="ws-tabs" role="tablist" aria-label="${esc(tr('Agent Workspace sections'))}">${tabs.map(([id, label, glyph]) => `<button type="button" role="tab" data-ws="tab" data-tab="${id}" aria-selected="${tab === id}">${icon(glyph)}${esc(label)}</button>`).join('')}</div></div>
      <div id="wsLoadError" role="alert">${loadError()}</div>
      ${tab === 'chat' ? chatShell() : tab === 'tools' ? `<div id="wsTools">${toolsPanel()}</div><h2 class="ws-section">${esc(tr('Tools for other agents (MCP)'))}</h2>${tools}`
        : `<div id="wsAdvanced">${advancedPanels()}</div><h2 class="ws-section">${esc(tr('External agents'))}</h2><p class="small muted ws-lead">${esc(tr('Optional. Connect Hermes, OpenCode, Claude Code or another client to the same Universal Key.'))}</p>${external}`}`;
  }
  const loadError = () => s.loadError ? `<div class="row warnline">${esc(tr('Could not load this. Try again.'))}<button type="button" class="btn sm" data-ws="reloadWorkspace">${esc(tr('Retry'))}</button></div>` : '';
  const chatShell = () => `<div class="ws-chat" id="wsChat">
      <aside class="ws-side" id="wsHistory" aria-label="${esc(tr('Conversations'))}">
        <div class="ws-side-head"><h2>${esc(tr('Conversations'))}</h2>${iconBtn('side', 'x', tr('Close'), 'id="wsHistoryClose"')}</div>
        <div id="wsChats">${chatList()}</div>
      </aside>
      <section class="ws-main" aria-label="${esc(tr('Conversation'))}">
        <header class="ws-top" id="wsTop">${topBar()}</header>
        <div class="ws-log" id="wsLog" tabindex="0" role="region" aria-label="${esc(tr('Messages'))}">${log()}</div>
        <div id="wsAsks" aria-live="assertive">${asks()}</div>
        <form class="ws-compose" id="wsForm">
          <div id="wsFiles" class="ws-files">${fileChips()}</div>
          <label class="sr-only" for="wsText">${esc(tr('Message'))}</label>
          <textarea id="wsText" rows="1" maxlength="200000" placeholder="${esc(tr('Message the agent'))}" ${blocked() ? 'disabled' : ''}>${esc(s.draft)}</textarea>
          <div class="ws-bar" id="wsBar">${bar()}</div>
          <div id="wsPickerBox">${picker()}</div>
        </form>
        <div id="wsRecent">${recent()}</div>
        <p class="sr-only" id="wsSay" role="status"></p>
      </section>
      <aside id="wsProject" aria-label="${esc(tr('Project folder'))}">${projectPanel()}</aside>
    </div>`;
  const chatList = () => (s.chats.length ? `<ul>${s.chats.map(c => `<li class="ws-chat-item ${c.id === current() ? 'on' : ''}"><button type="button" data-ws="open" data-id="${esc(c.id)}" ${c.id === current() ? 'aria-current="true"' : ''}><b>${esc(c.title)}</b><span>${s.live?.chatId === c.id ? esc(tr('Answering…')) : esc(ago(new Date(c.updated).toISOString()))}</span></button></li>`).join('')}</ul>` : `<p class="small muted">${esc(tr('Your conversations will be listed here. They are encrypted on this computer.'))}</p>`);
  const topBar = () => `${iconBtn('side', 'chats', tr('Conversations'), 'id="wsSideBtn" aria-controls="wsHistory"')}
    <h2>${esc(s.open?.title || tr('New chat'))}</h2>
    ${s.open ? iconBtn('rename', 'edit', tr('Rename')) + iconBtn('remove', 'trash', tr('Delete conversation')) : ''}
    ${folder() ? btn('project', 'shield', tr('Project'), 'id="wsProjectBtn" aria-controls="wsProject"') : ''}`;
  function recent() {
    if (!starting() || !s.chats.length) return '';
    return `<div class="row"><h2 class="grow">${esc(tr('Recent chats'))}</h2>
      <button type="button" class="btn link" data-ws="side" aria-controls="wsHistory">${esc(tr('View all'))}${icon('arrow')}</button></div>
      ${s.chats.slice(0, 3).map(c => `<button type="button" class="ws-resume" data-ws="open" data-id="${esc(c.id)}">${icon('chat')}<b>${esc(c.title)}</b>
        <span>${s.live?.chatId === c.id ? esc(tr('Answering…')) : esc(ago(new Date(c.updated).toISOString()))}</span></button>`).join('')}`;
  }
  // Summarize the saved policy. One-off grants and tool requests stay in the conversation.
  function projectPanel() {
    const st = s.state, path = folder();
    if (!path || !st) return '';
    const policy = st.policy, canRun = st.sandbox.commands && policy.run !== 'off';
    return `<section><div class="row"><h2 class="grow">${icon('folder')}${esc(tr('Project folder'))}</h2>
      ${iconBtn('project', 'x', tr('Close project panel'), 'id="wsProjectClose"')}</div>
      <strong>${esc(base(path))}</strong><p class="small muted">${esc(tr('Only inside the folder you open for a conversation.'))}</p>
      ${btn('changeFolder','folder',tr('Change folder'), running() || blocked() ? 'disabled' : '')}</section>
      <section><h2>${icon('shield')}${esc(tr('Tool permissions'))}</h2>
        <dl>${PERMISSIONS.map(([k,label]) => {
          const setting = (k === 'run' || k === 'network') && !canRun ? 'off' : policy[k];
          return `<div><dt>${esc(tr(label))}</dt><dd>${esc(tr(CHOICES[setting]))}</dd></div>`;
        }).join('')}</dl>
        <button class="btn link" type="button" data-ws="tab" data-tab="tools">${esc(tr('Manage permissions'))}${icon('arrow')}</button>
      </section>
      <section><h2>${icon('layers')}${esc(tr('Model & routing'))}</h2>
        <dl><div><dt>${esc(tr('Model'))}</dt><dd>${esc(pickLabel())}</dd></div>
        ${onPlan() ? '' : `<div><dt>${esc(tr('Gateway'))}</dt><dd>${esc(tr(st.gateway ? 'On' : 'Off'))}</dd></div>`}</dl>
        ${onPlan() ? `<span class="ws-tier">${esc(tr('Using ChatGPT plan'))}</span>` : `<span class="ws-tier ${st.access.paid ? 'warn' : 'ok'}">${esc(tr(st.access.paid ? 'Paid models allowed' : 'Free models only'))}</span>`}
      </section>`;
  }
  const fileChips = () => s.files.map(f => `<span class="ws-file">${esc(f.name)}<button type="button" data-ws="detach" data-id="${esc(f.id)}" aria-label="${esc(fill(tr('Remove {name}'), { name: f.name }))}">${icon('x', 12)}</button></span>`).join('');
  function pickPrice() { const p = pick(), m = s.state.models.find(x => x.keyId === p.keyId && x.model === p.model) || s.more?.list?.find(x => x.id === p.model); return m ? costText(m.cost, m.router) : p.costText || ''; }
  function bar() {
    const why = blocked(), off = why ? 'disabled' : '', folder = s.open ? s.open.folder : s.folder, paid = s.state?.access.paid;
    return `${iconBtn('attach', 'clip', tr('Attach files'), off)}
      <button type="button" class="ws-chip" data-ws="folder" ${off || (running() ? 'disabled' : '')} title="${esc(folder || tr('The agent only sees a folder you open here.'))}">${icon('folder', 15)}<span>${esc(folder ? base(folder) : tr('Open folder'))}</span></button>${folder ? iconBtn('closeFolder', 'x', tr('Close folder'), running() ? 'disabled' : '') : ''}
      <span class="grow"></span>
      ${onPlan() ? `<span class="ws-plan small"><b>${esc(tr('Using ChatGPT plan'))}</b>${usageLink('btn link sm')}</span>` : `<button type="button" class="ws-chip ${paid ? 'warn' : 'ok'}" data-ws="paid" ${off}>${esc(paid ? tr('Paid models allowed') : tr('Free models only'))}</button>`}
      ${paid && pick().mode === 'model' ? `<span class="ws-pick-price small muted">${esc(pickPrice())}</span>` : ''}
      <button type="button" class="ws-chip" id="wsPick" data-ws="picker" aria-haspopup="dialog" aria-expanded="${s.picker}" ${why === 'loading' || why === 'revoked' ? 'disabled' : ''}><span class="sr-only">${esc(tr('Model'))}${tr(': ')}</span><span class="ws-pick-name">${esc(pickLabel())}</span>${icon('down', 14)}</button>
      ${running() ? `<button type="button" class="ws-send stop" id="wsStop" data-ws="stop" aria-label="${esc(tr('Stop'))}" title="${esc(tr('Stop'))}">${icon('stop', 18)}</button>` : `<button type="submit" class="ws-send" id="wsSend" aria-label="${esc(tr('Send'))}" title="${esc(tr('Send'))}" ${off}>${icon('send', 18)}</button>`}`;
  }

  // ---------------------------------------------------------------- the owner's ChatGPT plan
  const usageLink = cls => `<button type="button" class="${cls}" data-open="${USAGE}">${esc(tr('Manage usage'))}</button>`;
  /** The way in, or how to finish while the browser has it. cls: how much it should stand out here. */
  const gptWayIn = (cls = 'btn', id = '') => (gpt().connecting ? `<span class="small" role="status">${esc(tr('Finish signing in in your browser.'))}</span><button type="button" class="btn sm" data-ws="gptCancel">${esc(tr('Cancel'))}</button>`
    : `<button type="button" class="${cls} ws-gpt" data-ws="gptConnect" ${id ? `data-id="${esc(id)}"` : ''}>${esc(tr('Continue with ChatGPT'))}</button>`);
  const gptSays = a => (a?.state === 'consent' ? tr('Allow InfinityKeys to use your ChatGPT plan, then try again.') : a?.state === 'signin' ? tr('Sign in to ChatGPT again.') : tr('Use the models in your ChatGPT plan. No API key needed.'));
  function gptPicker() {
    const a = account(), g = s.gpt, p = pick(), head = `<h4>${esc(tr('Your ChatGPT plan'))}</h4>`;
    if (a?.state !== 'connected') return `${head}<div class="ws-gpt-in"><p class="small muted">${esc(gptSays(a))}</p><div class="row">${gptWayIn('btn sm', a?.id)}${a?.state === 'consent' ? `<button type="button" class="btn sm" data-act="add">${esc(tr('Add key'))}</button>` : ''}</div></div>`;
    const list = g?.id === a.id ? g : null;
    return `${head}<p class="small muted">${esc(gpt().accounts.length > 1 ? `${tr(a.label)} · ${tr('ChatGPT plan')}` : tr(PLAN_USE))}</p>${list?.error ? `<p class="ws-warn small">${esc(tr(list.error))}</p>` : !list?.list ? `<p class="small muted">${esc(tr('Loading…'))}</p>` : !list.list.length ? `<p class="small muted">${esc(tr('No models match.'))}</p>`
      : `<div class="ws-opts">${list.list.map(m => `<button type="button" class="ws-opt" data-ws="gptModel" data-id="${esc(m.id)}" aria-pressed="${p.mode === 'plan' && p.accountId === a.id && p.model === m.id}"><b>${esc(m.id)}</b>${m.name !== m.id ? `<span class="ws-tags"><span>${esc(m.name)}</span></span>` : ''}</button>`).join('')}</div>`}`;
  }
  function gptPanel() {
    const states = { connected: tr('Connected'), consent: tr('Allow InfinityKeys to use your ChatGPT plan, then try again.'), signin: tr('Sign in to ChatGPT again.'), out: tr('Signed out') }, busy = running() || gpt().connecting ? 'disabled' : '', list = gpt().accounts;
    const row = a => { const b = (act, label) => `<button type="button" class="btn sm" data-ws="${act}" data-id="${esc(a.id)}" aria-label="${esc(`${label}${tr(': ')}${tr(a.label)}`)}" ${busy}>${esc(label)}</button>`;
      return `<div class="ws-perm"><div><b>${esc(tr(a.label))}</b>${a.active && a.state === 'connected' && list.length > 1 ? ` <span class="pill">${esc(tr('In use'))}</span>` : ''}<p class="small muted">${esc(states[a.state] || states.out)}</p></div><div class="row">${a.state === 'connected' ? (a.active ? '' : b('gptUse', tr('Use this account'))) : b('gptConnect', tr('Continue with ChatGPT'))}${a.state === 'connected' || a.state === 'consent' ? b('gptOut', tr('Sign out')) : b('gptRemove', tr('Remove'))}</div></div>`; };
    return `<section class="panel" id="wsChatgpt" aria-labelledby="wsGptTitle"><h2 id="wsGptTitle">${esc(tr('Your ChatGPT plan'))}</h2><p class="small muted">${esc(list.length ? tr(PLAN_USE) : gptSays())}</p>
        ${list.length ? `<div class="ws-perms">${list.map(row).join('')}</div>` : ''}<div class="row ws-gpt-foot">${list.length && !gpt().connecting ? `<button type="button" class="btn sm" data-ws="gptConnect">${esc(tr('Add another account'))}</button>` : gptWayIn('btn')}${list.length ? usageLink('btn link sm') : ''}</div></section>`;
  }
  /** The active account's models. The pick follows the account, so a chat never waits on one that isn't in use. */
  function gptModels() {
    const a = account(); if (a?.state !== 'connected') return Promise.resolve();
    if (s.gpt?.id !== a.id || s.gpt.error) { s.gpt = { id: a.id, list: null }; s.gpt.loaded = loadGptModels(a, s.gpt); }
    return s.gpt.loaded;   // whoever asks while they are on their way waits for the same answer
  }
  async function loadGptModels(a, mine) {
    const ok = guard();
    try { mine.list = await call('chatgpt:models'); } catch (e) { mine.error = e.message; const st = await call('agentws:state').catch(() => null); if (ok() && st) s.state = st; }
    if (!ok() || s.gpt !== mine) return;
    const p = pick(); if (p.mode === 'plan' && p.accountId !== a.id && mine.list?.length) s.pick = { mode: 'plan', accountId: a.id, model: (mine.list.find(m => m.id === p.model) || mine.list[0]).id };
    draw();
  }
  async function gptDo(channel, id) { const ok = guard(), r = await act(() => call(channel, id)); if (!ok() || !r) return null; s.state.chatgpt = { accounts: r.accounts, connecting: r.connecting }; draw(); await gptModels(); return ok() ? r : null; }
  async function gptConnect(id) {
    const ok = guard(), inChat = tab === 'chat'; if (gpt().connecting) return;
    s.state.chatgpt = { ...gpt(), connecting: true }; draw(); $('[data-ws="gptCancel"]')?.focus();
    const st = await act(() => call('chatgpt:connect', id || null, ctx.locale())); if (!ok()) return;
    if (!st) { const now = await call('agentws:state').catch(() => null); if (!ok()) return; if (now) s.state = now; else s.state.chatgpt = { ...gpt(), connecting: false }; draw(); return; }
    s.state.chatgpt = st; s.gpt = null; draw(); const a = account();
    if (a?.state === 'connected' && !a.welcomed) {
      await ctx.confirm({ title: 'You’re using your ChatGPT plan', body: esc(tr(PLAN_USE)), confirmLabel: 'Got it', only: true }); if (!ok()) return;
      const seen = await call('chatgpt:welcomed', a.id).catch(() => null); if (!ok()) return; if (seen) s.state.chatgpt = seen;
    }
    await gptModels(); if (!ok() || a?.state !== 'connected') return;
    if ((inChat || !s.state.models.length) && !onPlan() && !onLocal() && s.gpt?.list?.length) s.pick = { mode: 'plan', accountId: a.id, model: s.gpt.list[0].id };   // signing in from the chat means wanting to chat with it; the list opens to change the model
    if (inChat && tab === 'chat' && ctx.active() && !running()) { s.picker = true; s.more = null; draw(); ($('#wsPicker [data-ws="gptModel"][aria-pressed="true"]') || $('#wsPicker [data-ws="gptModel"]'))?.focus(); } else draw();
  }

  // ---------------------------------------------------------------- messages
  function meta(m) {
    const u = m.usage, v = m.served, out = [];
    const plan = v?.provider === 'chatgpt-plan'; if (v) out.push(`<b>${esc(v.model)}</b>`, esc(plan ? tr('ChatGPT plan') : v.keyName));
    if (v?.attempts > 1) out.push(`<span class="ws-warn">${esc(tr('Backup route used'))}</span>`);
    if (u) {
      if (u.firstMs != null) out.push(esc(fill(tr('first word {t}'), { t: durationText(u.firstMs) }))); out.push(esc(fill(tr('{t} in total'), { t: durationText(u.totalMs) })));
      out.push(esc(`${u.estimated ? '~' : ''}${fill(tr('{n} tokens'), { n: (u.tokensIn + u.tokensOut).toLocaleString(ctx.locale()) })}`)); if (!plan) out.push(esc(u.cost == null ? tr('Price unknown') : u.cost === 0 ? tr('Free') : fill(tr(u.maybeFree ? 'up to {cost}' : 'about {cost}'), { cost: money(u.cost) })));
    }
    return out.length ? `<p class="ws-meta">${out.join('<i aria-hidden="true">·</i>')}</p>` : '';
  }
  function used(list = []) {
    const n = (names, ok = true) => list.filter(x => names.includes(x.tool) && x.ok === ok).length, bits = [], say = (count, one, many) => { if (count) bits.push(count === 1 ? one : fill(many, { n: count })); };
    say(n(['read_file']), tr('Read 1 file'), tr('Read {n} files')); say(n(['list_files', 'search_files']), tr('Looked through the folder'), tr('Looked through the folder {n} times'));
    say(n(['write_file', 'edit_file']), tr('Made 1 change'), tr('Made {n} changes')); say(n(['run_command']), tr('Ran 1 command'), tr('Ran {n} commands'));
    say(list.filter(x => !x.ok).length, tr('1 step refused or failed'), tr('{n} steps refused or failed'));
    return bits.length ? `<p class="ws-used">${esc(bits.join(' · '))}</p>` : '';
  }
  const notes = (list = []) => list.map(c => (NOTES[c] ? `<p class="ws-note">${esc(tr(NOTES[c]))}</p>` : '')).join('');
  function errorBox(e) {
    const tier = e.code === 'infinitykeys_tier', again = `<button type="button" class="btn sm" data-ws="retry">${esc(tr('Try again'))}</button>`;
    if (e.code === 'chatgpt-limit') return `<div class="ws-error ws-limit" role="alert"><h4>${esc(tr('Usage limit reached'))}</h4><p>${esc(tr('Check your plan or app limit in ChatGPT settings.'))}</p><div class="row">${usageLink('btn primary sm')}${again}</div></div>`;
    return `<div class="ws-error" role="alert"><p>${esc(tier ? tr('This model isn’t free, and paid models are off for the agent.') : tr(e.message))}</p><div class="row">${tier ? btn('paid', 'shield', tr('Allow paid models')) : ''}${e.code === 'chatgpt-signin' && !blocked() ? gptWayIn('btn sm', account()?.id) : ''}${again}</div></div>`;
  }
  const userMsg = m => `<article class="ws-msg user"><h3 class="sr-only">${esc(tr('You'))}</h3><div class="ws-bubble">${esc(m.shown ?? m.text)}</div>${m.files?.length ? `<p class="ws-meta">${icon('clip', 13)}${esc(m.files.join(', '))}</p>` : ''}</article>`;
  const author = () => `<h3 class="ws-author">${ctx.ikMark('ws-author-mark')}InfinityKeys</h3>`;
  const answer = m => `<article class="ws-msg assistant">${author()}${used(m.tools)}<div class="ws-text">${markdown(m.text, tr('Copy'))}</div>${notes(m.notes)}${m.stopped ? `<p class="ws-note">${esc(tr('Stopped.'))}</p>` : ''}${m.error ? errorBox(m.error) : ''}${meta(m)}</article>`;
  const liveMsg = () => `<article class="ws-msg assistant live" id="wsLive">${author()}${liveBody()}</article>`;
  const liveBody = () => `${used(s.live.tools)}<div class="ws-text">${s.live.text ? markdown(s.live.text, tr('Copy')) : ''}</div>${notes(s.live.notes)}<p class="ws-meta ws-busy"><span class="ws-dot" aria-hidden="true"></span>${s.live.served ? `<b>${esc(s.live.served.model)}</b><i aria-hidden="true">·</i>${esc(s.live.served.provider === 'chatgpt-plan' ? tr('ChatGPT plan') : s.live.served.keyName)}` : esc(tr('Choosing a model…'))}</p>`;
  function empty() {
    const why = blocked(), chooseBtn = `<button type="button" class="btn" data-ws="picker">${esc(tr('Choose a model'))}</button>`, box = (title, text, actions = '', more = '') => `<div class="ws-empty">${why === 'revoked' ? `<span class="agent-mark">${icon('shield')}</span>` : ctx.ikMark('ik-mark ws-mark')}<h3>${esc(title)}</h3><p>${esc(text)}</p>${actions ? `<div class="row">${actions}</div>` : ''}${more}</div>`;
    if (why === 'loading') return s.loadError ? '' : `<p class="muted small ws-empty">${esc(tr('Loading…'))}</p>`;
    if (why === 'no-key') return box(tr('Add a key to start'), tr('The agent works through your Universal Key. Add one provider key and it is ready; free ones work too.'), `<button type="button" class="btn primary" data-act="add">${icon('plus')}${esc(tr('Add key'))}</button><button type="button" class="btn" data-goto="providers">${esc(tr('Free Providers'))}</button><button type="button" class="btn" data-goto="universal">${esc(tr('Universal Key'))}</button>`, `<p class="small ws-or">${esc(gptSays(account()))}</p><div class="row">${account()?.state === 'connected' || locals().length ? chooseBtn : gptWayIn('btn', account()?.id)}</div>`);
    if (why === 'no-local') return box(tr('No local model to use'), tr('Add a model on this computer to ik:uncensored first, in Universal Key → Smart routing.'), `<button type="button" class="btn" data-goto="universal">${esc(tr('Universal Key'))}</button>${chooseBtn}`);
    if (why === 'chatgpt' && account()?.state === 'connected') return box(tr('Choose a ChatGPT model again.'), tr(PLAN_USE), chooseBtn);
    if (why === 'chatgpt') return box(tr('Sign in to ChatGPT again'), tr('Your conversations are still here. You can also choose another model.'), `${gptWayIn('btn', account()?.id)}${chooseBtn}`);
    if (why === 'revoked') return box(tr('The agent is disconnected'), tr('Its key was revoked or has expired, so it can’t send anything. Your conversations are still here.'), `<button type="button" class="btn primary" data-ws="reconnect">${esc(tr('Reconnect'))}</button>`);
    if (why === 'gateway') return box(tr('The gateway is off'), tr('The agent reaches models through the local gateway. Start it to continue.'), `<button type="button" class="btn primary" data-act="gwRestart">${esc(tr('Restart gateway'))}</button>`);
    if (starting()) return box(tr('What would you like to work on?'), tr(onPlan() ? PLAN_USE : onLocal() ? LOCAL_USE : 'Chat with the built-in agent through your Universal Key.'));
    if (folder()) return box(base(folder()), tr('Ask a question about the files in this project.'));
    return box(tr('Ask anything'), tr(onPlan() ? PLAN_USE : onLocal() ? LOCAL_USE : 'Answers come through your Universal Key, with the same fallback order. To work on files, open a project folder first.'));
  }
  function log() {
    const list = s.open?.messages || [], here = liveHere(), said = here && s.live.said ? userMsg(s.live.said) : '';
    if (!list.length && !here) return empty();
    return list.map(m => (m.role === 'user' ? userMsg(m) : answer(m))).join('') + said + (here ? liveMsg() : '') + (blocked() ? empty() : '');
  }
  const asks = () => (s.state?.pending || []).filter(q => !q.chatId || q.chatId === (current() || s.live?.chatId)).map(q => `<section class="ws-ask" aria-label="${esc(tr('Permission needed'))}">
      <h3>${icon('shield')}${esc(tr(ASKS[q.kind] || ASKS.run))}</h3><p class="mono ws-target">${esc(q.target)}</p>${q.preview ? `<pre class="small-code" tabindex="0">${esc(q.preview)}</pre>` : ''}
      ${q.sensitive ? `<p class="ws-warn small">${esc(tr('This file may hold passwords or keys. What it says would go to the model.'))}</p>` : ''}${q.network ? `<p class="ws-warn small">${esc(tr('This command can reach the internet.'))}</p>` : ''}
      <div class="row"><button type="button" class="btn primary sm" data-ws="answer" data-id="${esc(q.id)}" data-answer="once">${esc(tr('Allow once'))}</button>${q.canRemember ? `<button type="button" class="btn sm" data-ws="answer" data-id="${esc(q.id)}" data-answer="chat">${esc(tr('Allow for this chat'))}</button>` : ''}<button type="button" class="btn sm" data-ws="answer" data-id="${esc(q.id)}" data-answer="deny">${esc(tr('Don’t allow'))}</button></div></section>`).join('');

  // ---------------------------------------------------------------- model picker
  const free = m => (m.price ?? m.priceClass) === 'free', priceText = m => { const c = m.price && typeof m.price === 'string' ? m.price : m.priceClass; return c === 'free' ? tr('Free') : c === 'unknown' || !c ? tr('Price unknown') : tr('Paid'); };
  const size = n => (n >= 1e6 ? `${Number((n / 1e6).toFixed(1))}M` : `${Math.round(n / 1000)}K`);   // how much text fits
  const usd = n => n.toLocaleString(ctx.locale() === 'fr-CA' ? 'fr-CA' : 'en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const perMillion = p => fill(tr('{in} in · {out} out'), { in: usd(p.in), out: usd(p.out) });
  /** A price from main (src/core/shown-price.js) in words. */
  function costText(p, router) {
    if (!p) return router ? tr('Price varies') : tr('Price unknown');
    if (p.basis === 'free') return p.list ? fill(tr('Free here (normally {price})'), { price: perMillion(p.list) }) : tr('Free');
    const t = p.basis === 'about' ? fill(tr('about {cost}'), { cost: perMillion(p) }) : perMillion(p);
    return p.maybeFree ? fill(tr('{price}, unless your free tier covers it'), { price: t }) : t;
  }
  const PER = 'Prices are US dollars per 1 million tokens: in is what the agent reads, out is what it writes. A token is about ¾ of a word.';
  function modelRow(keyId, m) {
    const p = pick(), on = p.mode === 'model' && p.keyId === keyId && p.model === m.id, isFree = priceText(m) === tr('Free'), shut = !isFree && !s.state.access.paid;
    const tags = [m.tools === true ? tr('Tools') : '', m.images === true ? tr('Pictures') : '', m.context ? size(m.context) : ''].filter(Boolean);
    return `<button type="button" class="ws-opt" data-ws="model" data-key="${esc(keyId)}" data-model="${esc(m.id)}" aria-pressed="${on}" ${shut ? 'disabled' : ''}><b>${esc(m.id)}</b><span class="ws-tags">${m.sub ? `<span>${esc(m.sub)}</span>` : ''}${tags.map(t => `<span>${esc(t)}</span>`).join('')}</span><span class="ws-price ${isFree ? 'ws-free' : 'ws-warn'}">${esc(isFree && !m.cost ? tr('Free') : costText(m.cost, m.router))}</span></button>`;
  }
  /** The owner's private models on this computer, on their own. Not shown until there is one. */
  function localPicker() {
    const p = pick(), opt = (attrs, on, name, sub) => `<button type="button" class="ws-opt" data-ws="local" ${attrs} aria-pressed="${on}"><b>${esc(name)}</b><span class="small muted">${esc(sub)}</span></button>`;
    if (!locals().length) return '';
    return `<h4>${esc(tr(LOCAL[1]))}</h4><p class="small muted">${esc(tr(LOCAL_USE))}</p><div class="ws-opts" id="wsLocal">${opt('', p.mode === 'local' && !p.model, tr(LOCAL[1]), tr(LOCAL[2]))}${locals().map(m => opt(`data-key="${esc(m.keyId)}" data-model="${esc(m.model)}"`, p.mode === 'local' && p.keyId === m.keyId && p.model === m.model, m.model, m.keyName)).join('')}</div>`;
  }
  function picker() {
    if (!s.picker || !s.state) return '';
    const p = pick(), keys = [...new Map(s.state.models.map(m => [m.keyId, m.keyName])).entries()], more = s.more;
    let inner;
    if (more) {
      const q = s.query.trim().toLowerCase(), hits = (more.list || []).filter(m => !q || `${m.id} ${m.name || ''}`.toLowerCase().includes(q)), charge = hits.filter(m => m.router && m.priceClass !== 'free'), rest = hits.filter(m => !charge.includes(m)).sort((a, b) => (b.priceClass === 'free') - (a.priceClass === 'free') || !!b.recommended - !!a.recommended);
      inner = `<div class="row ws-more-head"><button type="button" class="btn link sm" data-ws="less">← ${esc(tr('Back'))}</button><b>${esc(more.name)}</b></div>
        ${more.error ? `<p class="ws-warn small">${esc(tr(more.error))}</p>` : !more.list ? `<p class="small muted">${esc(tr('Asking the provider what this key can use…'))}</p>` : `<input type="search" id="wsQuery" placeholder="${esc(tr('Search models'))}" aria-label="${esc(tr('Search models'))}" value="${esc(s.query)}">
        ${more.list.some(m => m.unproven) ? `<p class="small muted">${esc(tr('Nous shows this list to anyone, so a model here may still need a plan. You find out when you use it.'))}</p>` : ''}<div class="ws-opts" id="wsMoreList">${rest.slice(0, 150).map(m => modelRow(more.keyId, m)).join('') || `<p class="small muted">${esc(tr('No models match.'))}</p>`}${charge.length ? `<h4>${esc(tr('Routers that can charge'))}</h4><p class="small muted">${esc(tr('These pick a model for you and can pick a paid one.'))}</p>${charge.map(m => modelRow(more.keyId, m)).join('')}` : ''}</div>`}`;
    } else if (!keys.length) inner = localPicker() + gptPicker();
    else inner = `<h4>${esc(tr('Let InfinityKeys choose'))}</h4><div class="ws-opts ws-goals">${GOALS.map(([id, label, text]) => `<button type="button" class="ws-opt" data-ws="goal" data-mode="${id}" aria-pressed="${p.mode === id}"><b>${esc(tr(label))}</b><span class="small muted">${esc(tr(text))}</span></button>`).join('')}</div>
        ${localPicker()}${gptPicker()}
        <h4>${esc(tr('Models in your Universal Key'))}</h4><p class="small muted">${esc(tr(PER))}</p><div class="ws-opts">${s.state.models.map(m => modelRow(m.keyId, { ...(m.caps || {}), id: m.model, sub: m.keyName, price: m.price, cost: m.cost })).join('')}</div>
        <h4>${esc(tr('More models'))}</h4><div class="ws-more">${keys.map(([id, name]) => `<button type="button" class="btn sm" data-ws="more" data-key="${esc(id)}" data-name="${esc(name)}">${esc(name)}</button>`).join('')}</div>
        ${s.state.access.paid ? '' : `<p class="small muted">${esc(tr('Paid models stay off until you allow them.'))}</p>`}`;
    return `<div class="ws-picker" id="wsPicker" role="dialog" aria-label="${esc(tr('Choose a model'))}">${inner}</div>`;
  }

  // ---------------------------------------------------------------- Tools & Permissions
  function toolsPanel() {
    const st = s.state; if (!st) return s.loadError ? '' : `<div class="panel muted">${esc(tr('Loading…'))}</div>`;
    const shut = k => (k === 'run' && !st.sandbox.commands) || (k === 'network' && (!st.sandbox.commands || st.policy.run === 'off')), a = st.access;
    const states = { new: tr('Made when you send your first message'), ok: tr('Connected'), revoked: tr('Revoked'), expired: tr('Expired') };
    return `<section class="panel" aria-labelledby="wsPermTitle"><h2 id="wsPermTitle">${esc(tr('What the built-in agent may do'))}</h2>
        <p class="small muted">${esc(tr('It can never open the vault, your provider keys, other profiles or InfinityKeys’ own files. No setting changes that.'))}</p>
        <div class="ws-perms">${PERMISSIONS.map(([k, label, text, opts]) => `<div class="ws-perm"><div><label for="wsPerm_${k}">${esc(tr(label))}</label><p class="small muted">${esc(shut(k) && k === 'run' ? tr('Commands can’t be confined on this computer, so they stay off.') : tr(text))}</p></div>
          <select id="wsPerm_${k}" data-ws-perm="${k}" ${shut(k) ? 'disabled' : ''}>${opts.map(o => `<option value="${o}" ${st.policy[k] === o ? 'selected' : ''}>${esc(tr(CHOICES[o]))}</option>`).join('')}</select></div>`).join('')}</div>
        ${st.sandbox.commands ? `<p class="small muted">${esc(fill(tr('Commands are confined by {how}.'), { how: st.sandbox.how }))}</p>` : ''}</section>
      <section class="panel" aria-labelledby="wsKeyTitle"><h2 id="wsKeyTitle">${esc(tr('Its key and spending'))}</h2>
        <p class="small muted">${esc(tr('The agent has its own key for the local gateway. Revoke it and the agent stops at once.'))}</p>
        <div class="ws-perms"><div class="ws-perm"><div><b>${esc(tr('Agent Workspace key'))}</b><p class="small muted">${esc(states[a.state])}</p></div><div class="row">${a.state === 'revoked' || a.state === 'expired' ? `<button type="button" class="btn sm primary" data-ws="reconnect">${esc(tr('Reconnect'))}</button>` : ''}<button type="button" class="btn sm" data-goto="agentkeys">${esc(tr('Open Unique Keys'))}</button></div></div>
          <div class="ws-perm"><div><b>${esc(tr('Paid models'))}</b><p class="small muted">${esc(a.paid ? (a.budgetUsd ? fill(tr('Allowed, up to {cost} per month.'), { cost: money(a.budgetUsd) }) : tr('Allowed, with no spending limit of its own.')) : tr('Off. Only models known to be free are used.'))}</p></div><button type="button" class="btn sm" data-ws="paid" ${a.state === 'revoked' || a.state === 'expired' ? 'disabled' : ''}>${esc(a.paid ? tr('Change') : tr('Allow paid models'))}</button></div></div></section>
      ${gptPanel()}`;
  }

  // ---------------------------------------------------------------- Advanced
  function advancedPanels() {
    const st = s.state; if (!st) return s.loadError ? '' : `<div class="panel muted">${esc(tr('Loading…'))}</div>`;
    const e = st.engine, c = s.catalog;
    return `<section class="panel" id="wsEngines" aria-labelledby="wsEngTitle"><div class="row"><h2 id="wsEngTitle" class="grow">${esc(tr('Agent engine'))}</h2><button type="button" class="btn sm" data-ws="checkEngines" ${s.busy === 'engines' ? 'disabled' : ''}>${esc(s.busy === 'engines' ? tr('Checking…') : tr('Check again'))}</button><button type="button" class="btn sm" data-ws="addEngine">${esc(tr('Add engine'))}</button></div>
        <p class="small muted">${esc(tr('The engine turns your message into steps. Models, keys, prices and permissions stay with InfinityKeys whichever one you use.'))}</p>
        <div class="ws-perms">${e.list.map(x => `<div class="ws-perm"><div><b>${esc(x.name)}</b> ${x.id === 'chat' ? `<span class="pill">${esc(tr('Built in'))}</span>` : x.id === 'dsh' ? `<span class="pill">${esc(tr('Experimental'))}</span>` : ''}<p class="small muted">${esc(tr(ENGINE_STATES[x.state] || ENGINE_STATES.unknown))}${x.version ? ` · ${esc(x.version)}` : ''}${ENGINE_CODES[x.code] ? `. ${esc(tr(ENGINE_CODES[x.code]))}` : ''}</p></div>
          <div class="row">${e.wanted === x.id ? `<span class="badge s-${e.active === x.id ? 'valid' : 'unchecked'}">${esc(e.active === x.id ? tr('In use') : tr('Chosen, not ready'))}</span>` : `<button type="button" class="btn sm" data-ws="engine" data-id="${esc(x.id)}" ${x.state === 'ready' ? '' : 'disabled'}>${esc(tr('Use this'))}</button>`}${x.custom ? `<button type="button" class="btn sm" data-ws="dropEngine" data-id="${esc(x.id)}">${esc(tr('Remove'))}</button>` : ''}</div></div>`).join('')}</div>
        ${e.broken.map(b => `<p class="small ws-warn">${esc(b.folder)}${tr(': ')}${esc(tr(b.error))}</p>`).join('')}</section>
      <section class="panel" id="wsCatalog" aria-labelledby="wsCatTitle"><div class="row"><h2 id="wsCatTitle" class="grow">${esc(tr('Model catalog'))}</h2><button type="button" class="btn sm" data-ws="refreshCatalog" ${s.busy === 'catalog' ? 'disabled' : ''}>${esc(s.busy === 'catalog' ? tr('Refreshing…') : tr('Refresh'))}</button></div>
        <p class="small muted">${esc(tr('Public facts about models: price, size and abilities. Refreshing sends no prompt and no key. Whether you can use a model is always checked with your own key.'))}</p>
        ${c ? `<div class="ws-perms">${c.sources.map(x => `<div class="ws-perm"><div><b>${esc(x.name)}</b><p class="small muted">${esc(fill(tr('{n} models'), { n: x.models.toLocaleString(ctx.locale()) }))} · ${esc(new Date(x.at).toLocaleDateString(ctx.locale()))}${x.bundled ? ` · ${esc(tr('came with the app'))}` : ''}</p></div>${c.failed?.some(f => f.source === x.id) ? `<span class="ws-warn small">${esc(tr('Couldn’t refresh. Still using the saved copy.'))}</span>` : ''}</div>`).join('')}</div>` : `<p class="small muted">${esc(tr('Loading…'))}</p>`}
        <h3>${esc(tr('Model prices'))}</h3><p class="small muted">${esc(tr(PER))} ${esc(tr('Your provider’s bill is what counts.'))}</p>
        <input type="search" id="wsPrices" placeholder="${esc(tr('Search models or providers'))}" aria-label="${esc(tr('Search models or providers'))}" value="${esc(s.priceQuery)}"><div id="wsPriceList" aria-live="polite">${priceList()}</div></section>
      <section class="panel" aria-labelledby="wsHistTitle"><h2 id="wsHistTitle">${esc(tr('Conversation history'))}</h2><p class="small muted">${esc(tr('Conversations are encrypted on this computer and belong to this profile.'))}</p><button type="button" class="btn sm danger" data-ws="clear" ${s.chats.length ? '' : 'disabled'}>${esc(tr('Delete all conversations'))}</button></section>`;
  }

  function priceList() {
    const p = s.prices; if (!p) return `<p class="small muted">${esc(tr('Loading…'))}</p>`;
    if (!p.items.length) return `<p class="small muted">${esc(s.priceQuery.trim() ? tr('No models match.') : tr('Add a key to see its models here, or search for any model.'))}</p>`;
    return `<ul class="ws-prices">${p.items.map(m => `<li><div><b>${esc(m.id)}</b><span class="small muted">${esc([m.providerName, m.context ? size(m.context) : ''].filter(Boolean).join(' · '))}</span></div><span class="ws-price ${m.cost?.basis === 'free' ? 'ws-free' : ''}">${esc(costText(m.cost, m.router))}</span></li>`).join('')}</ul>${p.total > p.items.length ? `<p class="small muted">${esc(fill(tr('Showing {n} of {total}. Search to narrow the list.'), { n: p.items.length, total: p.total.toLocaleString(ctx.locale()) }))}</p>` : ''}`;
  }
  async function findPrices() { const ok = guard(), q = s.priceQuery, r = await call('catalog:search', q).catch(() => ({ total: 0, items: [] })); if (!ok() || q !== s.priceQuery) return; s.prices = r; put('wsPriceList', priceList()); }

  // ---------------------------------------------------------------- drawing: small pieces, so typing and focus survive an answer
  const put = (id, content) => { const el = $('#' + id); if (!el) return; const f = el.contains(document.activeElement) ? document.activeElement : null, again = f && (f.id ? `#${f.id}` : f.dataset.ws ? `[data-ws="${f.dataset.ws}"]${f.dataset.id ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : ''); el.innerHTML = content; if (again) $(again, el)?.focus({ preventScroll: true }); };
  function toEnd(force) { const el = $('#wsLog'); if (el && (force || s.stick)) el.scrollTop = el.scrollHeight; }
  // Keep the same composer, log and permission prompts through layout changes.
  function layout() {
    const chat = $('#wsChat');
    if (!chat) return;
    const wide = chat.clientWidth >= 800, start = starting();
    // A resize must never put an existing approval prompt behind the project view.
    if (!wide && s.wide) { s.projectOpen = null; s.side = false; }
    s.wide = wide;
    const project = !!folder() && !!s.state && (s.projectOpen ?? wide) && !s.side;
    const history = s.side || (wide && !start && !project);
    const single = !wide && (history || project);
    chat.classList.toggle('ws-start', start);
    chat.classList.toggle('ws-split', wide && (history || project));
    chat.classList.toggle('ws-with-project', project);
    $('#wsHistory').hidden = !history;
    $('#wsHistoryClose').hidden = !s.side;
    $('#wsProject').hidden = !project;
    $('.ws-main', chat).hidden = single;
    $('#wsTop').hidden = start;
    $('#wsSideBtn').hidden = wide && history;
    $('#wsSideBtn').setAttribute('aria-expanded', String(history));
    $('#wsProjectBtn')?.setAttribute('aria-expanded', String(project));
    $('#wsRecent').hidden = !start || history || !s.chats.length;
    const dock = history ? $('#wsHistory') : $('#wsNewSlot'), button = $('.ws-new', chat.parentElement);
    if (button.parentElement !== dock) dock.prepend(button);
    $('#wsNewSlot').hidden = history || (start && !s.chats.length);
    const t = $('#wsText');
    if (!single && t.style.height === '0px') grow(t);
    t.placeholder = start ? tr('Ask a question or describe a task…') : tr('Message the agent');
  }
  function drawChat() {
    if (!ctx.active() || tab !== 'chat' || !$('#wsChat')) return;
    put('wsChats', chatList()); put('wsTop', topBar()); put('wsLog', log()); put('wsAsks', asks()); put('wsFiles', fileChips()); put('wsBar', bar()); put('wsPickerBox', picker());
    const t = $('#wsText'); if (t) { t.disabled = !!blocked(); if (t.value !== s.draft) t.value = s.draft; grow(t); }
    put('wsRecent', recent()); put('wsProject', projectPanel()); layout(); toEnd();
  }
  function draw() { if (!ctx.active()) return; if (tab === 'chat') drawChat(); else if (tab === 'tools') put('wsTools', toolsPanel()); else put('wsAdvanced', advancedPanels()); }
  let timer = null; const drawLive = () => { timer ||= setTimeout(() => { timer = null; const el = $('#wsLive'); if (el && s.live) { el.innerHTML = `${author()}${liveBody()}`; toEnd(); } }, 60); };
  function grow(t) { t.style.height = 'auto'; t.style.height = `${Math.min(220, t.scrollHeight)}px`; }
  const sizes = new ResizeObserver(entries => { if (entries.some(x => x.target.id === 'wsChat')) layout(); toEnd(); });   // a resized window keeps showing the newest message
  const say = text => { const el = $('#wsSay'); if (el) el.textContent = text; };

  // ---------------------------------------------------------------- data
  const guard = () => { const at = epoch; return () => at === epoch; };
  async function load() {
    const ok = guard(), [st, chats] = await Promise.all([call('agentws:state'), call('agentws:chats')]).catch(() => []); if (!ok()) return;
    s.loadError = !st;
    if (ctx.active()) put('wsLoadError', loadError());
    if (!st) { draw(); return; }
    s.state = st; s.chats = chats; if (st.live && !s.live && !s.sending) s.live = { ...st.live, tools: [], notes: [] };
    draw(); if (s.picker || (onPlan() && account()?.id !== pick().accountId)) gptModels();
    if (tab === 'advanced') { const c = s.catalog || await call('catalog:status').catch(() => null); if (!ok()) return; s.catalog = c; findPrices(); if (!s.checked) { s.checked = true; const fresh = await call('agentws:refresh').catch(() => null); if (!ok()) return; if (fresh) s.state = fresh; } draw(); }
  }
  async function open(id) { const ok = guard(), c = id ? await act(() => call('agentws:chat', id)) : null; if (!ok()) return; s.open = c || null; s.side = false; s.projectOpen = null; s.picker = false; s.stick = true; drawChat(); $('#wsText')?.focus({ preventScroll: true }); if (id && !c) load(); }
  async function send(text = s.draft, files = s.files) {
    if (running() || blocked() || (!text.trim() && !files.length)) return;
    const ok = guard(), from = current(); s.sending = true; s.draft = ''; s.files = []; s.stick = true; s.picker = false;
    s.live = { chatId: from, from, text: '', tools: [], notes: [], served: onPlan() ? { provider: 'chatgpt-plan', model: pick().model } : null, said: { text, files: files.map(f => f.name) } }; drawChat();
    try {
      const { id } = await ctx.safely(() => call('agentws:send', { chatId: from, text, pick: pick(), files: files.map(f => f.id), folder: from ? null : s.folder }));
      if (!ok()) return; s.sending = false; const over = s.live?.over, moved = current() !== from; if (s.live) s.live.chatId = id;
      const c = await call('agentws:chat', id).catch(() => null); if (!ok()) return;
      if (!moved && c) { s.open = c; s.folder = null; } if (s.live) s.live.said = null; if (over || (c && c.messages.at(-1)?.role === 'assistant')) s.live = null;
      await load(); drawChat();
    } catch { if (!ok()) return; s.sending = false; s.live = null; s.draft = s.draft || text; s.files = files; await load(); drawChat(); }
  }
  async function done(chatId) {
    const ok = guard(); if (s.sending) { if (s.live) s.live.over = true; return; }
    const c = current() === chatId ? await call('agentws:chat', chatId).catch(() => null) : null; if (!ok()) return;
    if (s.live?.chatId === chatId) s.live = null; if (c && current() === chatId) s.open = c; if (s.state) s.state.pending = []; drawChat(); say(tr('The answer is finished.')); load();
  }
  function event(e) {
    if (e.type === 'done') return done(e.chatId);
    if (e.type === 'ask') {
      if (ctx.active() && tab === 'chat' && $('.ws-main')?.hidden) { s.side = false; s.projectOpen = false; layout(); }
      if (s.state) s.state.pending = [...(s.state.pending || []), e]; if (tab !== 'chat' || !ctx.active()) toast('The agent is waiting for your permission.'); put('wsAsks', asks()); toEnd(); return; }
    if (e.type === 'answered') { if (s.state) s.state.pending = (s.state.pending || []).filter(q => q.id !== e.id); put('wsAsks', asks()); return; }
    if (!s.live) return;
    if (s.live.chatId == null) s.live.chatId = e.chatId;
    if (e.type === 'text') s.live.text += e.text; else if (e.type === 'served') s.live.served = e; else if (e.type === 'tool') s.live.tools.push(e); else if (e.type === 'note') s.live.notes.push(e.code);
    if (liveHere() || s.sending) drawLive();
  }
  async function allowPaid() {
    const ok = guard(), a = s.state.access;
    if (a.paid && !await ctx.confirm({ title: 'Turn paid models off?', body: esc(tr('The agent goes back to models known to be free.')), confirmLabel: 'Turn off' })) return;
    if (!a.paid) {
      const r = await ctx.askText({ title: 'Allow paid models', body: esc(tr('The agent may then use paid models in your Universal Key, and your providers bill you. Set a monthly limit in US dollars, or 0 for none.')), value: '5', placeholder: 'Monthly limit in US dollars', okLabel: 'Allow paid models' });
      if (!r || !ok()) return; const n = Number(r.text.trim().replace(',', '.')); if (!(n >= 0) || !r.text.trim()) return toast('Enter an amount, such as 5.');
      await act(() => call('agentws:access', { paid: true, budgetUsd: n, budgetPeriod: 'monthly' }));
    } else await act(() => call('agentws:access', { paid: false }));
    if (ok()) load();
  }
  const choose = p => { s.pick = p; s.picker = false; s.more = null; s.query = ''; drawChat(); $('#wsPick')?.focus(); };
  const closePicker = focus => { if (!s.picker) return; s.picker = false; s.more = null; s.query = ''; put('wsBar', bar()); put('wsPickerBox', ''); if (focus) $('#wsPick')?.focus(); };

  const actions = {
    reloadWorkspace: load,
    tab: b => { tab = b.dataset.tab; s.picker = false; ctx.render(); $(`[data-ws="tab"][data-tab="${tab}"]`)?.focus({ preventScroll: true }); },
    new: () => { s.open = null; s.folder = null; s.side = false; s.projectOpen = null; s.picker = false; drawChat(); $('#wsText')?.focus(); },
    open: b => open(b.dataset.id), side: () => {
      closePicker(false); s.side = !s.side; layout();
      (s.side ? $('#wsHistoryClose') : starting() ? $('#wsRecent [data-ws="side"]') : $('#wsSideBtn'))?.focus();
    },
    project: () => {
      closePicker(false); s.projectOpen = $('#wsProject').hidden; s.side = false; layout();
      (s.projectOpen ? $('#wsProjectClose') : $('#wsProjectBtn'))?.focus();
    },
    stop: () => call('agentws:stop'),
    picker: () => { if (s.picker) return closePicker(true); s.picker = true; if (starting()) $('.ws-main').scrollTop = 0; s.more = null; put('wsBar', bar()); put('wsPickerBox', picker()); ($('#wsPicker [aria-pressed="true"]') || $('#wsPicker button'))?.focus(); gptModels().then(() => { if (s.picker && [document.body, $('#wsPicker button')].includes(document.activeElement)) $('#wsPicker [aria-pressed="true"]')?.focus(); }); },
    gptConnect: b => gptConnect(b.dataset.id), gptCancel: () => act(() => call('chatgpt:cancel')), gptModel: b => choose({ mode: 'plan', accountId: account().id, model: b.dataset.id }),
    gptUse: b => gptDo('chatgpt:use', b.dataset.id), gptRemove: b => gptDo('chatgpt:remove', b.dataset.id),
    gptOut: async b => { const r = await gptDo('chatgpt:signOut', b.dataset.id); if (r && !r.revoked) toast('Signed out here, but OpenAI didn’t confirm it. You can also disconnect InfinityKeys in ChatGPT settings.'); },
    goal: b => choose({ mode: b.dataset.mode }), local: b => choose({ mode: 'local', ...(b.dataset.key ? { keyId: b.dataset.key, model: b.dataset.model } : {}) }), model: b => choose({ mode: 'model', keyId: b.dataset.key, model: b.dataset.model, costText: b.querySelector('.ws-price')?.textContent || '' }), less: () => { s.more = null; s.query = ''; put('wsPickerBox', picker()); $('#wsPicker button')?.focus(); },
    more: async b => { const ok = guard(), more = s.more = { keyId: b.dataset.key, name: b.dataset.name, list: null }; put('wsPickerBox', picker()); try { more.list = await call('agentws:models', more.keyId); } catch (e) { more.error = e.message; } if (ok() && s.more === more) { put('wsPickerBox', picker()); $('#wsQuery')?.focus(); } },
    attach: async () => { const ok = guard(), r = await act(() => call('agentws:attach', ctx.locale())); if (!ok() || !r) return; s.files = [...s.files, ...r.files].slice(0, 8); for (const x of r.refused) toast(`${x.name}: ${tr(x.why)}`); put('wsFiles', fileChips()); $('#wsText')?.focus(); },
    detach: b => { s.files = s.files.filter(f => f.id !== b.dataset.id); call('agentws:detach', b.dataset.id); put('wsFiles', fileChips()); $('#wsText')?.focus(); },
    changeFolder: () => actions.folder(),
    folder: async () => {
      const ok = guard(), id = current(), r = await act(() => call('agentws:folder', id, ctx.locale()));
      if (!ok() || !r || id !== current()) return;
      if (s.open) s.open.folder = r; else s.folder = r;
      s.side = false; s.projectOpen = null; s.picker = false; drawChat(); $('#wsText')?.focus({ preventScroll: true });
    },
    closeFolder: async () => {
      const ok = guard(), id = current();
      if (id) {
        const closed = await act(async () => { await call('agentws:closeFolder', id); return true; });
        if (!closed || !ok() || id !== current()) return;
        s.open.folder = null;
      } else s.folder = null;
      s.projectOpen = null; drawChat(); $('#wsText')?.focus();
    },
    answer: b => call('agentws:answer', { id: b.dataset.id, answer: b.dataset.answer }), paid: allowPaid,
    retry: () => { const m = [...(s.open?.messages || [])].reverse().find(x => x.role === 'user'); if (m) send(m.shown ?? m.text, []); },
    copyCode: async b => { await navigator.clipboard.writeText(b.closest('.ws-code').querySelector('code').textContent).then(() => toast('Copied'), () => toast('Could not copy.')); },
    rename: async () => { const ok = guard(), c = s.open, r = await ctx.askText({ title: 'Rename conversation', value: c.title.slice(0, 40), placeholder: 'Name' }); if (!r || !ok()) return; await act(() => call('agentws:rename', c.id, r.text)); if (!ok()) return; if (s.open === c) c.title = r.text.trim() || c.title; load(); },
    remove: async () => { const ok = guard(), c = s.open; if (!await ctx.confirm({ title: 'Delete this conversation?', body: esc(tr('It can’t be brought back.')), confirmLabel: 'Delete', danger: true }) || !ok()) return; if (await act(async () => { await call('agentws:remove', c.id); return true; }) && ok()) { if (s.open === c) s.open = null; load(); } },
    clear: async () => { const ok = guard(); if (!await ctx.confirm({ title: 'Delete all conversations?', body: esc(tr('They can’t be brought back.')), confirmLabel: 'Delete all', danger: true }) || !ok()) return; await act(() => call('agentws:clear')); if (ok()) { s.open = null; load(); } },
    reconnect: async () => { const ok = guard(); await act(() => call('agentws:reconnect')); if (ok()) load(); },
    checkEngines: async () => { const ok = guard(); s.busy = 'engines'; draw(); const st = await act(() => call('agentws:refresh')); if (!ok()) return; s.busy = ''; if (st) s.state = st; draw(); },
    engine: async b => { const ok = guard(); await act(() => call('agentws:harness', b.dataset.id)); if (ok()) load(); },
    addEngine: async () => { const ok = guard(); if (!await ctx.confirm({ title: 'Add another engine?', body: esc(tr('An engine is a program that runs on this computer. Only add one you trust. It gets the agent’s own key, never your provider keys.')), confirmLabel: 'Choose folder' }) || !ok()) return; await act(() => call('agentws:addHarness', ctx.locale())); if (ok()) { s.checked = false; load(); } },
    dropEngine: async b => { const ok = guard(); await act(() => call('agentws:removeHarness', b.dataset.id)); if (ok()) load(); },
    refreshCatalog: async () => { const ok = guard(); s.busy = 'catalog'; draw(); const c = await act(() => call('catalog:refresh')); if (!ok()) return; s.busy = ''; if (c) s.catalog = c; draw(); findPrices(); },
  };
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-ws]');
    if (b && !b.disabled) { if (actions[b.dataset.ws]) actions[b.dataset.ws](b); return; }
    if (s.picker && !e.target.closest?.('#wsPicker') && e.target.isConnected) closePicker(false);
  });
  document.addEventListener('submit', e => { if (e.target.id === 'wsForm') { e.preventDefault(); send(); } });
  document.addEventListener('input', e => {
    if (e.target.id === 'wsText') { s.draft = e.target.value; grow(e.target); }
    if (e.target.id === 'wsPrices') { s.priceQuery = e.target.value; findPrices(); }
    if (e.target.id === 'wsQuery') { s.query = e.target.value; const at = e.target.selectionStart; put('wsPickerBox', picker()); const q = $('#wsQuery'); q?.focus(); q?.setSelectionRange(at, at); }
  });
  document.addEventListener('change', async e => { const k = e.target.dataset?.wsPerm; if (!k) return; const ok = guard(), st = await act(() => call('agentws:policy', { [k]: e.target.value })); if (!ok()) return; if (st) s.state = st; put('wsTools', toolsPanel()); });
  document.addEventListener('keydown', e => {
    if (e.target.id === 'wsText' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    if (e.key !== 'Escape' || !ctx.active() || tab !== 'chat' || !e.target.closest?.('#wsChat')) return;
    if (s.picker) { e.stopPropagation(); closePicker(true); }
    else if (s.side) actions.side();
    else if (e.target.closest('#wsProject')) actions.project();
  });
  document.addEventListener('scroll', e => { if (e.target.id === 'wsLog') s.stick = e.target.scrollHeight - e.target.scrollTop - e.target.clientHeight < 60; }, true);

  return {
    html, event, tab: () => tab,
    async readiness() {
      try { return blocked(await call('agentws:state')); }
      catch { return 'unavailable'; }
    },
    hasConversation: () => !!(current() || s.draft || running()),
    selectTab(id) { focusChat = id === 'chat'; tab = id; s.picker = false; s.side = false; },
    /** After the page was drawn: show what is known, then fetch what is new. */
    mount() {
      const t = $('#wsText'), el = $('#wsLog'), focus = focusChat;
      focusChat = false;
      if (t) grow(t);
      sizes.disconnect();
      if (el) { layout(); sizes.observe(el); sizes.observe($('#wsChat')); }
      toEnd();
      const previous = document.activeElement;
      load().then(() => {
        if (!focus || !t?.isConnected || !ctx.active() || document.activeElement !== previous) return;
        const next = t.disabled ? $('#wsLoadError button, #wsLog .ws-empty button') : t;
        next?.focus({ preventScroll: true });
      });
    },
    /** Lock or another profile: nothing of this one stays in the page's memory. */
    reset() { focusChat = false; epoch++; clearTimeout(timer); timer = null; sizes.disconnect(); s = fresh(); tab = 'chat'; },
  };
}
