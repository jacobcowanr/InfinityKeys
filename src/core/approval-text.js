// Text for the Allow/Deny dialog shown when an agent asks to read a raw secret or change the vault.
// Nothing the caller wrote is presented as fact: the key shown comes from the vault (looked up by id or name),
// the action comes from a fixed list, and any words the caller supplied are labelled unverified, stripped of
// control, invisible and direction-override characters, and kept short, so a caller cannot dress a request up as
// something else or smuggle in extra lines.
const STRIP = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;   // also letters that look like nothing
export const plain = (v, max = 60) => String(v ?? '').replace(STRIP, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const ACTION_LABEL = { add_key: 'add a key to your vault', import_keys: 'import keys into your vault', set_chain: 'change your fallback chain', create_scoped_key: 'create a unique key', revoke_scoped_key: 'revoke a unique key', change_cache: 'save AI responses to disk, or keep more of them', set_rotation: 'change when a key expires or must be rotated', scan_folders: 'scan folders you have not added for keys', set_combo: 'change your model combos', change_guardrails: 'loosen the gateway guardrails' };

/** info: the (untrusted) approval request; realKey: the vault's own record for that key, or null. */
export function approvalText(info = {}, realKey = null, timeoutS = 60) {
  const read = !info.action || info.action === 'read_secret';
  const says = plain(info.requester, 120);
  const unverified = says ? `\nThe caller says: “${says}” (not verified).` : '\nThe caller did not say who it is.';
  if (read) {
    const target = realKey
      ? `“${plain(realKey.name, 80)}” (${plain(realKey.provider, 30) || 'unknown provider'})`
      : `a key InfinityKeys cannot match${info.keyName ? ` (the caller called it “${plain(info.keyName, 60)}”)` : ''}`;
    return {
      message: `An agent is asking to read the raw secret for ${target}.`,
      detail: `The secret will be returned to that agent in plain text. Denied automatically in ${timeoutS} seconds.${unverified}\nTip: give agents a unique key instead.`,
      notify: `An agent wants the raw secret for ${realKey ? plain(realKey.name, 60) : 'an unmatched key'}. Answer in the InfinityKeys dialog.`
    };
  }
  const label = ACTION_LABEL[info.action] || 'change your vault';
  const summary = plain(info.summary, 160);
  // A list the app itself wrote (what a remote connection wants to change): one item per line, all of them.
  const lines = Array.isArray(info.lines) ? info.lines.map(l => `\n${plain(l, 320)}`).join('') : '';
  return {
    message: `An agent is asking to ${label}.`,
    detail: `${info.action === 'scan_folders' ? 'InfinityKeys will read the files there and tell the agent where keys are (masked).' : 'This changes your vault.'} Denied automatically in ${timeoutS} seconds. If you didn't ask an agent to do this, click Deny.${unverified}${summary ? `\nIts description (not verified): “${summary}”` : ''}${lines && `\n${lines}`}`,
    notify: `An agent wants to ${label}. Answer in the InfinityKeys dialog.`
  };
}
