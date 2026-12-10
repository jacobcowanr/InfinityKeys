// The server line under a key in the vault list: Link server, or the state and its buttons. Pure, so it is tested.
const STATE_LABEL = { unknown: 'Unknown', stopped: 'Stopped', starting: 'Starting', running: 'Running', stopping: 'Stopping', failed: 'Failed' };

/** The two halves a key card renders: the state text (in the card body) and the button row
    (right-aligned, directly above the key's own actions). serverControls joins both, as before. */
export function serverCardParts(key, esc, tr) {
  if (!['custom', 'runpod'].includes(key.provider) || key.token) return { info: '', buttons: '' };
  const button = (act, label, kind = '') => `<button class="btn sm ${kind}" data-act="${act}" data-id="${esc(key.id)}">${esc(tr(label))}</button>`;
  const server = key.server;
  if (!server) return { info: '', buttons: `<div class="row server-line">${button('serverLink', 'Link server')}</div>` };
  const { state, host, idleMinutes, message } = server;
  const idle = idleMinutes > 0 ? `${tr('stops after')} ${Number(idleMinutes)} ${tr('idle min')}` : tr('auto-stop off');
  const label = state === 'running' ? `<span class="badge server-on">${esc(tr('Running'))}</span>` : `${esc(tr('Server'))}: ${esc(tr(STATE_LABEL[state] || 'Unknown'))}`;
  return {
    info: `<div class="small muted server-line">${label} · ${esc(idle)}</div>
    ${message ? `<div class="small muted server-msg">${esc(message)}</div>` : ''}`,
    buttons: `<div class="row server-line">
      ${['stopped', 'unknown', 'failed'].includes(state) ? button('serverStart', 'Start') : ''}
      ${['running', 'starting', 'failed'].includes(state) ? button('serverStop', 'Stop') : ''}
      ${state === 'running' && host === 'thunder' ? button('serverSnapshot', 'Save snapshot') : ''}
      ${button('serverLink', 'Edit link')}
      ${button('serverUnlink', 'Unlink')}
    </div>`
  };
}

export function serverControls(key, esc, tr) {
  const { info, buttons } = serverCardParts(key, esc, tr);
  return info + buttons;
}
