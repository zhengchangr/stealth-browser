'use strict';

(() => {
  const HANDSHAKE_ATTR = 'data-sg-hs';
  let channel = '';
  const rootEl = document.documentElement;
  if (rootEl) {
    const existing = rootEl.getAttribute(HANDSHAKE_ATTR);
    if (existing) {
      channel = existing;
      rootEl.removeAttribute(HANDSHAKE_ATTR);
    } else {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      channel = '__sg_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      rootEl.setAttribute(HANDSHAKE_ATTR, channel);
    }
  }

  function pushConfig(cfg) {
    if (!channel || !cfg || typeof cfg !== 'object') return;
    window.dispatchEvent(new CustomEvent(channel, { detail: cfg }));
  }

  chrome.storage.local.get('stealthConfig', (res) => {
    if (res && res.stealthConfig) {
      pushConfig(res.stealthConfig);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.stealthConfig && changes.stealthConfig.newValue) {
      pushConfig(changes.stealthConfig.newValue);
    }
  });
})();
