'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Request failed');
  return r.value;
}

const listeners = new Map();
function on(channel, fn) {
  const wrapped = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const allowedEvents = new Set(['pty:data', 'pty:exit', 'fs:changed', 'claude:event', 'settings:changed', 'win:maximized', 'win:focus', 'win:request-close']);

contextBridge.exposeInMainWorld('aether', {
  call: (channel, ...args) => {
    if (typeof channel !== 'string' || !/^(win|dialog|ws|fs|shell|clipboard|tool|pty|run|toolchains|python|format|git|settings|claude):\w+$/.test(channel)) {
      return Promise.reject(new Error('Blocked channel ' + channel));
    }
    return call(channel, ...args);
  },
  on: (channel, fn) => {
    if (!allowedEvents.has(channel)) throw new Error('Blocked event ' + channel);
    return on(channel, fn);
  },
  ptyWrite: (id, data) => ipcRenderer.send('pty:write', id, data),
  ptyResize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
});
void listeners;
