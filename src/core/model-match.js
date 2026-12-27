/** Does a scoped key's model list allow this model? Entries may end in * as a prefix wildcard. */
export function modelAllowed(models = [], model = '') {
  if (!models.length) return true;
  const m = String(model || '').toLowerCase();
  return models.some(x => { const p = String(x).toLowerCase(); return p.endsWith('*') ? m.startsWith(p.slice(0, -1)) : m === p; });
}
