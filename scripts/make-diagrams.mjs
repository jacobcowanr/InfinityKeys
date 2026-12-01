// Dev only: draws the 3D (isometric) diagrams in docs/diagrams/*.svg. Pure SVG, no dependencies, no network.
// Usage: node scripts/make-diagrams.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || 'docs/diagrams';
fs.mkdirSync(OUT, { recursive: true });
const K = 0.8660254;   // cos(30deg): half-width of an isometric square of side 1
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const PAL = {
  cyan:   { top: '#8ff3ff', left: '#1aa6d6', right: '#0b6a98', glow: '#38d9f5' },
  purple: { top: '#cfb3ff', left: '#7b4be0', right: '#47289a', glow: '#8b5cf6' },
  green:  { top: '#9affc8', left: '#22b573', right: '#10724a', glow: '#34d399' },
  amber:  { top: '#ffe493', left: '#e0a21c', right: '#946508', glow: '#fbbf24' },
  red:    { top: '#ffa3b0', left: '#e03a55', right: '#901d33', glow: '#fb5a73' },
  slate:  { top: '#c3cdee', left: '#5f6fa8', right: '#38436f', glow: '#8ea0d8' },
  indigo: { top: '#b3c0ff', left: '#4f63e8', right: '#2a379c', glow: '#6d83ff' },
};

function defs() {
  const g = Object.entries(PAL).map(([n, c]) => `
    <linearGradient id="${n}-top" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="${c.top}"/><stop offset="1" stop-color="${c.top}" stop-opacity=".85"/></linearGradient>
    <linearGradient id="${n}-left" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.left}"/><stop offset="1" stop-color="${c.right}"/></linearGradient>
    <linearGradient id="${n}-right" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.right}"/><stop offset="1" stop-color="#0a0d26"/></linearGradient>
    <marker id="arr-${n}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${c.glow}"/></marker>`).join('');
  return `<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#060a1c"/><stop offset="1" stop-color="#140b36"/></linearGradient>
    <radialGradient id="neb1" cx=".12" cy=".1" r=".6"><stop offset="0" stop-color="#38d9f5" stop-opacity=".16"/><stop offset="1" stop-color="#38d9f5" stop-opacity="0"/></radialGradient>
    <radialGradient id="neb2" cx=".92" cy=".95" r=".6"><stop offset="0" stop-color="#8b5cf6" stop-opacity=".22"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></radialGradient>
    <filter id="blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>
    <filter id="blur3" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter>${g}
  </defs>`;
}

function backdrop(w, h, title, subtitle) {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let stars = '';
  for (let i = 0; i < 90; i++) stars += `<circle cx="${(rnd() * w).toFixed(1)}" cy="${(rnd() * h).toFixed(1)}" r="${(rnd() * 1.3 + 0.3).toFixed(2)}" fill="#fff" opacity="${(rnd() * 0.6 + 0.15).toFixed(2)}"/>`;
  return `<rect width="${w}" height="${h}" fill="url(#bg)"/><rect width="${w}" height="${h}" fill="url(#neb1)"/><rect width="${w}" height="${h}" fill="url(#neb2)"/>${stars}
  <text x="48" y="62" font-family="${FONT}" font-size="28" font-weight="700" fill="#fff">${esc(title)}</text>
  <text x="48" y="92" font-family="${FONT}" font-size="15" fill="#9fb0e0">${esc(subtitle)}</text>
  <text x="${w - 36}" y="${h - 24}" text-anchor="end" font-family="${FONT}" font-size="12" fill="#6d7bb0">InfinityKeys · by Jacob Cowan · MIT</text>`;
}

/** An isometric block. (x, y) is the centre of its top face; L is the side of the square footprint; h its height. */
function block({ x, y, L, h, pal, deco, title, sub = [], side = false, titleSize = 17 }) {
  const c = PAL[pal], hw = K * L;
  const top = `${x},${y - L / 2} ${x + hw},${y} ${x},${y + L / 2} ${x - hw},${y}`;
  const left = `${x - hw},${y} ${x},${y + L / 2} ${x},${y + L / 2 + h} ${x - hw},${y + h}`;
  const right = `${x},${y + L / 2} ${x + hw},${y} ${x + hw},${y + h} ${x},${y + L / 2 + h}`;
  const floor = `${x},${y + h + 6 - L / 2} ${x + hw * 1.15},${y + h + 6} ${x},${y + h + 6 + L / 2} ${x - hw * 1.15},${y + h + 6}`;
  const fs = Math.min(L * 0.21, (L * 0.86) / (deco.length * 0.7));
  let t = '';
  if (title) {
    const lines = [`<text font-family="${FONT}" font-size="${titleSize}" font-weight="700" fill="#fff" %A% %Y%>${esc(title)}</text>`];
    sub.forEach((s) => lines.push(`<text font-family="${FONT}" font-size="13" fill="#9fb0e0" %A% %Y%>${esc(s)}</text>`));
    const bx = side ? x + hw + 18 : x, anchor = side ? 'start' : 'middle';
    let ty = side ? y - 2 : y + L / 2 + h + 28;
    lines.forEach((ln, i) => { t += ln.replace('%A%', `text-anchor="${anchor}"`).replace('%Y%', `x="${bx}" y="${ty}"`); ty += i === 0 ? 20 : 17; });
  }
  return `<g>
    <polygon points="${floor}" fill="${c.glow}" opacity=".45" filter="url(#blur)"/>
    <polygon points="${left}" fill="url(#${pal}-left)"/><polygon points="${right}" fill="url(#${pal}-right)"/>
    <polygon points="${top}" fill="url(#${pal}-top)" stroke="#fff" stroke-opacity=".5" stroke-width="1"/>
    <polyline points="${x - hw},${y} ${x - hw},${y + h} ${x},${y + L / 2 + h} ${x + hw},${y + h} ${x + hw},${y}" fill="none" stroke="${c.glow}" stroke-opacity=".7" stroke-width="1.2"/>
    <g transform="matrix(${K} .5 ${-K} .5 ${x} ${y})"><text x="0" y="0" text-anchor="middle" dominant-baseline="central" font-family="${FONT}" font-size="${fs.toFixed(1)}" font-weight="800" letter-spacing=".5" fill="#0b1030" fill-opacity=".85">${esc(deco)}</text></g>
    ${t}
  </g>`;
}

/** A glowing, optionally animated connector. d is a full SVG path. */
function link(d, pal, { dash = true, arrow = true, start = false } = {}) {
  const c = PAL[pal].glow;
  const anim = dash ? `stroke-dasharray="9 7"><animate attributeName="stroke-dashoffset" from="32" to="0" dur="1.4s" repeatCount="indefinite"/></path>` : '></path>';
  return `<path d="${d}" fill="none" stroke="${c}" stroke-width="7" opacity=".25" filter="url(#blur3)"/>
  <path d="${d}" fill="none" stroke="${c}" stroke-width="2.4" ${arrow ? `marker-end="url(#arr-${pal})"` : ''} ${start ? `marker-start="url(#arr-${pal})"` : ''} ${anim}`;
}
const tag = (x, y, text, pal = 'cyan', anchor = 'middle') =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="13" font-weight="600" fill="${PAL[pal].glow}">${esc(text)}</text>`;
const svg = (w, h, body, title, subtitle, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">${defs()}${backdrop(w, h, title, subtitle)}${body}</svg>\n`;
const save = (name, s) => { fs.writeFileSync(path.join(OUT, name), s); console.log('saved', name); };

// ---------------------------------------------------------------- 1. architecture
{
  const W = 1200, H = 820;
  const agentY = [250, 380, 510], provY = [250, 380, 510];
  let b = '';
  // connectors first, so the blocks sit on top
  agentY.forEach((y) => { b += link(`M 218 ${y} C 330 ${y}, 380 300, 470 300`, 'cyan'); });
  provY.forEach((y) => { b += link(`M 690 300 C 800 300, 850 ${y}, 972 ${y}`, 'cyan'); });
  b += link('M 580 190 L 580 228', 'indigo', { dash: true });
  b += link('M 580 478 L 580 548', 'purple');
  b += link('M 372 640 L 448 640', 'green');
  b += link('M 828 640 L 712 640', 'amber');
  b += link('M 175 590 C 200 640, 250 640, 280 640', 'green');
  b += tag(344, 238, 'HTTP /v1 + your ik- key', 'cyan');
  b += tag(836, 238, 'real provider key, added by the gateway', 'cyan');
  b += tag(596, 520, 'reads keys in memory', 'purple', 'start');
  b += tag(150, 176, 'YOUR AGENTS', 'slate');
  b += tag(1040, 176, 'AI PROVIDERS', 'indigo');
  const blocks = [
    { x: 580, y: 140, L: 76, h: 28, pal: 'indigo', deco: 'PHONE', title: 'Phone dashboard', sub: ['/ui over Tailscale, passcode login'], side: true },
    ...[['CLAUDE', 'Claude Code'], ['CODEX', 'Codex CLI'], ['CURSOR', 'Cursor, Hermes…']].map(([d, t], i) => ({ x: 150, y: agentY[i], L: 66, h: 24, pal: 'slate', deco: d, title: t, titleSize: 15 })),
    { x: 580, y: 300, L: 132, h: 56, pal: 'cyan', deco: 'GATEWAY', title: 'Local gateway', sub: ['127.0.0.1:8790 · universal key', 'fails over inside the same request'] },
    ...[['GROQ', 'Groq'], ['OPENROUTER', 'OpenRouter'], ['ANTHROPIC', 'Anthropic, OpenAI…']].map(([d, t], i) => ({ x: 1040, y: provY[i], L: 66, h: 24, pal: 'indigo', deco: d, title: t, titleSize: 15 })),
    { x: 270, y: 640, L: 86, h: 34, pal: 'green', deco: 'MCP', title: 'MCP server', sub: ['Allow / Deny before a raw secret'] },
    { x: 580, y: 640, L: 124, h: 50, pal: 'purple', deco: 'VAULT', title: 'Encrypted vault', sub: ['AES-256-GCM · vault.enc'] },
    { x: 900, y: 640, L: 86, h: 34, pal: 'amber', deco: 'KEYCHAIN', title: 'macOS Keychain', sub: ['holds the vault data key'] },
  ];
  b += blocks.sort((p, q) => p.y - q.y).map(block).join('');
  save('architecture.svg', svg(W, H, b, 'How InfinityKeys fits together', 'Agents use one local gateway. Real keys stay in the vault.', 'Diagram: agents connect to a local gateway, which uses the encrypted vault and forwards to AI providers'));
}

// ---------------------------------------------------------------- 2. failover
{
  const W = 1200, H = 600, Y = 270;
  let b = '';
  b += link(`M 205 ${Y + 8} L 352 ${Y + 8}`, 'cyan');
  b += link(`M 492 ${Y - 40} C 540 150, 590 150, 640 ${Y - 40}`, 'red');
  b += link(`M 780 ${Y - 40} C 830 150, 880 150, 930 ${Y - 40}`, 'amber');
  b += `<path d="M 1010 ${Y + 150} C 900 470, 300 470, 150 ${Y + 150}" fill="none" stroke="${PAL.green.glow}" stroke-width="2.4" marker-end="url(#arr-green)" stroke-dasharray="9 7"><animate attributeName="stroke-dashoffset" from="32" to="0" dur="1.4s" repeatCount="indefinite"/></path>`;
  b += tag(278, Y - 6, 'request', 'cyan');
  b += tag(566, 138, '402 · out of credits', 'red');
  b += tag(856, 138, '429 · rate-limited', 'amber');
  b += tag(580, 500, '200 OK · the agent never noticed', 'green');
  const blocks = [
    { x: 140, y: Y, L: 84, h: 32, pal: 'slate', deco: 'AGENT', title: 'Your agent', sub: ['sends one request'] },
    { x: 420, y: Y, L: 100, h: 40, pal: 'red', deco: 'KEY 1', title: 'Groq main', sub: ['no credits, parked 10 min'] },
    { x: 710, y: Y, L: 100, h: 40, pal: 'amber', deco: 'KEY 2', title: 'OpenRouter', sub: ['rate-limited, cooling down'] },
    { x: 1000, y: Y, L: 100, h: 40, pal: 'green', deco: 'KEY 3', title: 'Cerebras', sub: ['answers the request'] },
  ];
  b += blocks.map(block).join('');
  b += `<text x="${W / 2}" y="${H - 52}" text-anchor="middle" font-family="${FONT}" font-size="15" fill="#9fb0e0">The gateway moves to the next key in your fallback chain inside the same request, so the session keeps going.</text>`;
  save('failover.svg', svg(W, H, b, 'Failover inside one request', 'When a key fails, the next key in the chain answers. Nothing is retried by the agent.', 'Diagram: a request fails over from key 1 to key 2 to key 3 and returns 200 OK'));
}

// ---------------------------------------------------------------- 3. layers
{
  const W = 1200, H = 910, X = 330;
  const layers = [
    { pal: 'cyan', deco: 'AGENT KEYS', title: '1  Agents never hold a real key', sub: 'They use a unique ik- key (budget, expiry, revoke) or the universal key.' },
    { pal: 'green', deco: 'APPROVAL', title: '2  Asking for a raw secret needs your OK', sub: 'An Allow / Deny dialog on your Mac. No answer in 60 seconds counts as Deny.' },
    { pal: 'amber', deco: 'LOCK', title: '3  Touch ID or app passcode', sub: 'The app opens locked, hides everything while locked and denies approvals.' },
    { pal: 'purple', deco: 'VAULT', title: '4  AES-256-GCM encrypted vault', sub: 'vault.enc on disk. Unique keys are stored only as SHA-256 hashes.' },
    { pal: 'indigo', deco: 'KEYCHAIN', title: '5  Data key in the macOS Keychain', sub: 'Optional vault passphrase seals it. Not bound to the app: see SECURITY.md.' },
  ];
  const y0 = 200, step = 140;
  let b = '';
  b += `<line x1="${X}" y1="${y0 - 36}" x2="${X}" y2="${y0 + step * 4 + 44}" stroke="#38d9f5" stroke-opacity=".5" stroke-width="2" stroke-dasharray="3 7"/>`;
  layers.forEach((l, i) => {
    const y = y0 + i * step;
    b += block({ x: X, y, L: 190, h: 24, pal: l.pal, deco: l.deco });
    b += `<line x1="${X + K * 190 + 8}" y1="${y + 8}" x2="${X + K * 190 + 60}" y2="${y + 8}" stroke="${PAL[l.pal].glow}" stroke-width="1.6"/>
    <circle cx="${X + K * 190 + 60}" cy="${y + 8}" r="3.5" fill="${PAL[l.pal].glow}"/>
    <text x="${X + K * 190 + 76}" y="${y + 4}" font-family="${FONT}" font-size="19" font-weight="700" fill="#fff">${esc(l.title)}</text>
    <text x="${X + K * 190 + 76}" y="${y + 28}" font-family="${FONT}" font-size="14" fill="#9fb0e0">${esc(l.sub)}</text>`;
  });
  save('security-layers.svg', svg(W, H, b, 'What stands between an agent and your keys', 'Five layers, top to bottom. A request for a raw secret has to get through all of them.', 'Diagram: five security layers from agent keys down to the macOS Keychain'));
}
