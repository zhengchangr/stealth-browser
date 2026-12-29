'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stealthBrowser', {
  getState: () => ipcRenderer.invoke('browser:get-state'),
  newTab: (url) => ipcRenderer.invoke('browser:new-tab', url),
  newIsolatedTab: (url) => ipcRenderer.invoke('browser:new-isolated-tab', url),
  burnSession: () => ipcRenderer.invoke('browser:burn-session'),
  rotateFingerprint: () => ipcRenderer.invoke('browser:rotate-fingerprint'),
  activateTab: (id) => ipcRenderer.invoke('browser:activate-tab', id),
  closeTab: (id) => ipcRenderer.invoke('browser:close-tab', id),
  duplicateTab: (id) => ipcRenderer.invoke('browser:duplicate-tab', id),
  pinTab: (id) => ipcRenderer.invoke('browser:pin-tab', id),
  muteTab: (id) => ipcRenderer.invoke('browser:mute-tab', id),
  reorderTab: (fromId, toId) => ipcRenderer.invoke('browser:reorder-tab', fromId, toId),
  reopenClosedTab: (index) => ipcRenderer.invoke('browser:reopen-closed-tab', index),
  showTabMenu: (id) => ipcRenderer.invoke('browser:show-tab-menu', id),
  showBookmarkMenu: (id) => ipcRenderer.invoke('browser:show-bookmark-menu', id),

  navigate: (input) => ipcRenderer.invoke('browser:navigate', input),
  navAction: (action) => ipcRenderer.invoke('browser:nav-action', action),
  toggleSidePanel: (view, forced) => ipcRenderer.invoke('browser:toggle-side-panel', view, forced),
  toggleBookmarksBar: () => ipcRenderer.invoke('browser:toggle-bookmarks-bar'),
  toggleBookmark: () => ipcRenderer.invoke('browser:toggle-bookmark'),
  removeBookmark: (id) => ipcRenderer.invoke('browser:remove-bookmark', id),
  setTheme: (theme) => ipcRenderer.invoke('browser:set-theme', theme),

  // Floating Chrome popups
  openPopup: (type) => ipcRenderer.invoke('browser:open-popup', type),
  closePopup: () => ipcRenderer.invoke('browser:close-popup'),
  findInPage: (text, forward) => ipcRenderer.invoke('browser:find-in-page', text, forward),
  stopFindInPage: () => ipcRenderer.invoke('browser:stop-find-in-page'),

  // Edit actions (for Chrome 3-dot menu Edit row)
  editAction: (action) => ipcRenderer.invoke('browser:edit-action', action),

  zoom: (dir) => ipcRenderer.invoke('browser:zoom', dir),
  toggleFullscreen: () => ipcRenderer.invoke('browser:toggle-fullscreen'),
  print: () => ipcRenderer.invoke('browser:print'),
  toggleDevTools: () => ipcRenderer.invoke('browser:toggle-devtools'),
  updateConfig: (partial) => ipcRenderer.invoke('browser:update-config', partial),
  clearData: () => ipcRenderer.invoke('browser:clear-data'),
  clearHistory: () => ipcRenderer.invoke('browser:clear-history'),
  showDownloadInFolder: (savePath) => ipcRenderer.invoke('browser:show-in-folder', savePath),
  openSettings: () => ipcRenderer.invoke('browser:open-settings'),
  quitApp: () => ipcRenderer.invoke('browser:quit'),

  // DeepSeek AI
  updateAiSettings: (partial) => ipcRenderer.invoke('ai:update-settings', partial),
  testAiConnection: (apiKey, baseUrl) => ipcRenderer.invoke('ai:test-connection', apiKey, baseUrl),
  sendAiMessage: (payload) => ipcRenderer.invoke('ai:send-message', payload),
  abortAi: () => ipcRenderer.invoke('ai:abort'),

  onState: (cb) => ipcRenderer.on('browser:state', (_e, state) => cb(state)),
  onFocusUrl: (cb) => ipcRenderer.on('browser:focus-url', () => cb()),
  onPopupMode: (cb) => ipcRenderer.on('popup:mode', (_e, data) => cb(data)),
  onFindResult: (cb) => ipcRenderer.on('browser:find-result', (_e, data) => cb(data)),
  onAiChunk: (cb) => ipcRenderer.on('ai:chunk', (_e, data) => cb(data)),
  onAiDone: (cb) => ipcRenderer.on('ai:done', (_e, data) => cb(data)),
  onAiError: (cb) => ipcRenderer.on('ai:error', (_e, data) => cb(data))
});
