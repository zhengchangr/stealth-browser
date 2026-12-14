'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('browserAPI', {
  getState: () => ipcRenderer.invoke('browser:get-state'),
  newTab: (url) => ipcRenderer.invoke('browser:new-tab', url),
  activateTab: (id) => ipcRenderer.invoke('browser:activate-tab', id),
  closeTab: (id) => ipcRenderer.invoke('browser:close-tab', id),
  navigate: (url) => ipcRenderer.invoke('browser:navigate', url),
  navAction: (action) => ipcRenderer.invoke('browser:nav-action', action),
  togglePrivacyPanel: (open) => ipcRenderer.invoke('browser:toggle-privacy-panel', open),
  updateConfig: (partial) => ipcRenderer.invoke('browser:update-config', partial),
  clearData: () => ipcRenderer.invoke('browser:clear-data'),
  onState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('browser:state', handler);
    return () => ipcRenderer.removeListener('browser:state', handler);
  },
  onFocusUrl: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('browser:focus-url', handler);
    return () => ipcRenderer.removeListener('browser:focus-url', handler);
  }
});
