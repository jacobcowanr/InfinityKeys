// Main-process logging that can never crash the app. When InfinityKeys is launched detached (Finder,
// `open`, a closed terminal), stdout/stderr may be a closed pipe; a plain console.log then throws
// EPIPE as an uncaught exception and Electron shows a crash dialog. These guards swallow that.
const isPipeError = (e) => e && (e.code === 'EPIPE' || e.code === 'ERR_STREAM_DESTROYED' || e.code === 'EBADF');

// onOther: what to do with any other uncaught exception (main passes Electron's usual error dialog).
export function installPipeGuards(proc = process, onOther = null) {
  for (const s of [proc.stdout, proc.stderr]) {
    if (!s || s.__ikGuarded) continue;
    s.on('error', (e) => { if (isPipeError(e)) return; });   // ignore broken pipes; nothing else is written here
    s.__ikGuarded = true;
  }
  if (!proc.__ikPipeHandler) {
    proc.on('uncaughtException', (e) => {
      if (isPipeError(e)) return;                            // a dead stdout is not a reason to crash
      if (onOther) { try { onOther(e); } catch { /* ignore */ } return; }
      throw e;
    });
    proc.__ikPipeHandler = true;
  }
}

export function log(...args) {
  try {
    const s = process.stdout;
    if (!s || s.destroyed || s.writableEnded || !s.writable) return;
    s.write(args.map(String).join(' ') + '\n');
  } catch { /* never let logging crash the app */ }
}

export { isPipeError };
