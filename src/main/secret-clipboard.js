// Copying secrets and watching the clipboard. Electron's clipboard.readText() and writeText() return promises,
// so every call here is awaited: comparing the promise itself with the copied text never matches.

/** Windows can hand multi-line text back with \r\n. */
const sameText = (a, b) => String(a ?? '').replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');

/** Returns copyThenClear(text): copies a secret, then clears it after clearMs() unless something else was copied since. */
export function createSecretCopy({ clipboard, clearMs }) {
  let timer = null;
  return async function copyThenClear(text) {
    const v = String(text ?? '');
    await clipboard.writeText(v);
    clearTimeout(timer);   // only the latest copy can still be on the clipboard
    const ms = clearMs();
    if (ms) timer = setTimeout(async () => {
      try { if (sameText(await clipboard.readText(), v)) clipboard.clear(); } catch { /* clipboard unavailable */ }
    }, ms);
    return true;
  };
}

/** Calls onText(text) when the clipboard text changes. What is there at the start is not reported. */
export function createClipboardWatcher({ clipboard, onText, intervalMs = 1500 }) {
  let timer = null, last = null;   // last is null until the first successful read
  function stop() { clearInterval(timer); timer = null; }
  function start() {
    stop();
    last = null;
    const poll = async () => {
      let text;
      try { text = String(await clipboard.readText() || ''); } catch { return; }
      if (timer !== mine) return;   // stopped or restarted during the read
      const changed = last !== null && text !== last;
      last = text;
      if (changed) onText(text);
    };
    const mine = timer = setInterval(poll, intervalMs);
    poll();
  }
  return { start, stop };
}
