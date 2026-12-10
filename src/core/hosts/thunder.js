// Thunder Compute: list, restore from a snapshot, open a port, delete, snapshot. Thunder has no stop; deleting a
// snapshotted instance is how billing ends. Instance "id" is a short position number that can shift, so callers
// match instances by uuid and take the id from a fresh list.
import { hostRequest, HostError } from './request.js';

const BASE = 'https://api.thundercompute.com:8443/v1';
const odd = () => new HostError('Thunder Compute sent an unexpected answer.');

export function createThunder({ token, fetchImpl }) {
  const request = hostRequest({ name: 'Thunder Compute', base: BASE, token, fetchImpl });
  const id = (v) => encodeURIComponent(v);
  return {
    async list() {
      const data = await request('GET', '/instances/list');
      if (Array.isArray(data) && !data.length) return [];   // no instances; a list with entries is still unexpected
      if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.values(data).every(v => v && typeof v === 'object' && v.uuid)) throw odd();
      return Object.entries(data).map(([key, v]) => ({
        id: key, uuid: v.uuid, status: v.status, httpPorts: v.httpPorts || [], gpuType: v.gpuType,
        numGpus: Number(v.numGpus), cpuCores: Number(v.cpuCores), storage: Number(v.storage)
      }));
    },
    async snapshots() {
      const data = await request('GET', '/snapshots/list');
      if (!Array.isArray(data)) throw odd();
      // createdAt is Unix seconds; the app works in milliseconds.
      return data.map(s => ({ name: s.name, status: s.status, minimumDiskSizeGb: Number(s.minimumDiskSizeGb) || 0,
        createdAt: typeof s.createdAt === 'number' && s.createdAt < 1e12 ? s.createdAt * 1000 : s.createdAt }));
    },
    async create({ snapshotName, gpuType, numGpus, cpuCores, diskGb }) {
      const data = await request('POST', '/instances/create',
        { template: snapshotName, gpu_type: String(gpuType).toLowerCase(), num_gpus: numGpus, cpu_cores: cpuCores, disk_size_gb: diskGb });
      if (!data?.uuid) throw new HostError('Thunder Compute did not return the new server\'s ID.');
      return { uuid: data.uuid };
    },
    async addPort(instanceId, port) { await request('PATCH', `/instances/${id(instanceId)}/ports`, { add_ports: [port] }); },
    async remove(instanceId) { await request('POST', `/instances/${id(instanceId)}/delete`); },
    async saveSnapshot(instanceId, name) { await request('POST', '/snapshots/create', { instanceId, name }); }
  };
}
