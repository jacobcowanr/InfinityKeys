// RunPod pods: read one pod's status, and start or stop it. A stopped pod keeps its address and its disk.
import { hostRequest, HostError } from './request.js';

const BASE = 'https://api.runpod.io/v2';

export function createRunpod({ token, fetchImpl = fetch }) {
  const request = hostRequest({ name: 'RunPod', base: BASE, token, fetchImpl });
  const pod = (id) => `/pods/${encodeURIComponent(id)}`;
  return {
    /** { status }: PROVISIONING, STARTING, RUNNING, EXITED, ERROR or TERMINATED. */
    async get(id) {
      const body = await request('GET', pod(id));
      if (typeof body?.status !== 'string') throw new HostError('RunPod sent an unexpected answer for this pod.');
      return { status: body.status };
    },
    action: (id, action) => request('POST', `${pod(id)}/action`, { action })
  };
}
