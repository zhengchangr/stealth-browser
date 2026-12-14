'use strict';

const tabsContainer = document.getElementById('tabs-container');
const tabIcon = document.getElementById('tab-icon');
const btnNewTab = document.getElementById('btn-new-tab');
const btnBack = document.getElementById('btn-back');
const btnForward = document.getElementById('btn-forward');
const btnReload = document.getElementById('btn-reload');
const urlForm = document.getElementById('url-form');
const urlInput = document.getElementById('url-input');
const btnTestPage = document.getElementById('btn-test-page');
const btnPrivacyPanel = document.getElementById('btn-privacy-panel');
const shieldCountEl = document.getElementById('shield-count');
const privacyPanel = document.getElementById('privacy-panel');
const btnClosePanel = document.getElementById('btn-close-panel');
const btnEnableAll = document.getElementById('btn-enable-all');
const btnDisableAll = document.getElementById('btn-disable-all');
const btnClearData = document.getElementById('btn-clear-data');
const spoofWidthInput = document.getElementById('spoof-width');
const spoofHeightInput = document.getElementById('spoof-height');
const btnApplyDim = document.getElementById('btn-apply-dim');
const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
const switchInputs = Array.from(document.querySelectorAll('.switch[data-key]'));

const CORE_KEYS = [
  'tabVisibility',
  'windowFocus',
  'fullscreen',
  'windowResize',
  'contextMenu',
  'clipboard',
  'shortcuts'
];

let currentState = null;

function renderState(state) {
  currentState = state;
  const { tabs, config, privacyPanelOpen } = state;

  // Render Tabs
  tabsContainer.innerHTML = '';
  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.active ? ' active' : '') + (tab.loading ? ' loading' : '');
    el.title = tab.title || tab.url || '新标签页';

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.title || '新标签页';

    const close = document.createElement('button');
    close.className = 'tab-close';
    close.textContent = '×';
    close.title = '关闭标签页';
    close.setAttribute('aria-label', close.title);
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      window.browserAPI.closeTab(tab.id);
    });

    el.append(tabIcon.content.cloneNode(true), title, close);
    el.addEventListener('click', () => window.browserAPI.activateTab(tab.id));
    tabsContainer.appendChild(el);
  }

  // Active tab navigation & URL bar
  const activeTab = tabs.find((t) => t.active);
  if (activeTab) {
    btnBack.disabled = !activeTab.canGoBack;
    btnForward.disabled = !activeTab.canGoForward;
    if (document.activeElement !== urlInput) {
      urlInput.value = activeTab.url || '';
    }
  }

  // Privacy Panel visibility
  btnPrivacyPanel.setAttribute('aria-expanded', String(Boolean(privacyPanelOpen)));
  privacyPanel.setAttribute('aria-hidden', privacyPanelOpen ? 'false' : 'true');

  // Privacy Switches & Shield Badge
  if (config) {
    for (const input of switchInputs) {
      const key = input.dataset.key;
      input.checked = Boolean(config[key]);
    }

    const enabledCount = CORE_KEYS.filter((k) => Boolean(config[k])).length;
    shieldCountEl.textContent = `已开启 ${enabledCount}/${CORE_KEYS.length}`;
    btnPrivacyPanel.title = `隐私设置 · ${shieldCountEl.textContent}`;
    btnPrivacyPanel.classList.remove('active', 'partial', 'off');
    if (enabledCount === CORE_KEYS.length) {
      btnPrivacyPanel.classList.add('active');
    } else if (enabledCount === 0) {
      btnPrivacyPanel.classList.add('off');
    } else {
      btnPrivacyPanel.classList.add('partial');
    }

    if (document.activeElement !== spoofWidthInput) {
      spoofWidthInput.value = config.spoofWidth || 1920;
    }
    if (document.activeElement !== spoofHeightInput) {
      spoofHeightInput.value = config.spoofHeight || 1080;
    }
    for (const btn of presetBtns) {
      const match =
        Number(btn.dataset.w) === Number(config.spoofWidth) &&
        Number(btn.dataset.h) === Number(config.spoofHeight);
      btn.classList.toggle('active', match);
    }
  }
}

// Navigation Events
btnNewTab.addEventListener('click', () => window.browserAPI.newTab('stealth://home'));
btnBack.addEventListener('click', () => window.browserAPI.navAction('back'));
btnForward.addEventListener('click', () => window.browserAPI.navAction('forward'));
btnReload.addEventListener('click', () => window.browserAPI.navAction('reload'));
btnTestPage.addEventListener('click', () => window.browserAPI.navigate('stealth://test'));

urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = urlInput.value.trim();
  if (val) {
    window.browserAPI.navigate(val);
    urlInput.blur();
  }
});

urlInput.addEventListener('focus', () => {
  urlInput.select();
});

// Privacy Panel Events
btnPrivacyPanel.addEventListener('click', () => window.browserAPI.togglePrivacyPanel());
btnClosePanel.addEventListener('click', () => window.browserAPI.togglePrivacyPanel(false));

for (const input of switchInputs) {
  input.addEventListener('change', () => {
    const key = input.dataset.key;
    window.browserAPI.updateConfig({ [key]: input.checked });
  });
}

btnEnableAll.addEventListener('click', () => {
  const next = {};
  for (const k of CORE_KEYS) next[k] = true;
  window.browserAPI.updateConfig(next);
});

btnDisableAll.addEventListener('click', () => {
  const next = { alwaysFullscreen: false };
  for (const k of CORE_KEYS) next[k] = false;
  window.browserAPI.updateConfig(next);
});

for (const btn of presetBtns) {
  btn.addEventListener('click', () => {
    const w = Number(btn.dataset.w);
    const h = Number(btn.dataset.h);
    window.browserAPI.updateConfig({ spoofWidth: w, spoofHeight: h });
  });
}

btnApplyDim.addEventListener('click', () => {
  const w = Math.max(800, Math.min(7680, Number(spoofWidthInput.value) || 1920));
  const h = Math.max(600, Math.min(4320, Number(spoofHeightInput.value) || 1080));
  window.browserAPI.updateConfig({ spoofWidth: w, spoofHeight: h });
});

btnClearData.addEventListener('click', async () => {
  btnClearData.textContent = '清除中...';
  await window.browserAPI.clearData();
  btnClearData.textContent = '已清空 ✓';
  setTimeout(() => {
    btnClearData.textContent = '清除数据';
  }, 1500);
});

// Subscribe to main-process updates
window.browserAPI.onState(renderState);
window.browserAPI.onFocusUrl(() => {
  urlInput.focus();
  urlInput.select();
});

// Initial load
window.browserAPI.getState().then(renderState);
