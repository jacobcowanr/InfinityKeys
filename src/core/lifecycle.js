// Key register lifecycle, kept dependency-free so the gateway, health checks and
// reminders can use it without importing the vault.

/** Lifecycle of a key, separate from its health. Only `active` keys are ever used or checked. */
export const LIFECYCLES = ['active', 'superseded', 'revoked'];
export const ENVIRONMENT_SUGGESTIONS = ['personal', 'school', 'work', 'prod', 'test'];

/** A retired (superseded or revoked) key: never used by the gateway, never health-checked or reminded about. */
export const isRetired = (k) => !!k && !!k.lifecycle && k.lifecycle !== 'active';

/** Register number shown as K-001, K-002 … (stable: assigned once, never reused). */
export const regLabel = (n) => (n ? `K-${String(n).padStart(3, '0')}` : '');
