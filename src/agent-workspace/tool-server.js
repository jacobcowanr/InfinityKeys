// The broker's tools as a small MCP server on this computer, for engines that run as their own program. The port and
// the token are new for every engine start and end with it.
import crypto from 'node:crypto';
import http from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const MAX_CONCURRENT_CALLS = 4;

/** signal(): the running turn's AbortSignal; null when no turn is running, and then nothing is run. */
export async function startToolServer({ broker, signal }) {
  const ticket = crypto.randomBytes(32).toString('hex'), want = Buffer.from(`Bearer ${ticket}`);
  const refuse = (res, code) => { res.writeHead(code); res.end(); };
  let running = 0;
  const server = http.createServer(async (req, res) => {
    const got = Buffer.from(String(req.headers.authorization || ''));
    if (req.headers.origin || req.headers.host !== `127.0.0.1:${server.address()?.port}`) return refuse(res, 403);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return refuse(res, 401);
    const mcp = new Server({ name: 'infinitykeys', version: '1' }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await broker.definitions()).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
    mcp.setRequestHandler(CallToolRequestSchema, async r => {
      if (running >= MAX_CONCURRENT_CALLS) {
        return { content: [{ type: 'text', text: 'Too many tool requests are running at once. Wait for one to finish.' }], isError: true };
      }
      running++;
      try {
        const s = signal();
        const out = s === null ? { ok: false, text: 'No chat turn is running.' } : await broker.call(r.params.name, r.params.arguments, { signal: s });
        return { content: [{ type: 'text', text: out.text }], isError: !out.ok };
      } finally { running--; }
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { transport.close(); mcp.close(); });
    try { await mcp.connect(transport); await transport.handleRequest(req, res); } catch { if (!res.headersSent) refuse(res, 500); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/mcp`, port, token: ticket, stop: () => new Promise(r => { server.close(() => r()); server.closeAllConnections(); }) };
}
