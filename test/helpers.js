import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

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
