const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('ik', {
  call,
  on: (channel, fn) => {
    const allowed = ['state:changed', 'keys:checked', 'keys:checking', 'gateway:event', 'monitor:output', 'monitor:state', 'ui:swap', 'ui:view', 'ui:clipKey', 'performance:changed', 'agentws:event'];
    if (!allowed.includes(channel)) throw new Error(`Unknown channel ${channel}`);
    const h = (_e, payload) => fn(payload);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  }
});
