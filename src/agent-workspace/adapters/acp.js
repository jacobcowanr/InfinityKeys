// Runs any engine that speaks the Agent Client Protocol (JSON lines over standard input and output) as a confined
// program. It is given a temporary folder, the gateway address with a key that only works there, and one MCP server
// holding InfinityKeys' tools. Chosen over an engine's own SDK because it is an open protocol that lets the client
// mount tools per session, so engines can be swapped without new code here.
import { spawn } from 'node:child_process';
import { HarnessError } from '../harness-error.js';
import { wrapHarness } from '../sandbox.js';
import { startToolServer } from '../tool-server.js';

const START_MS = 45_000, STOP_MS = 2500, LINE_MAX = 32 * 1024 * 1024, OUT_MAX = 2 * 1024 * 1024;
const seed = history => (history.length ? `Earlier in this conversation:\n\n${history.map(m => `${m.role === 'user' ? 'Me' : 'You'}: ${m.text}`).join('\n\n')}\n\nMy new message:\n\n` : '');

/** locate() → { program, args, readable } or { missing: 'node' | 'program' }. prepare(ctx, at) → { args, env }. */
export function acpAdapter({ id, name, version = null, folder = null, locate, prepare }) {
  const capabilities = { streaming: false, tools: true, images: false };
  const find = ctx => {
    if (!ctx.sandbox?.harness) return { state: 'unsupported', code: 'no-sandbox', version, detail: '' };
    const at = locate(ctx); return at.missing ? { state: 'missing', code: `no-${at.missing}`, version, detail: at.detail || '' } : { state: 'ready', code: at.code || 'ready', version: at.version || version, detail: at.detail || '', at };
  };
  return {
    api: 1, id, name, folder, capabilities,
    async check(ctx) { const { at: _at, ...r } = find(ctx); return r; },
    async start(ctx) {
      const found = find(ctx);
      if (found.state === 'unsupported') throw new HarnessError('unsupported', 'A separate agent program can\'t be confined on this computer, so InfinityKeys won\'t run one.');
      if (found.state !== 'ready') throw new HarnessError('missing', `${name} isn't available on this computer.`);
      let turn = null;
      const tools = await startToolServer({ broker: ctx.broker, signal: () => turn });
      let child; const pending = new Map(); let next = 0, dead = false, buf = '', on = null;
      const end = why => { if (dead) return; dead = true; for (const p of pending.values()) p.reject(new HarnessError('stopped', why)); pending.clear(); tools.stop(); };
      const stop = async () => { end('The agent was stopped.'); if (child?.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
      const send = o => { if (!dead) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`); };
      const request = (method, params) => new Promise((resolve, reject) => { if (dead) return reject(new HarnessError('stopped', 'The agent was stopped.')); pending.set(++next, { resolve, reject }); send({ id: next, method, params }); });
      const receive = m => {
        if (m.method && m.id !== undefined) {
          // The engine asks its client for something. Permission questions are InfinityKeys' own, so its are declined.
          return send(m.method === 'session/request_permission' ? { id: m.id, result: { outcome: { outcome: 'cancelled' } } } : { id: m.id, error: { code: -32601, message: 'Not available' } });
        }
        if (m.method === 'session/update') return on?.(m.params?.update || {});
        const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
        if (m.error) p.reject(new HarnessError('engine', String(m.error.data?.message || m.error.message || 'The agent engine reported an error.').slice(0, 500))); else p.resolve(m.result || {});
      };
      try {
        const extra = prepare(ctx, found.at);
        const w = wrapHarness({ program: found.at.program, args: extra.args, readable: found.at.readable, runtime: ctx.runtimeDir, hidden: ctx.hidden, ports: [new URL(ctx.gatewayUrl).port, tools.port] });
        child = spawn(w.cmd, w.args, { cwd: ctx.runtimeDir, detached: true, stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: ctx.runtimeDir, TMPDIR: ctx.runtimeDir, LANG: 'en_US.UTF-8', ...extra.env } });
        child.stdin.on('error', () => {}); child.on('error', () => end('The agent engine could not start.')); child.on('exit', () => end('The agent engine stopped unexpectedly.'));
        child.stdout.setEncoding('utf8'); child.stdout.on('data', d => {
          buf += d; let i;
          while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; } if (m && typeof m === 'object') receive(m); }
          if (buf.length > LINE_MAX) stop();
        });
        let timer; const late = new Promise((_r, reject) => { timer = setTimeout(() => reject(new HarnessError('slow', 'The agent engine took too long to start.')), START_MS); });
        const ready = (async () => {
          const init = await request('initialize', { protocolVersion: 1, clientCapabilities: {} });
          if (init.protocolVersion !== 1) throw new HarnessError('protocol', 'This agent engine uses a different protocol version.');
          const http = init.agentCapabilities?.mcpCapabilities?.http === true;
          const s = await request('session/new', { cwd: ctx.runtimeDir, mcpServers: http ? [{ type: 'http', name: 'infinitykeys', url: tools.url, headers: [{ name: 'Authorization', value: `Bearer ${tools.token}` }] }] : [] });
          return { sessionId: s.sessionId, caps: { streaming: false, tools: http, images: init.agentCapabilities?.promptCapabilities?.image === true } };
        })();
        ready.catch(() => {});
        const { sessionId, caps } = await Promise.race([ready, late]).finally(() => clearTimeout(timer));
        let first = true;
        return {
          get alive() { return !dead; }, capabilities: caps, stop,
          async prompt({ history, text, images = [], system, emit, signal }) {
            if (images.length && !caps.images) throw new HarnessError('no-images', `${name} can't read pictures.`);
            let out = '', gap = false, overflow = false;
            const active = new AbortController(), follow = () => active.abort(signal?.reason);
            if (signal) { if (signal.aborted) follow(); else signal.addEventListener('abort', follow, { once: true }); }
            turn = active.signal;
            on = u => {
              if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
                const t = (gap && out ? '\n\n' : '') + u.content.text; gap = false;
                if (out.length + t.length > OUT_MAX) { overflow = true; stop(); return; }
                out += t; emit({ type: 'text', text: t });
              }
              else if (/^tool_call/.test(u.sessionUpdate || '')) gap = true;
            };
            const lead = first ? `${system ? `${system}\n\n` : ''}${seed(history)}` : ''; first = false;
            const cancel = () => { send({ method: 'session/cancel', params: { sessionId } }); };
            let force, onAbort = null;
            const forced = new Promise(resolve => {
              onAbort = () => { cancel(); force = setTimeout(() => { stop(); resolve({ stopReason: 'cancelled' }); }, STOP_MS); };
              if (active.signal.aborted) onAbort(); else active.signal.addEventListener('abort', onAbort, { once: true });
            });
            try {
              const asked = request('session/prompt', { sessionId, prompt: [{ type: 'text', text: lead + text }, ...images.map(i => ({ type: 'image', mimeType: i.mime, data: i.data }))] });
              if (active.signal.aborted) cancel();
              const r = await Promise.race([asked, forced]);
              if (overflow) throw new HarnessError('too-large', 'The agent engine returned too much text.');
              return { text: out, stopped: active.signal.aborted || r.stopReason === 'cancelled' };
            } catch (e) { if (active.signal.aborted) return { text: out, stopped: true }; throw e; }
            finally {
              clearTimeout(force);
              if (onAbort) active.signal.removeEventListener('abort', onAbort);
              if (signal) signal.removeEventListener('abort', follow);
              active.abort();   // no tool call from this finished turn stays authorized
              if (turn === active.signal) turn = null;
              on = null;
            }
          },
        };
      } catch (e) { await stop(); throw e; }
    },
  };
}
