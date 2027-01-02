// "Remove all data": clears what you inserted (API keys, cloud credentials and the fallback chain
// that points at them) from the current profile. Settings (theme, port, passcodes, the universal key,
// network and backup settings…) are never touched.
//
// Optional extras (off by default): scoped keys, and history (spend, audit trail, gateway log,
// monitor reports, response cache).
//
// Safety: unless told not to, an encrypted copy of vault.enc is made and size-checked BEFORE anything is
// removed; if the copy can't be made, nothing is removed. The copy is still encrypted with the vault key,
// so restoring it (quit the app, copy it back over vault.enc) only works while that key is unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { vaultFile, home, auditFile, remoteAuditFile, gatewayLogFile, cacheStatsFile, remindersStateFile, serverUseFile } from './paths.js';
import { cacheClear } from './cache.js';
import { forgetPerformance } from './performance.js';
import { forgetUsage } from './usage.js';
import { clearConnections } from './remote-connections.js';

export const CONFIRM_PHRASE = 'REMOVE ALL';

/** What a removal would delete, as counts only (no secrets). */
export function previewRemoveAll(vault) {
  const d = vault.read();
  return {
    keys: d.keys.length,
    credentials: (d.credentials || []).length,
    oauthTokens: (d.oauthTokens || []).length,
    chain: d.chain.length,
    scopedKeys: (d.scopedKeys || []).length,
    remoteConnections: d.remote.connections.length,
    reports: (d.reports || []).length,
    history: ['usage.json', 'audit.jsonl', 'audit.1.jsonl', 'audit-remote.jsonl', 'audit-remote.1.jsonl', 'gateway-log.jsonl', 'agent-chats'].filter(f => fs.existsSync(path.join(home(), f))).length > 0
      || (d.reports || []).length > 0
  };
}

const stamp = (now) => now.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);

/**
 * Remove everything the user inserted from the current profile.
 * opts: { confirm, keepSafetyCopy = true, scopedKeys = false, history = false, now }
 * Returns { removed: {keys, credentials, chain, scopedKeys}, history: boolean, safetyCopy: absolute path | null }.
 */
export function removeAllData(vault, { confirm, keepSafetyCopy = true, scopedKeys = false, history = false, now = new Date() } = {}) {
  if (confirm !== CONFIRM_PHRASE) throw new Error(`Type ${CONFIRM_PHRASE} to confirm`);
  const before = previewRemoveAll(vault);

  // 1. Safety copy first. If it can't be made and verified, stop before deleting anything.
  let safetyCopy = null;
  if (keepSafetyCopy) {
    const src = vaultFile();
    if (fs.existsSync(src)) {
      const dest = path.join(home(), `vault.enc.bak-pre-removeall-${stamp(now)}`);
      let wrote = false;
      try {
        fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
        wrote = true;
        fs.chmodSync(dest, 0o600);
        if (fs.statSync(dest).size !== fs.statSync(src).size) throw new Error('size mismatch');
      } catch (e) {
        // Clean up only a copy this call wrote: with EEXIST the file at dest is an earlier safety copy.
        if (wrote) try { fs.rmSync(dest, { force: true }); } catch {}
        throw new Error(`Could not make the safety copy, so nothing was removed (${e.code || e.message}).`);
      }
      safetyCopy = dest;
    }
  }

  // 2. One atomic vault write.
  vault.mutate(d => {
    d.keys = [];
    d.chain = [];
    for (const u of d.universals || []) u.chain = [];
    d.credentials = [];
    d.oauthTokens = [];
    d.chatgptPlan = { hostId: d.chatgptPlan?.hostId || '', activeId: '', accounts: [] };
    clearConnections(d);   // the switches and the key pair stay: the key signs the removals the relay still has to hear about
    if (d.settings?.caps?.perKey) d.settings.caps.perKey = {};   // per-key spend caps point at removed key ids
    if (scopedKeys) d.scopedKeys = [];
    if (history) d.reports = [];
  });

  // The response times belong to the removed keys, so they always go with them.
  forgetPerformance();

  // 3. Optional history files.
  if (history) {
    forgetUsage();
    const failed = [];
    for (const f of [auditFile(), auditFile().replace(/\.jsonl$/, '.1.jsonl'), remoteAuditFile(), remoteAuditFile().replace(/\.jsonl$/, '.1.jsonl'), gatewayLogFile(), remindersStateFile(), cacheStatsFile(), serverUseFile()]) {
      try { fs.rmSync(f, { force: true }); } catch (e) { failed.push(e.code || 'error'); }
    }
    try { fs.rmSync(path.join(home(), 'agent-chats'), { recursive: true, force: true }); } catch (e) { failed.push(e.code || 'error'); }
    try { cacheClear({ resetStats: true }); } catch (e) { failed.push(e.code || 'error'); }
    if (failed.length) throw new Error('Some history files could not be removed.');
  }

  return {
    removed: { keys: before.keys, credentials: before.credentials, oauthTokens: before.oauthTokens, chain: before.chain, scopedKeys: scopedKeys ? before.scopedKeys : 0 },
    history: !!history, safetyCopy
  };
}
