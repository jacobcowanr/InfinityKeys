// RunPod pods: read one pod's status, start or stop it, and make a copy of it. A stopped pod keeps its address and
// its place on one machine: when that machine's GPUs are taken, a copy is the only way to run it.
import { hostRequest, HostError } from './request.js';

const BASE = 'https://api.runpod.io/v2';
const PAGES = 20;

const odd = (what) => new HostError(`RunPod sent an unexpected answer for ${what}.`);
const used = (mount) => (Array.isArray(mount) ? mount.length > 0 : !!mount);

/** The create request for the same pod on any machine: { body, cost }. Throws when a copy could lose something. */
function copyRequest(pod) {
  if (!pod?.mounts || typeof pod.mounts !== 'object') throw odd('this pod');
  // Files in saved storage stay with the machine or the data center, so a copy elsewhere would come up without them.
  if (Object.values(pod.mounts).some(used)) throw new HostError('This pod has saved storage, so it was not copied to another machine.');
  if (pod.cluster) throw new HostError('This pod belongs to a cluster, so it was not copied to another machine.');
  if (!pod.gpu) throw new HostError('This pod has no GPU, so it was not copied to another machine.');
  if (!pod.name || !pod.image || !pod.gpu.id || typeof pod.cost !== 'number') throw odd('this pod');
  const body = {
    name: pod.name, image: pod.image, disk: pod.disk, ports: pod.ports, env: pod.env,
    gpu: { id: pod.gpu.id, count: pod.gpu.count }, cloud: pod.cloud
  };
  if (pod.args) body.args = pod.args;
  if (pod.registry) body.registry = pod.registry;
  return { body, cost: pod.cost };
}

export function createRunpod({ token, fetchImpl = fetch }) {
  const request = hostRequest({ name: 'RunPod', base: BASE, token, fetchImpl });
  const pod = (id) => `/pods/${encodeURIComponent(id)}`;
  return {
    /** { status }: PROVISIONING, STARTING, RUNNING, EXITED, ERROR or TERMINATED. */
    async get(id) {
      const body = await request('GET', pod(id));
      if (typeof body?.status !== 'string') throw odd('this pod');
      return { status: body.status };
    },
    /** { body, cost }: what create() needs to make this pod again, and its hourly price. The body holds the pod's secrets. */
    copyOf: async (id) => copyRequest(await request('GET', pod(id))),
    /** Every pod on the account: [{ id, name, status }]. */
    async list() {
      const pods = [];
      let cursor = '';
      for (let page = 0; page < PAGES; page++) {
        const body = await request('GET', `/pods${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
        if (!Array.isArray(body?.pods)) throw odd('the list of pods');
        pods.push(...body.pods.map(p => ({ id: p.id, name: p.name, status: p.status })));
        cursor = body.pagination?.nextCursor;
        if (!cursor) break;
      }
      if (cursor) throw odd('the list of pods');
      return pods;
    },
    /** Makes a pod, which starts billing: { id, cost }. */
    async create(body) {
      const made = await request('POST', '/pods', body);
      if (!made?.id) throw new HostError('RunPod did not return the new pod\'s ID.');
      return { id: made.id, cost: typeof made.cost === 'number' ? made.cost : null };
    },
    action: (id, action) => request('POST', `${pod(id)}/action`, { action })
  };
}
