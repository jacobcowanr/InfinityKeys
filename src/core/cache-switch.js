// Prompt caches belong to one provider account and model. When a conversation moves to another key or model, what the
// old one had cached is read again at full price. This notices the move and counts those tokens; pricing.js prices them.
// Conversations are recognised in memory only, by a hash that is never written anywhere. Logs get a random run ID.
import crypto from 'node:crypto';

/** The shortest cache lifetime providers commonly give. After a longer pause the old cache may have expired by itself. */
export const CACHE_WARM_MS = 300_000;

const MARKERS = new Set(['cache_control', 'prompt_cache_breakpoint']);   // clients move these from turn to turn
const PER_REQUEST = /^x-anthropic-billing-header:/;                      // a client's own line, new on each request

/** The text of a message or system prompt, whichever way the client wrote it. */
function textOf(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(textOf).filter(s => s && !PER_REQUEST.test(s)).join('\n');
  if (!c || typeof c !== 'object') return '';
  if (typeof c.text === 'string') return c.text;
  if (Array.isArray(c.parts)) return textOf(c.parts);
  return JSON.stringify(c, (k, v) => (MARKERS.has(k) ? undefined : v));
}

/** What stays the same through a conversation, and how long it is by now. null when the request doesn't carry it. */
function conversationOf(body) {
  if (!body || typeof body !== 'object' || body.previous_response_id) return null;
  const list = [body.messages, body.contents, typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : body.input].find(Array.isArray);
  const first = list ? list.findIndex(m => m?.role === 'user') : -1;
  if (first < 0) return null;
  const said = m => textOf(m?.content ?? m?.parts);
  const system = [body.system, body.instructions, body.systemInstruction ?? body.system_instruction].map(textOf);
  return { opening: [...system, ...list.slice(0, first).map(said), said(list[first])], turns: list.length };
}

export function createSwitchTracker({ now = Date.now, max = 500 } = {}) {
  const conversations = new Map();   // hash -> { run, turns, at, target, cached }, least recently used first

  /**
   * Note one answered request. Returns null when it can't be compared, else { run, switched: false } or
   * { run, switched: 'failover' | 'route', from: { provider, key, model }, rebuilt }, where rebuilt is the number of
   * tokens the last provider had cached and this one had to read again, or null when that isn't known.
   */
  function observe({ agent, session = '', body, target, usage, failover = false }) {
    const c = usage && !usage.estimated ? conversationOf(body) : null;
    if (!c) return null;
    const id = crypto.createHash('sha256').update(JSON.stringify([agent, session, c.opening])).digest('hex');
    const last = conversations.get(id);
    if (last && c.turns <= last.turns) return null;   // a retry, or another chat that began the same way
    const run = last?.run || crypto.randomBytes(8).toString('hex');
    // Many providers cache by themselves without saying so: they leave out what they wrote, or report it as 0. Only
    // Anthropic counts every write, so elsewhere a zero means unknown, and anything else is the least it had cached.
    const cacheTotal = (usage.cacheRead || 0) + (usage.cacheWrite || 0);
    const cached = cacheTotal || (target.provider === 'anthropic' && usage.cacheRead != null && usage.cacheWrite != null) ? cacheTotal : null;
    conversations.delete(id);
    conversations.set(id, { run, turns: c.turns, at: now(), target, cached });
    if (conversations.size > max) conversations.delete(conversations.keys().next().value);
    if (!last || (last.target.keyId === target.keyId && last.target.model === target.model)) return { run, switched: false };
    const counted = last.cached != null && usage.cacheRead != null && now() - last.at <= CACHE_WARM_MS;
    return { run, switched: failover ? 'failover' : 'route', from: { provider: last.target.provider, key: last.target.keyName, model: last.target.model },
      rebuilt: counted ? Math.max(0, Math.min(last.cached, usage.tokensIn) - usage.cacheRead) : null };
  }

  return { observe };
}
