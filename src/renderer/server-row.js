// The server line under a key in the vault list: Link server, or the state and its buttons. Pure, so it is tested.
const STATE_LABEL = { unknown: 'Unknown', stopped: 'Stopped', starting: 'Starting', running: 'Running', stopping: 'Stopping', failed: 'Failed' };

const ICON = {
  serverStart: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  serverStop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>'
};

/** The two things a key card renders: `panel`, the strip for a linked server (state on the left, its buttons
    on the right, any message across the full width), and `link`, the Link server button for a key that has no
    server yet, which sits with the key's own actions. */
export function serverCardParts(key, esc, tr) {
  if (!['custom', 'runpod'].includes(key.provider) || key.token) return { panel: '', link: '' };
  const button = (act, label, kind = '') => {
    const icon = ICON[act] ? `<svg class="btn-ic" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">${ICON[act]}</svg>` : '';
    return `<button class="btn sm ${kind}" data-act="${act}" data-id="${esc(key.id)}">${icon}${esc(tr(label))}</button>`;
  };
  const server = key.server;
  if (!server) return { panel: '', link: button('serverLink', 'Link server') };
  const { state, host, idleMinutes, message } = server;
  const idle = idleMinutes > 0 ? `${tr('stops after')} ${Number(idleMinutes)} ${tr('idle min')}` : tr('auto-stop off');
  const label = state === 'running' ? `<span class="badge server-on">${esc(tr('Running'))}</span>` : `<span class="srv-state">${esc(tr('Server'))}${tr(': ')}${esc(tr(STATE_LABEL[state] || 'Unknown'))}</span>`;
  return {
    panel: `<div class="keycard-server srv-${STATE_LABEL[state] ? state : 'unknown'}">
      <div class="srv-info small">${label}<span class="muted">${esc(idle)}</span></div>
      ${state === 'running' ? `<strong class="small review-warning">${esc(tr('This server is running and may incur charges.'))}</strong>` : ''}
      <div class="row srv-btns">
        ${['stopped', 'unknown', 'failed'].includes(state) ? button('serverStart', 'Start', 'srv-go') : ''}
        ${['running', 'starting', 'failed'].includes(state) ? button('serverStop', 'Stop', 'srv-halt') : ''}
        ${state === 'running' && host === 'thunder' ? button('serverSnapshot', 'Save snapshot') : ''}
        ${button('serverLink', 'Edit link', 'quiet')}
        ${button('serverUnlink', 'Unlink', 'quiet')}
      </div>
      ${message ? `<div class="small muted server-msg">${esc(tr(message))}</div>` : ''}
    </div>`,
    link: ''
  };
}

export function serverControls(key, esc, tr) {
  const { panel, link } = serverCardParts(key, esc, tr);
  return panel + link;
}
