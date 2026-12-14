// User-facing test outcomes. Never expose raw upstream errors, which may contain secrets.
export function testPromptFailure({ locked = false, sealed = false, gatewayStatus = '', status = 0, modelUnavailable = false, retryAfter = '' } = {}) {
  if (locked || sealed) return { code: 'locked', message: 'Unlock the vault and try again.' };
  if (gatewayStatus === 'stopped') return { code: 'stopped', message: 'Start the InfinityKeys gateway and try again.' };
  if (gatewayStatus === 'port_in_use') return { code: 'port_in_use', message: 'The gateway port is in use. Change the port or stop the other service.' };
  if (gatewayStatus === 'unreachable') return { code: 'unreachable', message: 'The gateway could not be reached. Check that it is running and try again.' };
  if (modelUnavailable) return { code: 'model_unavailable', message: 'This model is unavailable. Choose another model and try again.' };
  if (status === 401 || status === 403) return { code: 'key_rejected', message: 'The provider rejected this key. Check whether it is wrong, expired, or revoked.' };
  if (status === 402) return { code: 'no_credits', message: 'This provider key is out of credits. Add credits or choose another key.' };
  if (status === 429) {
    const date = Date.parse(String(retryAfter));
    const seconds = /^\d{1,5}$/.test(String(retryAfter)) ? Number(retryAfter) : Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : null;
    return { code: 'rate_limited', message: `The provider is rate-limiting this key.${seconds !== null ? ` Try again in ${seconds} seconds.` : ' Try again later.'}` };
  }
  return { code: 'error', message: 'The test request failed. Check the provider and try again.' };
}
