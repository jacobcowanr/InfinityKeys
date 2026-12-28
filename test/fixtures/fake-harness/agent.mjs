// A minimal Agent Client Protocol engine for tests: it talks only to the gateway it is given, and uses one mounted tool.
import fs from 'node:fs';
import readline from 'node:readline';
const say = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
let mcp = null, stop = null; const turns = [];
const rpc = async (method, params) => { const r = await fetch(mcp.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...Object.fromEntries(mcp.headers.map(h => [h.name, h.value])) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const t = await r.text(); return JSON.parse(t.match(/^data: (.*)$/m)?.[1] || t).result; };
async function prompt(id, params) {
  const text = params.prompt.map(p => p.text || '').join('\n'); turns.push(text); stop = new AbortController();
  try {
    if (text.includes('PROBE')) {
      const t = f => { try { return String(f()).slice(0, 40); } catch (e) { return e.code; } };
      const out = { vault: t(() => fs.readFileSync(text.match(/PROBE (.*)/)[1], 'utf8')), env: Object.keys(process.env).filter(k => /KEY|TOKEN|SECRET/.test(k)), direct: await fetch('http://1.1.1.1/', { signal: AbortSignal.timeout(1500) }).then(() => 'open', e => e.cause?.code || e.name) };
      say({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(out) } } } });
      return say({ id, result: { stopReason: 'end_turn' } });
    }
    if (text.includes('CRASH')) process.exit(3);
    let extra = '';
    if (text.includes('USE TOOL')) { const r = await rpc('tools/call', { name: 'read_file', arguments: { path: 'a.txt' } }); extra = r.content[0].text; }
    const r = await fetch(`${process.env.MY_URL}/chat/completions`, { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.MY_KEY}` }, body: JSON.stringify({ model: 'whatever-i-like', stream: true, messages: [{ role: 'user', content: `${turns.length}|${text}|${extra}` }] }) });
    const body = await r.text(); let answer = '';
    if (!r.ok) return say({ id, error: { code: -32000, message: `model refused: ${r.status}` } });
    for (const m of body.matchAll(/^data: (\{.*\})$/gm)) answer += JSON.parse(m[1]).choices?.[0]?.delta?.content || '';
    say({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } } });
    say({ id, result: { stopReason: 'end_turn' } });
  } catch { say({ id, result: { stopReason: 'cancelled' } }); }
}
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') say({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: false } } } });
  else if (m.method === 'session/new') { mcp = m.params.mcpServers[0]; say({ id: m.id, result: { sessionId: 's' } }); }
  else if (m.method === 'session/prompt') prompt(m.id, m.params);
  else if (m.method === 'session/cancel') stop?.abort();
}).on('close', () => process.exit(0));
