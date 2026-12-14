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

let config = { ...DEFAULT_CONFIG };

function render() {
  const count = SHIELD_KEYS.filter((k) => Boolean(config[k])).length;
  document.getElementById('shield-count').textContent = `${count}/${SHIELD_KEYS.length}`;

  document.querySelectorAll('.switch[data-key]').forEach((el) => {
    el.checked = Boolean(config[el.dataset.key]);
  });

  document.getElementById('dim-box').classList.toggle('disabled', !config.windowResize);
  document.getElementById('spoof-w').value = config.spoofWidth || 1920;
  document.getElementById('spoof-h').value = config.spoofHeight || 1080;

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    const match =
      Number(btn.dataset.w) === Number(config.spoofWidth) &&
      Number(btn.dataset.h) === Number(config.spoofHeight);
    btn.classList.toggle('active', match);
  });
}

async function savePartial(partial) {
  config = Object.assign({}, config, partial);
  await chrome.storage.local.set({ stealthConfig: config });
  render();
}

chrome.storage.local.get('stealthConfig', (res) => {
  config = Object.assign({}, DEFAULT_CONFIG, res.stealthConfig || {});
  render();
});

document.querySelectorAll('.switch[data-key]').forEach((el) => {
  el.addEventListener('change', () => savePartial({ [el.dataset.key]: el.checked }));
});

document.getElementById('btn-enable-all').addEventListener('click', () => {
  const next = {};
  for (const k of SHIELD_KEYS) next[k] = true;
  savePartial(next);
});

document.getElementById('btn-disable-all').addEventListener('click', () => {
  const next = { alwaysFullscreen: false };
  for (const k of SHIELD_KEYS) next[k] = false;
  savePartial(next);
});

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    savePartial({ spoofWidth: Number(btn.dataset.w), spoofHeight: Number(btn.dataset.h) });
  });
});

document.getElementById('btn-apply-dim').addEventListener('click', () => {
  const w = Math.max(800, Math.min(7680, parseInt(document.getElementById('spoof-w').value, 10) || 1920));
  const h = Math.max(600, Math.min(4320, parseInt(document.getElementById('spoof-h').value, 10) || 1080));
  savePartial({ spoofWidth: w, spoofHeight: h });
});

document.getElementById('btn-open-ai').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' });
  window.close();
});

document.getElementById('btn-open-test').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('test-page.html') });
  window.close();
});
