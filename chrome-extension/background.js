'use strict';

const DEFAULT_CONFIG = {
  tabVisibility: true,
  windowFocus: true,
  fullscreen: true,
  alwaysFullscreen: false,
  windowResize: true,
  spoofWidth: 1920,
  spoofHeight: 1080,
  contextMenu: true,
  clipboard: true,
  shortcuts: true,
  hideWebdriver: true
};

const SHIELD_KEYS = [
  'tabVisibility',
  'windowFocus',
  'fullscreen',
  'windowResize',
  'contextMenu',
  'clipboard',
  'shortcuts'
];

async function updateBadge(cfg) {
  const config = cfg || (await getConfig());
  const count = SHIELD_KEYS.filter((k) => Boolean(config[k])).length;
  await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
  await chrome.action.setBadgeBackgroundColor({
    color: count > 0 ? '#34a853' : '#9aa0a6'
  });
}

async function getConfig() {
  const res = await chrome.storage.local.get('stealthConfig');
  return Object.assign({}, DEFAULT_CONFIG, res.stealthConfig || {});
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get('stealthConfig');
  if (!existing.stealthConfig) {
    await chrome.storage.local.set({ stealthConfig: DEFAULT_CONFIG });
  }
  await updateBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await updateBadge();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.stealthConfig) {
    updateBadge(changes.stealthConfig.newValue);
  }
});

// Keyboard shortcut: Command+Shift+A / Ctrl+Shift+A opens Chrome native Side Panel
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-deepseek-sidepanel') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.windowId) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  }
});

// Messages from popup or sidepanel
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'GET_ACTIVE_PAGE_CONTEXT') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id || !tab.url || /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
          sendResponse({ title: tab ? tab.title : '', url: tab ? tab.url : '', selection: '', text: '' });
          return;
        }
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const selection = (window.getSelection ? String(window.getSelection()) : '').trim().slice(0, 4000);
            const rawText = document.body ? (document.body.innerText || '') : '';
            const text = rawText.replace(/\n{3,}/g, '\n\n').trim().slice(0, 14000);
            return { title: document.title || '', url: location.href, selection, text };
          }
        });
        const data = results && results[0] && results[0].result ? results[0].result : {};
        sendResponse(data);
      } catch (err) {
        sendResponse({ error: err.message, title: '', url: '', selection: '', text: '' });
      }
    })();
    return true;
  }

  if (msg.type === 'OPEN_SIDE_PANEL') {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.windowId) {
          await chrome.sidePanel.open({ windowId: tab.windowId });
        }
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true;
  }
});
