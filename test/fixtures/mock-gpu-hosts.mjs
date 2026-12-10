// Fake Thunder host for the MCP server-control test: mirrors createThunder's interface.
let created = false;
const running = () => ({ id: '1', uuid: 'fake-uuid-1', status: created ? 'RUNNING' : 'EXITED', httpPorts: [9], gpuType: 'A100', numGpus: 1, cpuCores: 8, storage: 80 });
export const thunder = () => ({
  async list() { return created ? [running()] : []; },
  async snapshots() { return [{ name: 'fake-box', status: 'READY', minimumDiskSizeGb: 40, createdAt: 1760000000 }]; },
  async create() { created = true; return { uuid: 'fake-uuid-1' }; },
  async addPort() {}, async remove() { created = false; }, async saveSnapshot() {},
});
export async function fetch(url) {
  if (String(url).endsWith('/models')) return new Response('{"data":[]}', { status: 200 });
  throw new Error(`mock fetch: unexpected ${url}`);
}
