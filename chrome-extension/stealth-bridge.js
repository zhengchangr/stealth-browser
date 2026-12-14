'use strict';

(() => {
  const CHANNEL = '__sg_cfg_sync_v1__';

  function pushConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    window.dispatchEvent(new CustomEvent(CHANNEL, { detail: cfg }));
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
