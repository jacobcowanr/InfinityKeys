// Dev only: drives the running demo app over the DevTools protocol and saves one PNG per view.
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const list = await (await fetch('http://localhost:9335/json')).json();
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => { ws.onopen = r; });
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
await send('Emulation.setFocusEmulationEnabled', { enabled: true });   // hidden windows throttle otherwise
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
// Even the demo vault's universal key must not appear in a public screenshot, not even the app's masked
// "ik-abcd…wxyz" form. Blank every ik- key on the page (text, inputs, code snippets), then refuse to save
// if one is still visible.
// Not preceded by a word or path character, so the temp folder name /tmp/ik-shots.* is not mistaken for a key.
const IK = String.raw`(?<![A-Za-z0-9_\-/.])ik-[A-Za-z0-9_\-]{2,}[A-Za-z0-9_\-.…]*`;
const hideUniversalKey = () => ev(`(() => {
  const has = new RegExp(${JSON.stringify(IK)}), all = new RegExp(${JSON.stringify(IK)}, 'g'), dots = '•'.repeat(10);
  const uk = document.querySelector('#ukey'); if (uk) uk.textContent = dots;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (has.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(all, dots);
  for (const el of document.querySelectorAll('input, textarea')) if (has.test(el.value)) el.value = el.value.replace(all, dots);
  return has.test(document.body.innerText) || [...document.querySelectorAll('input, textarea')].some(el => has.test(el.value)) ? 'KEY VISIBLE' : 'clean';
})()`);
const shot = async (name) => {
  if (await hideUniversalKey() !== 'clean') { console.error(`ABORT: a universal key is still visible on ${name}`); process.exit(1); }
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(out, name), Buffer.from(r.result.data, 'base64')); console.log('saved', name);
};
const go = async (view) => { await ev(`document.querySelector('#nav [data-view="${view}"]').click()`); await wait(900); };
await ev(`document.documentElement.scrollTop = 0`);

await go('vault'); await shot('vault.png');
await go('universal'); await shot('universal-key.png');
await go('providers'); await shot('free-providers.png');
await go('monitor'); await shot('agent-review.png');
await go('agents');
// The snippets contain this machine's build path and the throwaway data folder. Swap them for what a normal
// install shows, in the captured page only, so no home path or temp path reaches a public screenshot.
await ev(`(() => {
  const app = /\\/Users\\/[^"\\s]+?\\/InfinityKeys\\.app/g;
  // Running from source shows the dev Electron binary and the source checkout; show the installed-app paths instead.
  const devBin = /\\/Users\\/[^"\\s]+?\\/node_modules\\/electron\\/dist\\/Electron\\.app\\/Contents\\/MacOS\\/Electron/g;
  const devMcp = /\\/Users\\/[^"\\s]+?\\/src\\/mcp\\/server\\.js/g;
  const fix = (t) => t.replace(devBin, '/Applications/InfinityKeys.app/Contents/MacOS/InfinityKeys')
    .replace(devMcp, '/Applications/InfinityKeys.app/Contents/Resources/app/src/mcp/server.js')
    .replace(app, '/Applications/InfinityKeys.app').replace(/\\/tmp\\/ik-shots\\.[A-Za-z0-9]+\\/home/g, '~/.infinitykeys');
  const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const t = fix(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; }
  return document.querySelector('main').innerText.includes('/Users/') ? 'STILL HAS /Users/' : 'clean';
})()`).then(r => { if (r !== 'clean') { console.error('ABORT: a local path is still on the page'); process.exit(1); } });
await shot('connect-agent.png');
await ev(`document.querySelector('[data-view="settings"]').click()`); await wait(900);
await ev(`(document.querySelector('#appearancePanel, [data-section=appearance]') || [...document.querySelectorAll('h2')].find(h => /appearance/i.test(h.textContent)))?.scrollIntoView()`); await wait(500);
await shot('appearance.png');
ws.close();
