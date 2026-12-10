// A RunPod key is one of two things: the account key (rpa_…), or the model key of a server running on
// a pod, which belongs to the pod's own address. Shared by the renderer and the core.

/** True when the address is a RunPod pod's public proxy. */
export function isPodAddress(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && /^[a-z0-9]+-\d{1,5}\.proxy\.runpod\.net$/.test(u.hostname);
}

/** True for a RunPod entry that holds a pod's model key. The account key never counts, so it is never sent to a pod. */
export const isPodKey = (key) => key?.provider === 'runpod' && isPodAddress(key.baseUrl) && !String(key.secret ?? key.masked ?? '').startsWith('rpa_');
