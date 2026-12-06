// A copy-only command preview. Neither the vault key nor any account settings belong in this module.
export const FREE_LAUNCH_TOOLS = Object.freeze({ opencode: 'OpenCode', codex: 'Codex CLI' });
const COMBO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function freeLaunchModels(combos = []) {
  const names = Array.isArray(combos) ? combos
    .filter(c => c?.strategy === 'free-priority' && typeof c.name === 'string' && COMBO.test(c.name) && c.name.toLowerCase() !== 'auto')
    .map(c => c.name) : [];
  return ['ik:free', ...new Set(names)];
}

export function freeLaunchCommand(tool, model, combos) {
  if (!Object.hasOwn(FREE_LAUNCH_TOOLS, tool) || !freeLaunchModels(combos).includes(model)) return null;
  return `infinitykeys run ${tool} --model ${model}`;
}
