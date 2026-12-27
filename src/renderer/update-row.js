// An idle control can still check for updates. Only a confirmed newer build gets a highlight.
const stableParts = input => /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(String(input ?? ''))?.slice(1).map(Number);
export function sidebarUpdateMode({ version, update = {}, updateFrom, locked = false, sealed = false } = {}, dismissedVersion = null) {
  if (locked || sealed) return 'locked';
  if (updateFrom === 'store') return 'store';
  const latest = stableParts(update.version), installed = stableParts(version);
  const difference = latest && installed ? latest.map((n, i) => n - installed[i]).find(n => n !== 0) : 0;
  if (difference > 0) {
    if (update.status === 'ready') return 'install';
    if (update.status === 'available' && update.version !== dismissedVersion) return 'download';
  }
  return 'check';
}

// Settings → General: how this install gets its updates. Pure, so it is tested.
// A Microsoft Store install is updated by the Store, so it never offers GitHub's downloads.
export function updateControls({ updateFrom, update = {}, platform, signedBuild, settings = {} }, esc, tr) {
  if (updateFrom === 'store') return {
    row: `<div class="muted small">${esc(tr('App updates'))}</div><div class="small muted">${esc(tr('The Microsoft Store keeps InfinityKeys up to date.'))}</div>`,
    buttons: `<button class="btn" data-act="updDownloads">${esc(tr('Open Microsoft Store'))}</button>`
  };
  const head = platform === 'win32'
    ? `<div class="muted small">${esc(tr('App updates'))}</div><div><div class="small muted">${esc(tr('Check for a new Windows release. Downloads are installed manually.'))}</div>`
    : `<div class="muted small" data-i18n="App auto-update">App auto-update</div><div><label class="check" data-style="margin:0"><input type="checkbox" id="setAuto" ${settings.autoUpdate ? 'checked' : ''}> <span data-i18n="Download and install updates automatically (signed builds only)">Download and install updates automatically (signed builds only)</span></label>
          ${signedBuild ? '' : '<div class="small muted" data-i18n="This build is not Developer ID signed, so it never updates itself, whatever this box says. Off by default.">This build is not Developer ID signed, so it never updates itself, whatever this box says. Off by default.</div>'}`;
  return {
    row: `${head}
          <label class="check" data-style="margin:8px 0 0"><input type="checkbox" id="setNotices" ${settings.updateNotices === false ? '' : 'checked'}> <span data-i18n="Tell me when a new version is out (checks GitHub once a day)">Tell me when a new version is out (checks GitHub once a day)</span></label>
          <div class="small muted" id="updMsg">${esc(tr(update.message || ''))}</div></div>`,
    // The download button glows blue while a release is waiting (update.status 'available').
    buttons: `<button class="btn" data-act="updCheck" data-i18n="Check for updates">Check for updates</button>
        <button class="btn${update.status === 'available' ? ' upd-glow' : ''}" data-act="updDownloads" id="updDownloads" ${update.status === 'available' ? '' : 'hidden'}>${esc(tr('Open downloads'))}</button>
        ${update.status === 'ready' ? '<button class="btn primary" data-act="updInstall" data-i18n="Restart &amp; install">Restart &amp; install</button>' : ''}`
  };
}
