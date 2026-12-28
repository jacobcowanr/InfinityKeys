// Team Members: the cards for everything that has its own unique key, and the limits form they share. Markup only; app.js
// loads the data (members:list) and handles the buttons. Nothing here ever receives a key, only its masked hint.
import { durationText } from './response-performance.js';

export const MEMBER_STATES = {
  ready_to_copy: 'Ready to copy. The key can be copied once.',
  waiting: 'Waiting for the first request.',
  used: 'Connected. A request used this key.',
  failing: 'The last request with this key failed.',
  expired: 'Expired. Requests with this key are refused.',
  revoked: 'Revoked. This key no longer works.'
};
/** Why the gateway refused the last request (the reason in the audit trail). */
export const REFUSALS = {
  infinitykeys_scope: 'The model or provider is outside this key’s limits.',
  infinitykeys_tier: 'No model in this key’s price limit fits the request.',
  infinitykeys_budget: 'The budget is used up.',
  infinitykeys_budget_unpriced: 'The model has no known price, and this key has a budget.',
  infinitykeys_budget_busy: 'Other running requests could use up the budget.',
  infinitykeys_cap: 'The app-wide usage cap was reached.',
  infinitykeys_endpoint: 'This key can only send model requests.',
  infinitykeys_no_keys: 'No provider key was available.',
  infinitykeys_guardrail: 'A guardrail blocked the request.'
};
export const KINDS = { workflow: 'Workflow tool', framework: 'Agent framework', coding: 'Coding agent', custom: 'Unique key', person: 'Person' };
const TIER_TEXT = { free: 'Free models only', cheap: 'Free and cheap models', paid: 'Any model, best first' };
const PERIODS = { daily: 'a day', monthly: 'a month', total: 'in total' };

/** The day an expiry falls on, in this computer's time zone, for a date field. */
export const dayOf = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function limitFields(prefix, limits = {}, { tr, esc, providers = [] }) {
  const id = n => `${prefix}${n}`, options = (list, now) => list.map(([v, l]) => `<option value="${v}" ${v === now ? 'selected' : ''}>${esc(tr(l))}</option>`).join('');
  return `<div class="formgrid">
    <div><label for="${id('Providers')}">${esc(tr('Providers (comma separated, blank = all)'))}</label><input type="text" id="${id('Providers')}" value="${esc((limits.providers || []).join(', '))}" placeholder="${esc(providers.slice(0, 3).join(', ') || 'groq, google')}"></div>
    <div><label for="${id('Models')}">${esc(tr('Models (blank = all, * = prefix)'))}</label><input type="text" id="${id('Models')}" value="${esc((limits.models || []).join(', '))}" placeholder="llama-3.3*, gpt-*"></div>
    <div><label for="${id('Tier')}">${esc(tr('Price limit'))}</label><select id="${id('Tier')}">${options([['', 'No price limit'], ['free', TIER_TEXT.free], ['cheap', TIER_TEXT.cheap], ['paid', TIER_TEXT.paid]], limits.tier || '')}</select></div>
    <div><label for="${id('Budget')}">${esc(tr('Estimated budget (USD, 0 = none)'))}</label><input type="number" id="${id('Budget')}" min="0" step="any" value="${Number(limits.budgetUsd) || 0}"></div>
    <div><label for="${id('Period')}">${esc(tr('Budget period'))}</label><select id="${id('Period')}">${options([['monthly', 'Monthly'], ['daily', 'Daily'], ['total', 'Total']], limits.budgetPeriod || 'monthly')}</select></div>
    <div><label for="${id('Expires')}">${esc(tr('Expires (optional)'))}</label><input type="date" id="${id('Expires')}" value="${dayOf(limits.expiresAt)}"></div>
  </div>`;
}
/** What the form asks for. An expiry the user didn't touch keeps its exact time. */
export function readLimits(root, prefix, was = {}) {
  const v = n => root.querySelector(`#${prefix}${n}`).value, list = s => s.split(',').map(x => x.trim()).filter(Boolean), day = v('Expires');
  return { providers: list(v('Providers')), models: list(v('Models')), tier: v('Tier') || null, budgetUsd: Number(v('Budget')) || 0, budgetPeriod: v('Period'),
    expiresAt: !day ? null : day === dayOf(was.expiresAt) ? was.expiresAt : new Date(`${day}T23:59:59`).toISOString() };
}

/** What a key may do, in one line of plain words. */
export function limitsText(l, { tr, money, dateOnly }) {
  return [`${tr('Providers')}${tr(': ')}${l.providers.length ? l.providers.join(', ') : tr('all')}`, `${tr('Models')}${tr(': ')}${l.models.length ? l.models.join(', ') : tr('all')}`,
    l.tier ? tr(TIER_TEXT[l.tier]) : '', l.budgetUsd ? `${tr('Budget')}${tr(': ')}${money(l.budgetUsd)} ${tr(PERIODS[l.budgetPeriod])}` : tr('No budget'),
    l.expiresAt ? `${tr('Expires')}${tr(': ')}${dateOnly(l.expiresAt)}` : tr('No expiry')].filter(Boolean).join(' · ');
}

export function memberCard(m, ui) {
  const { tr, esc, mark, when, money, said = '', setup = null, open = false } = ui;
  const id = m.connectionId || m.keyId, own = !!m.connectionId, live = m.state !== 'revoked', ready = m.state === 'ready_to_copy';
  const button = (act, label, kind = '', on = id) => `<button type="button" class="btn sm ${kind}" data-act="${act}" data-id="${esc(on)}" aria-label="${esc(`${tr(label)}${tr(': ')}${m.name}`)}">${esc(tr(label))}</button>`;
  const failed = m.state === 'failing' && m.lastRequest, why = failed ? REFUSALS[m.lastRequest.reason] : '';
  const { requests, errors, cost, unpriced } = m.month, shown = m.routes.slice(0, 3);
  const spent = m.limits.budgetUsd ? `${money(m.spentUsd)} / ${money(m.limits.budgetUsd)} ${tr(PERIODS[m.limits.budgetPeriod])}` : `${money(cost)}${unpriced ? ` + ${tr('{n} without a known price').replace('{n}', unpriced)}` : ''}`;
  const row = (label, html) => `<dt>${esc(tr(label))}</dt><dd>${html}</dd>`;
  const actions = !live ? '' : [
    own && ready ? button('wfCopy', m.tool === 'n8n' ? 'Copy key' : 'Copy setup', 'primary') : '', own && m.tool === 'n8n' ? button('wfAddress', 'Copy address') : '',
    own ? (ready ? button('wfTest', 'Test connection') : button('wfCheck', 'Check for requests')) : '',
    own && !ready ? button('wfReplace', 'Replace key') : '', m.localWorkflows ? '' : button('memberLimits', 'Edit limits', '', m.keyId),
    own ? button('wfRevoke', 'Revoke', 'danger') : button(m.kind === 'person' ? 'revokeMember' : 'memberRevoke', 'Revoke', 'danger', m.keyId)].join('');
  return `<article class="wf-card member-card" data-workflow="${esc(id)}" data-member="${esc(m.keyId)}" data-state="${m.state}" aria-labelledby="mb-${esc(m.keyId)}">
    <div class="member-head">${mark}<div><h3 id="mb-${esc(m.keyId)}">${esc(m.name)}</h3>
      <p class="small muted">${esc(m.toolName && m.toolName !== m.name ? `${m.toolName} · ` : '')}${esc(tr(KINDS[m.kind]))} · <span class="mono">${esc(m.hint)}</span></p></div></div>
    <p class="small wf-state wf-${m.state}">${esc(tr(MEMBER_STATES[m.state]))}${failed && m.lastRequest.status ? ` (${esc(m.lastRequest.status)})` : ''}${why ? ` ${esc(tr(why))}` : ''}</p>
    <dl class="member-facts">
      ${row('Last activity', m.lastActivityAt ? esc(when(m.lastActivityAt)) : esc(tr('None yet')))}
      ${row('Requests this month', `${requests}${errors ? ` · ${esc(tr('{n} failed').replace('{n}', errors))}` : ''}`)}
      ${row('Estimated spend', esc(spent))}
      ${row('Response time', m.speed ? `${esc(durationText(m.speed.totalMs.p50))} ${esc(tr('typical'))} · ${esc(tr('95% within {t}').replace('{t}', durationText(m.speed.totalMs.p95)))} <span class="muted">(${esc(tr('{n} answers').replace('{n}', m.speed.measured))})</span>` : esc(tr('Not measured yet')))}
      ${live ? row('Allowed', esc(limitsText(m.limits, ui))) : row('Revoked', esc(when(m.revokedAt)))}
      ${live ? row('Can use now', shown.length ? `${shown.map(r => `<span class="tag">${esc(r.name)}${r.model ? ` · <span class="mono">${esc(r.model)}</span>` : ''}</span>`).join(' ')}${m.routes.length > shown.length ? ` ${esc(tr('and {n} more').replace('{n}', m.routes.length - shown.length))}` : ''}` : `<span class="warnline">${esc(tr('No saved key fits these limits.'))}</span>`) : ''}
    </dl>
    ${actions ? `<div class="row wf-actions">${actions}</div>` : ''}
    <p class="small wf-said" role="status">${esc(said)}</p>
    ${setup && live ? `<details class="inline-details" data-tool="${esc(id)}" ${open || ready ? 'open' : ''}><summary>${esc(tr('Setup'))}</summary>
      <p class="small">${esc(tr(setup.needs))}</p><p class="small">${esc(tr(setup.where))}</p><pre class="mono small wf-snippet" tabindex="0">${esc(setup.text)}</pre><p class="small muted">${esc(tr(setup.note))}</p>
      <p class="small"><a href="#" class="keylink" data-open="${esc(setup.docs)}">${esc(tr('Official setup guide'))} ↗</a></p></details>` : ''}
  </article>`;
}

/** Platforms that were researched but can't be connected. Deliberately has no Connect button. */
export function platformList(platforms, { tr, esc }) {
  return `<p class="small muted">${esc(tr('These hosted platforms were researched. None is supported or endorsed, and InfinityKeys can’t connect to them today. They run in the cloud, so they can’t reach a gateway that only answers on this computer.'))}</p>
    <ul class="platform-list">${platforms.map(p => `<li><b>${esc(p.name)}</b> <span class="tag">${esc(tr(p.status === 'planned' ? 'Planned, not supported' : 'Researched, not supported'))}</span>
      <p class="small muted">${esc(tr(p.note))} <a href="#" class="keylink" data-open="${esc(p.source)}" aria-label="${esc(`${tr('Source')}${tr(': ')}${p.name}`)}">${esc(tr('Source'))} ↗</a></p></li>`).join('')}</ul>`;
}
