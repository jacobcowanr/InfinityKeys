import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

/**
 * Assert POSIX permission bits (e.g. 0o600). Windows has no owner/group/other modes: fs.stat reports
 * 0o666 or 0o444 whatever chmod was asked for, and privacy there comes from the user-profile ACLs.
 * So the bits are checked on macOS and Linux only.
 */
export function assertMode(p, mode, msg) {
  if (process.platform === 'win32') return;
  assert.equal(fs.statSync(p).mode & 0o777, mode, msg);
}

/** A POSIX sh to run: /bin/sh, or Git for Windows' sh.exe on Windows. null when there is none. */
export function posixShell() {
  if (process.platform !== 'win32') return '/bin/sh';
  const dirs = [...(process.env.PATH || '').split(path.delimiter),
    ...['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)'].flatMap(v => (process.env[v] ? [path.join(process.env[v], 'Git', 'bin'), path.join(process.env[v], 'Git', 'usr', 'bin')] : []))];
  for (const d of dirs) { const f = d && path.join(d, 'sh.exe'); if (f && fs.existsSync(f)) return f; }
  return null;
}

export function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infinitykeys-test-'));
  process.env.INFINITYKEYS_HOME = dir;
  process.env.INFINITYKEYS_KEYSTORE = 'file';
  return dir;
}

/** Tiny HTTP server: handler(req, body) -> { status, body, headers } */
export function mockServer(handler) {
  return new Promise(resolve => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', async () => {
        const body = Buffer.concat(chunks).toString();
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        const r = await handler(req, body);
        res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json', ...(r.headers || {}) });
        if (r.stream) { for (const part of r.stream) { res.write(part); await new Promise(x => setTimeout(x, 5)); } res.end(); }
        else res.end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {}));
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise(r => srv.close(r)) }));
  });
}
