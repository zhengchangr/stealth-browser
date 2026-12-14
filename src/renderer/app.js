'use strict';

const api = window.stealthBrowser;
const SHIELD_KEYS = [
  'tabVisibility',
  'windowFocus',
  'fullscreen',
  'windowResize',
  'contextMenu',
  'clipboard',
  'shortcuts'
];

let state = null;
let includePage = true;
let chatHistory = [];
let activeRequestId = null;
let activeAssistantNode = null;
let activeReasoningNode = null;
let activeContentNode = null;
let activeContentText = '';
let draggedTabId = null;

// ---------------------------------------------------------------------------
// Helpers: Chrome-style URL formatting
// ---------------------------------------------------------------------------
function updateOmniboxDisplay(rawUrl) {
  const omnibox = document.getElementById('url-form');
  const displayEl = document.getElementById('url-display');
  const url = (rawUrl || '').trim();

  if (!url) {
    omnibox.dataset.security = 'search';
    omnibox.classList.remove('has-formatted');
    displayEl.innerHTML = '';
    return;
  }

  if (url.startsWith('https://')) {
    omnibox.dataset.security = 'secure';
  } else if (url.startsWith('http://')) {
    omnibox.dataset.security = 'insecure';
  } else {
    omnibox.dataset.security = 'internal';
  }

  try {
    if (/^https?:\/\//i.test(url)) {
      const parsed = new URL(url);
      const host = parsed.host;
      let rest = parsed.pathname + parsed.search + parsed.hash;
      if (rest === '/') rest = '';
      displayEl.innerHTML = '';
      const hostSpan = document.createElement('span');
      hostSpan.className = 'url-host';
      hostSpan.textContent = host;
      displayEl.appendChild(hostSpan);
      if (rest) {
        const pathSpan = document.createElement('span');
        pathSpan.className = 'url-path';
        pathSpan.textContent = rest;
        displayEl.appendChild(pathSpan);
      }
      omnibox.classList.add('has-formatted');
      return;
    }
  } catch (_) {}

  displayEl.innerHTML = '';
  const plainSpan = document.createElement('span');
  plainSpan.className = 'url-host';
  plainSpan.textContent = url;
  displayEl.appendChild(plainSpan);
  omnibox.classList.add('has-formatted');
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

// ---------------------------------------------------------------------------
// Render Browser Chrome State
// ---------------------------------------------------------------------------
function renderState(next) {
  state = next;
  if (!state) return;

  // Theme, Bookmarks bar, Fullscreen, Focus, Side panel classes
  document.documentElement.dataset.theme = state.theme || 'blue';
  document.body.classList.toggle('no-bookmarks', !state.showBookmarksBar);
  document.body.classList.toggle('panel-open', Boolean(state.sidePanelOpen));
  document.body.classList.toggle('is-fullscreen', Boolean(state.isFullScreen));
  document.body.classList.toggle('window-blurred', state.windowFocused === false);

  const sidePanel = document.getElementById('side-panel');
  sidePanel.dataset.view = state.sidePanelView || 'ai';
  sidePanel.setAttribute('aria-hidden', String(!state.sidePanelOpen));
  document.getElementById('sp-switcher').value = state.sidePanelView || 'ai';

  // Highlight active chrome buttons
  document.getElementById('btn-ask-deepseek').classList.toggle(
    'active',
    Boolean(state.sidePanelOpen && state.sidePanelView === 'ai')
  );
  document.getElementById('btn-privacy').classList.toggle(
    'active',
    Boolean(state.sidePanelOpen && state.sidePanelView === 'privacy')
  );
  document.getElementById('btn-side-panel').classList.toggle('active', Boolean(state.sidePanelOpen));
  document.getElementById('btn-menu').classList.toggle('active', state.activePopup === 'menu');
  document.getElementById('btn-tab-search').classList.toggle('active', state.activePopup === 'tab-search');

  // Downloads toolbar button
  const dlBtn = document.getElementById('btn-downloads');
  dlBtn.hidden = !(state.downloads && state.downloads.length > 0);
  dlBtn.classList.toggle('active', Boolean(state.sidePanelOpen && state.sidePanelView === 'downloads'));

  // Render Tabs
  const tabsEl = document.getElementById('tabs-container');
  tabsEl.innerHTML = '';
  let activeTab = null;

  for (const t of state.tabs || []) {
    if (t.active) activeTab = t;
    const el = document.createElement('div');
    el.className = 'tab' + (t.active ? ' active' : '') + (t.pinned ? ' pinned' : '');
    el.title = t.title || '新标签页';
    el.draggable = true;
    el.dataset.tabId = String(t.id);

    if (t.loading) {
      const sp = document.createElement('span');
      sp.className = 'tab-spinner';
      el.appendChild(sp);
    } else if (t.favicon) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.src = t.favicon;
      img.alt = '';
      el.appendChild(img);
    } else {
      const dot = document.createElement('span');
      dot.innerHTML =
        '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><circle cx="8" cy="8" r="6"/><ellipse cx="8" cy="8" rx="2.7" ry="6"/><path d="M2 8h12"/></svg>';
      dot.style.display = 'inline-flex';
      dot.style.opacity = '0.62';
      dot.style.flexShrink = '0';
      el.appendChild(dot);
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = t.title || '新标签页';
    el.appendChild(title);

    if ((t.audible || t.muted) && !t.pinned) {
      const audioBtn = document.createElement('button');
      audioBtn.type = 'button';
      audioBtn.className = 'tab-audio-btn';
      audioBtn.title = t.muted ? '取消静音' : '静音此标签页';
      audioBtn.innerHTML = t.muted
        ? '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.5 6l3 4M13.5 6l-3 4"/></svg>'
        : '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.8 5.5a3.5 3.5 0 0 1 0 5"/></svg>';
      audioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        api.muteTab(t.id);
      });
      el.appendChild(audioBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tab-close';
    closeBtn.title = '关闭';
    closeBtn.innerHTML =
      '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      api.closeTab(t.id);
    });
    el.appendChild(closeBtn);

    el.addEventListener('click', () => api.activateTab(t.id));
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        api.closeTab(t.id);
      }
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      api.showTabMenu(t.id);
    });

    // Drag-and-drop tab reordering
    el.addEventListener('dragstart', () => {
      draggedTabId = t.id;
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => {
      draggedTabId = null;
      el.classList.remove('dragging');
    });
    el.addEventListener('dragover', (e) => {
      if (draggedTabId !== null && draggedTabId !== t.id) e.preventDefault();
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      if (draggedTabId !== null && draggedTabId !== t.id) {
        api.reorderTab(draggedTabId, t.id);
      }
    });

    tabsEl.appendChild(el);
  }

  // Nav buttons & Omnibox
  const urlInput = document.getElementById('url-input');
  document.getElementById('btn-back').disabled = !(activeTab && activeTab.canGoBack);
  document.getElementById('btn-forward').disabled = !(activeTab && activeTab.canGoForward);

  const reloadBtn = document.getElementById('btn-reload');
  const isLoading = Boolean(activeTab && activeTab.loading);
  reloadBtn.classList.toggle('loading', isLoading);
  reloadBtn.title = isLoading ? '停止加载此页 (Esc)' : '重新加载此页 (⌘R)';

  const activeUrl = activeTab ? activeTab.url || '' : '';
  if (document.activeElement !== urlInput) {
    urlInput.value = activeUrl;
    updateOmniboxDisplay(activeUrl);
  }

  // Zoom indicator pill inside omnibox
  const zoom = state.zoomPercent || 100;
  const zoomPill = document.getElementById('btn-zoom-pill');
  zoomPill.hidden = zoom === 100;
  document.getElementById('zoom-pill-text').textContent = `${zoom}%`;

  // Bookmark star state
  const isStarred = Boolean(activeUrl && (state.bookmarks || []).some((b) => b.url === activeUrl));
  document.getElementById('btn-star').classList.toggle('starred', isStarred);

  // Render Bookmarks Bar
  const bmList = document.getElementById('bookmarks-list');
  bmList.innerHTML = '';
  for (const bm of state.bookmarks || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bm-item';
    btn.title = `${bm.title}\n${bm.url}`;
    if (bm.icon) {
      const img = document.createElement('img');
      img.src = bm.icon;
      img.alt = '';
      btn.appendChild(img);
    } else {
      const ico = document.createElement('span');
      ico.innerHTML =
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6"/><path d="M2 8h12"/></svg>';
      ico.style.display = 'inline-flex';
      ico.style.opacity = '0.65';
      btn.appendChild(ico);
    }
    const span = document.createElement('span');
    span.textContent = bm.title;
    btn.appendChild(span);
    btn.addEventListener('click', () => api.navigate(bm.url));
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        api.newTab(bm.url);
      }
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      api.showBookmarkMenu(bm.id);
    });
    bmList.appendChild(btn);
  }

  // Side Panel: Bookmarks list
  renderSideBookmarks(state.bookmarks || []);
  renderSideHistory(state.history || []);
  renderSideDownloads(state.downloads || []);

  // Appearance panel sync
  document.querySelectorAll('.theme-swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themePick === (state.theme || 'blue'));
  });
  document.getElementById('pref-bookmarks-bar').checked = Boolean(state.showBookmarksBar);
  if (state.config && state.config.searchEngine) {
    document.getElementById('pref-search-engine').value = state.config.searchEngine;
  }

  // AI tab context chip
  document.getElementById('ai-tab-ref').textContent =
    activeTab && activeTab.title ? activeTab.title.slice(0, 26) : '新标签页';

  // Privacy Shield Controls
  const cfg = state.config || {};
  const activeCount = SHIELD_KEYS.filter((k) => Boolean(cfg[k])).length;
  document.getElementById('tb-shield-badge').textContent = String(activeCount);
  document.getElementById('shield-count').textContent = `${activeCount}/${SHIELD_KEYS.length}`;

  document.querySelectorAll('.switch[data-key]').forEach((el) => {
    el.checked = Boolean(cfg[el.dataset.key]);
  });

  document.getElementById('dim-box').classList.toggle('disabled', !cfg.windowResize);
  document.getElementById('spoof-width').value = cfg.spoofWidth || 1920;
  document.getElementById('spoof-height').value = cfg.spoofHeight || 1080;
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    const match =
      Number(btn.dataset.w) === Number(cfg.spoofWidth) &&
      Number(btn.dataset.h) === Number(cfg.spoofHeight);
    btn.classList.toggle('active', match);
  });

  // AI settings
  if (state.ai) {
    document.getElementById('ai-model-select').value = state.ai.model || 'deepseek-chat';
    document.getElementById('ai-redact-pii').checked = Boolean(state.ai.redactPii);
    if (!document.getElementById('ai-baseurl-input').value) {
      document.getElementById('ai-baseurl-input').value = state.ai.baseUrl || 'https://api.deepseek.com';
    }
    if (state.sidePanelOpen && state.sidePanelView === 'ai' && !state.ai.hasApiKey) {
      document.getElementById('ai-drawer').hidden = false;
    }
  }
}

function renderSideBookmarks(list) {
  const container = document.getElementById('sp-bookmarks-list');
  container.innerHTML = '';
  if (!list.length) {
    container.innerHTML = '<div class="sp-empty">暂无书签，点击地址栏星标添加</div>';
    return;
  }
  for (const bm of list) {
    const row = document.createElement('div');
    row.className = 'sp-list-row';
    if (bm.icon) {
      const img = document.createElement('img');
      img.src = bm.icon;
      row.appendChild(img);
    }
    const info = document.createElement('div');
    info.className = 'sp-list-info';
    info.innerHTML = '<div class="sp-list-title"></div><div class="sp-list-sub"></div>';
    info.querySelector('.sp-list-title').textContent = bm.title;
    info.querySelector('.sp-list-sub').textContent = bm.url;
    row.appendChild(info);
    row.addEventListener('click', () => api.navigate(bm.url));
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      api.showBookmarkMenu(bm.id);
    });
    container.appendChild(row);
  }
}

function renderSideHistory(list) {
  const container = document.getElementById('sp-history-list');
  container.innerHTML = '';
  if (!list.length) {
    container.innerHTML = '<div class="sp-empty">无痕会话暂无浏览记录</div>';
    return;
  }
  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'sp-list-row';
    if (item.favicon) {
      const img = document.createElement('img');
      img.src = item.favicon;
      row.appendChild(img);
    }
    const info = document.createElement('div');
    info.className = 'sp-list-info';
    info.innerHTML = '<div class="sp-list-title"></div><div class="sp-list-sub"></div>';
    info.querySelector('.sp-list-title').textContent = item.title || item.url;
    info.querySelector('.sp-list-sub').textContent = item.url;
    row.appendChild(info);
    row.addEventListener('click', () => api.newTab(item.url));
    container.appendChild(row);
  }
}

function renderSideDownloads(list) {
  const container = document.getElementById('sp-downloads-list');
  container.innerHTML = '';
  if (!list.length) {
    container.innerHTML = '<div class="sp-empty">本次会话暂无下载内容</div>';
    return;
  }
  for (const dl of list) {
    const row = document.createElement('div');
    row.className = 'sp-list-row';
    const info = document.createElement('div');
    info.className = 'sp-list-info';
    info.innerHTML = '<div class="sp-list-title"></div><div class="sp-list-sub"></div>';
    info.querySelector('.sp-list-title').textContent = dl.filename;
    const statusText =
      dl.state === 'completed'
        ? `已完成 · ${formatBytes(dl.totalBytes || dl.receivedBytes)}`
        : dl.state === 'progressing'
        ? `下载中 ${formatBytes(dl.receivedBytes)}${dl.totalBytes ? ' / ' + formatBytes(dl.totalBytes) : ''}`
        : dl.state;
    info.querySelector('.sp-list-sub').textContent = statusText;
    row.appendChild(info);
    if (dl.savePath && dl.state === 'completed') {
      row.addEventListener('click', () => api.showDownloadInFolder(dl.savePath));
    }
    container.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// Chrome Toolbar, Tab Strip & Popup Actions
// ---------------------------------------------------------------------------
document.getElementById('btn-new-tab').addEventListener('click', () => api.newTab());
document.getElementById('btn-tab-search').addEventListener('click', () => api.openPopup('tab-search'));
document.getElementById('tab-drag-spacer').addEventListener('dblclick', () => api.newTab());

document.getElementById('btn-back').addEventListener('click', () => api.navAction('back'));
document.getElementById('btn-forward').addEventListener('click', () => api.navAction('forward'));
document.getElementById('btn-reload').addEventListener('click', () => {
  const isLoading = document.getElementById('btn-reload').classList.contains('loading');
  api.navAction(isLoading ? 'stop' : 'reload');
});

document.getElementById('btn-site-info').addEventListener('click', () => api.openPopup('site-info'));
document.getElementById('btn-zoom-pill').addEventListener('click', () => api.zoom('reset'));
document.getElementById('btn-star').addEventListener('click', () => api.toggleBookmark());

document.getElementById('btn-downloads').addEventListener('click', () => api.toggleSidePanel('downloads'));
document.getElementById('btn-ask-deepseek').addEventListener('click', () => api.toggleSidePanel('ai'));
document.getElementById('btn-privacy').addEventListener('click', () => api.toggleSidePanel('privacy'));
document.getElementById('btn-side-panel').addEventListener('click', () => api.toggleSidePanel());
document.getElementById('btn-profile').addEventListener('click', () => api.toggleSidePanel('privacy'));
document.getElementById('btn-menu').addEventListener('click', () => api.openPopup('menu'));
document.getElementById('btn-all-bookmarks').addEventListener('click', () => api.toggleSidePanel('bookmarks', true));

document.getElementById('sp-switcher').addEventListener('change', (e) => {
  api.toggleSidePanel(e.target.value, true);
});
document.getElementById('sp-add-bookmark').addEventListener('click', () => api.toggleBookmark());
document.getElementById('sp-clear-history').addEventListener('click', () => api.clearHistory());

document.querySelectorAll('[data-close-panel]').forEach((btn) => {
  btn.addEventListener('click', () => api.toggleSidePanel(null, false));
});

// Appearance theme picker & preferences
document.querySelectorAll('.theme-swatch').forEach((btn) => {
  btn.addEventListener('click', () => api.setTheme(btn.dataset.themePick));
});
document.getElementById('pref-bookmarks-bar').addEventListener('change', () => api.toggleBookmarksBar());
document.getElementById('pref-search-engine').addEventListener('change', (e) => {
  api.updateConfig({ searchEngine: e.target.value });
});

// Omnibox focus / blur / submit
const urlInput = document.getElementById('url-input');
urlInput.addEventListener('focus', () => {
  api.closePopup();
  setTimeout(() => urlInput.select(), 0);
});
urlInput.addEventListener('blur', () => {
  const activeTab = state && state.tabs ? state.tabs.find((t) => t.active) : null;
  const activeUrl = activeTab ? activeTab.url || '' : '';
  urlInput.value = activeUrl;
  updateOmniboxDisplay(activeUrl);
});

document.getElementById('url-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const val = urlInput.value.trim();
  api.navigate(val);
  urlInput.blur();
});

// Privacy toggles
document.querySelectorAll('.switch[data-key]').forEach((el) => {
  el.addEventListener('change', () => api.updateConfig({ [el.dataset.key]: el.checked }));
});

document.getElementById('btn-enable-all').addEventListener('click', () => {
  const next = {};
  for (const k of SHIELD_KEYS) next[k] = true;
  api.updateConfig(next);
});

document.getElementById('btn-disable-all').addEventListener('click', () => {
  const next = { alwaysFullscreen: false };
  for (const k of SHIELD_KEYS) next[k] = false;
  api.updateConfig(next);
});

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () =>
    api.updateConfig({ spoofWidth: Number(btn.dataset.w), spoofHeight: Number(btn.dataset.h) })
  );
});

document.getElementById('btn-apply-dim').addEventListener('click', () => {
  const w = Math.max(800, Math.min(7680, parseInt(document.getElementById('spoof-width').value, 10) || 1920));
  const h = Math.max(600, Math.min(4320, parseInt(document.getElementById('spoof-height').value, 10) || 1080));
  api.updateConfig({ spoofWidth: w, spoofHeight: h });
});

document.getElementById('btn-clear-data').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const orig = btn.textContent;
  btn.textContent = '已清除 ✓';
  await api.clearData();
  setTimeout(() => {
    btn.textContent = orig;
  }, 1400);
});

// ---------------------------------------------------------------------------
// DeepSeek AI Side Panel
// ---------------------------------------------------------------------------
document.getElementById('btn-ai-settings').addEventListener('click', () => {
  const drawer = document.getElementById('ai-drawer');
  drawer.hidden = !drawer.hidden;
  document.getElementById('ai-drawer-msg').textContent = '';
});

document.getElementById('btn-ai-save').addEventListener('click', async () => {
  const apiKey = document.getElementById('ai-key-input').value.trim();
  const baseUrl = document.getElementById('ai-baseurl-input').value.trim();
  const partial = { baseUrl };
  if (apiKey) partial.apiKey = apiKey;
  await api.updateAiSettings(partial);
  document.getElementById('ai-drawer-msg').textContent = '已保存配置 ✓';
  setTimeout(() => {
    document.getElementById('ai-drawer').hidden = true;
  }, 500);
});

document.getElementById('btn-ai-test').addEventListener('click', async () => {
  const apiKey = document.getElementById('ai-key-input').value.trim();
  const baseUrl = document.getElementById('ai-baseurl-input').value.trim();
  const msgEl = document.getElementById('ai-drawer-msg');
  msgEl.textContent = '正在测试连接…';
  const res = await api.testAiConnection(apiKey, baseUrl);
  msgEl.textContent = res ? res.message : '测试失败';
});

document.getElementById('ai-model-select').addEventListener('change', (e) => {
  api.updateAiSettings({ model: e.target.value });
});

document.getElementById('ai-redact-pii').addEventListener('change', (e) => {
  api.updateAiSettings({ redactPii: e.target.checked });
});

document.getElementById('btn-ai-tab-chip').addEventListener('click', () => {
  includePage = !includePage;
  document.getElementById('btn-ai-tab-chip').classList.toggle('active', includePage);
  document.getElementById('ai-tab-x').textContent = includePage ? '×' : '+';
});

document.getElementById('btn-ai-new').addEventListener('click', () => {
  if (activeRequestId) {
    api.abortAi();
    finishStream();
  }
  chatHistory = [];
  document.querySelectorAll('#ai-messages .msg').forEach((n) => n.remove());
  document.getElementById('ai-welcome').hidden = false;
});

document.querySelectorAll('.sug-btn').forEach((btn) => {
  btn.addEventListener('click', () => sendAiPrompt(btn.dataset.prompt));
});

const aiInput = document.getElementById('ai-input');
aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    document.getElementById('ai-form').requestSubmit();
  }
});

document.getElementById('ai-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (activeRequestId) {
    api.abortAi();
    return;
  }
  const text = aiInput.value.trim();
  if (!text) return;
  aiInput.value = '';
  sendAiPrompt(text);
});

function appendChatMsg(role, text) {
  document.getElementById('ai-welcome').hidden = true;
  const box = document.getElementById('ai-messages');
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  return el;
}

function finishStream() {
  activeRequestId = null;
  activeAssistantNode = null;
  activeReasoningNode = null;
  activeContentNode = null;
  activeContentText = '';
  document.getElementById('btn-ai-send').classList.remove('streaming');
}

function sendAiPrompt(text) {
  if (!state || !state.ai || !state.ai.hasApiKey) {
    document.getElementById('ai-drawer').hidden = false;
    document.getElementById('ai-drawer-msg').textContent = '请先输入并保存 DeepSeek API Key';
    return;
  }

  appendChatMsg('user', text);
  chatHistory.push({ role: 'user', content: text });

  const reqId = 'req-' + Date.now();
  activeRequestId = reqId;
  activeContentText = '';
  activeReasoningNode = null;
  activeAssistantNode = appendChatMsg('assistant', '思考中…');
  activeContentNode = null;
  document.getElementById('btn-ai-send').classList.add('streaming');

  api.sendAiMessage({
    requestId: reqId,
    messages: chatHistory,
    includePage,
    redactPii: document.getElementById('ai-redact-pii').checked
  });
}

api.onAiChunk((data) => {
  if (!data || data.requestId !== activeRequestId || !activeAssistantNode) return;
  const box = document.getElementById('ai-messages');
  if (!activeContentNode) {
    activeAssistantNode.textContent = '';
    activeContentNode = document.createElement('div');
    activeAssistantNode.appendChild(activeContentNode);
  }
  if (data.type === 'reasoning' && data.text) {
    if (!activeReasoningNode) {
      activeReasoningNode = document.createElement('div');
      activeReasoningNode.className = 'msg-reasoning';
      activeAssistantNode.insertBefore(activeReasoningNode, activeContentNode);
    }
    activeReasoningNode.textContent += data.text;
  }
  if (data.type === 'content' && data.text) {
    activeContentText += data.text;
    activeContentNode.textContent = activeContentText;
  }
  box.scrollTop = box.scrollHeight;
});

api.onAiDone((data) => {
  if (!data || data.requestId !== activeRequestId) return;
  if (activeContentText) {
    chatHistory.push({ role: 'assistant', content: activeContentText });
  } else if (data.aborted && activeAssistantNode) {
    activeAssistantNode.textContent = '（已停止生成）';
  }
  finishStream();
});

api.onAiError((data) => {
  if (!data || data.requestId !== activeRequestId) return;
  if (activeAssistantNode) {
    activeAssistantNode.className = 'msg error';
    activeAssistantNode.textContent = data.message || '请求失败';
  }
  finishStream();
});

api.onState(renderState);
api.onFocusUrl(() => {
  urlInput.focus();
  urlInput.select();
});

api.getState().then(renderState);
