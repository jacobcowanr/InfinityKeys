// DeepSeek Harness (MIT, github.com/deepseek-ai/deepseek-harness), run from the owner's own install through its "acp"
// profile. It isn't bundled: it is about 1.3 GB and its makers call it an experimental preview. Its own tools,
// telemetry, account, web access, plugins and subagents are switched off below; the sandbox and the gateway still hold
// if a newer version names one of them differently. It never sees ~/.dsh: every start gets an empty settings folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acpAdapter } from './acp.js';
import { findNode } from '../node-runtime.js';

export const DSH_TESTED = '0.2.2-rc.5', DSH_INSTALL_DIR = '.local/share/infinitykeys-dsh';
const PKG = path.join('node_modules', '@deepseek-ai', 'dsh');
export const DSH_OFF = ['session-telemetry-otel', 'otel', 'plugin-package-inventory-deepseek', 'remote-access', 'deepseek-account', 'llm-deepseek-account', 'llm-pi-ai', 'command-feedback',
  'bash-sandbox', 'pwsh-sandbox', 'tool-bash', 'tool-pwsh', 'tool-jobs', 'tool-fs', 'tool-fs-search', 'tool-working-directory', 'agent-instructions', 'skill-filesystem', 'tool-skill',
  'agent-team', 'tool-agent-team', 'tool-subagent-control', 'tool-subagent', 'tool-subagent-fork', 'tool-workflow', 'workflow-ptc', 'ptc-runtime', 'web', 'web-search-deepseek', 'web-deepseek-api',
  'web-fetch-http', 'tool-web', 'fs-sandbox', 'sandbox', 'permission', 'plugin-manager', 'config-editor', 'hmr', 'session-title', 'session-title-llm', 'tool-goal', 'goal', 'goal-round-driver', 'command-goal', 'tool-todo', 'mcp-resources'];

/** The installed package: InfinityKeys' own install folder first, then wherever a "dsh" command points. */
export function findDsh({ home = os.homedir(), env = process.env } = {}) {
  const places = [path.join(home, DSH_INSTALL_DIR, PKG)];
  for (const d of [...(env.PATH || '').split(path.delimiter), path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(path.isAbsolute))
    try { const real = fs.realpathSync(path.join(d, 'dsh')), i = real.lastIndexOf(PKG + path.sep); if (i > 0) places.push(real.slice(0, i + PKG.length)); } catch {}
  for (const dir of places) {
    try {
      const real = fs.realpathSync(dir), j = JSON.parse(fs.readFileSync(path.join(real, 'package.json'), 'utf8')), bin = path.join(real, 'lib', 'bin.js');
      if (j.name === '@deepseek-ai/dsh' && fs.existsSync(bin)) return { bin, version: String(j.version), engines: j.engines?.node, modules: real.slice(0, real.lastIndexOf(path.join('node_modules', '@deepseek-ai')) + 'node_modules'.length) };
    } catch {}
  }
  return null;
}

export function dshAdapter() {
  return acpAdapter({
    id: 'dsh', name: 'DeepSeek Harness',
    locate() {
      const d = findDsh(); if (!d) return { missing: 'program' };
      const n = findNode({ range: d.engines || '>=24' }); if (!n) return { missing: 'node', detail: d.engines || '' };
      return { program: n.path, args: [d.bin], readable: [n.root, d.modules], version: d.version, code: d.version === DSH_TESTED ? 'ready' : 'untested' };
    },
    prepare(ctx, at) {
      const patch = path.join(ctx.runtimeDir, 'infinitykeys.yml');
      fs.writeFileSync(patch, DSH_OFF.map(id => `- id: ${id}\n  disabled: true\n`).join(''), { mode: 0o600 });
      return { args: [...at.args, '--profile', 'acp', '--patch', patch], env: { DSH_HOME: path.join(ctx.runtimeDir, 'dsh'), DSH_TELEMETRY_MODE: 'DISABLED', DEEPSEEK_BASE_URL: `${ctx.gatewayUrl}/deepseek`, DEEPSEEK_API_KEY: ctx.key } };
    },
  });
}
