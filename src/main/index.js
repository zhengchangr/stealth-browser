'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu } = require('electron');
const { StealthInjector } = require('./stealth-injector');

// Prevent Chromium from throttling timers/rAF or detecting window occlusion when minimized/hidden
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const CHROME_HEIGHT = 86;
const PANEL_WIDTH = 340;
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const HOME_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'home.html');
const HOME_PAGE_URL = pathToFileURL(HOME_PAGE_FILE).href;
const HOME_DISPLAY_URL = '';

const TEST_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'test-page.html');
const TEST_PAGE_URL = pathToFileURL(TEST_PAGE_FILE).href;
const TEST_DISPLAY_URL = 'stealth://test';

let mainWindow = null;
let incognitoSession = null;
let privacyPanelOpen = false;
let nextTabId = 1;
let activeTabId = null;

/** @type {Map<number, { id: number, view: WebContentsView, injector: StealthInjector, title: string, url: string, displayUrl: string, loading: boolean, canGoBack: boolean, canGoForward: boolean }>} */
const tabs = new Map();

// Default privacy configuration — all anti-detection features enabled out of the box
let stealthConfig = {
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
  hideWebdriver: true,
  incognito: true
};

function getConfig() {
  return { ...stealthConfig };
}

function toDisplayUrl(rawUrl) {
  if (!rawUrl) return '';
  if (rawUrl.startsWith(HOME_PAGE_URL) || rawUrl.includes('/renderer/home.html')) {
    return HOME_DISPLAY_URL;
  }
  if (rawUrl.startsWith(TEST_PAGE_URL) || rawUrl.includes('/renderer/test-page.html')) {
    return TEST_DISPLAY_URL;
  }
  return rawUrl;
}

function normalizeInputUrl(input) {
  const trimmed = (input || '').trim();
  if (!trimmed || trimmed === 'stealth://home') return HOME_PAGE_URL;
  if (trimmed === TEST_DISPLAY_URL || trimmed === 'stealth://test') {
    return TEST_PAGE_URL;
  }
  if (/^https?:\/\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#:].*)?$/.test(trimmed)) {
    return 'https://' + trimmed;
  }
  return 'https://www.bing.com/search?q=' + encodeURIComponent(trimmed);
}

function layoutActiveView() {
  if (!mainWindow || mainWindow.isDestroyed() || activeTabId === null) return;
  const tab = tabs.get(activeTabId);
  if (!tab) return;
  const [contentWidth, contentHeight] = mainWindow.getContentSize();
  const viewWidth = Math.max(200, contentWidth - (privacyPanelOpen ? PANEL_WIDTH : 0));
  const viewHeight = Math.max(100, contentHeight - CHROME_HEIGHT);
  tab.view.setBounds({
    x: 0,
    y: CHROME_HEIGHT,
    width: viewWidth,
    height: viewHeight
  });
}

function broadcastState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const tabList = [];
  for (const t of tabs.values()) {
    tabList.push({
      id: t.id,
      title: t.title || '新标签页',
      url: t.displayUrl || t.url,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
      active: t.id === activeTabId
    });
  }
  mainWindow.webContents.send('browser:state', {
    tabs: tabList,
    activeTabId,
    config: getConfig(),
    privacyPanelOpen
  });
}

function handleBrowserAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const activeTab = activeTabId !== null ? tabs.get(activeTabId) : null;

  switch (action) {
    case 'new-tab':
      createTab('stealth://home');
      break;
    case 'close-tab':
      if (activeTabId !== null) closeTab(activeTabId);
      break;
    case 'reload':
      if (activeTab && !activeTab.view.webContents.isDestroyed()) {
        activeTab.view.webContents.reload();
      }
      break;
    case 'back':
      if (activeTab && activeTab.view.webContents.navigationHistory.canGoBack()) {
        activeTab.view.webContents.navigationHistory.goBack();
      }
      break;
    case 'forward':
      if (activeTab && activeTab.view.webContents.navigationHistory.canGoForward()) {
        activeTab.view.webContents.navigationHistory.goForward();
      }
      break;
    case 'focus-url':
      mainWindow.webContents.focus();
      mainWindow.webContents.send('browser:focus-url');
      break;
    case 'quit':
      app.quit();
      break;
  }
}

async function createTab(initialUrl = 'stealth://home', activate = true) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;

  const id = nextTabId++;
  const view = new WebContentsView({
    webPreferences: {
      session: incognitoSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: true
    }
  });

  const wc = view.webContents;
  wc.setUserAgent(CHROME_UA);

  const injector = new StealthInjector(wc, getConfig, handleBrowserAction);
  await injector.attach();

  const tab = {
    id,
    view,
    injector,
    title: '加载中...',
    url: '',
    displayUrl: '',
    loading: true,
    canGoBack: false,
    canGoForward: false
  };
  tabs.set(id, tab);

  const updateNavFlags = () => {
    if (wc.isDestroyed()) return;
    tab.canGoBack = wc.navigationHistory.canGoBack();
    tab.canGoForward = wc.navigationHistory.canGoForward();
    broadcastState();
  };

  wc.on('page-title-updated', (_e, title) => {
    tab.title = title || tab.displayUrl || '新标签页';
    broadcastState();
  });

  wc.on('did-start-loading', () => {
    tab.loading = true;
    broadcastState();
  });

  wc.on('did-stop-loading', () => {
    tab.loading = false;
    tab.url = wc.getURL();
    tab.displayUrl = toDisplayUrl(tab.url);
    if (!tab.title || tab.title === '加载中...') {
      tab.title = wc.getTitle() || tab.displayUrl || '新标签页';
    }
    updateNavFlags();
  });

  wc.on('did-navigate', (_e, url) => {
    if (
      url !== 'about:blank' &&
      wc.navigationHistory.length() >= 2 &&
      wc.navigationHistory.getEntryAtIndex(0).url === 'about:blank'
    ) {
      wc.navigationHistory.removeEntryAtIndex(0);
    }
    tab.url = url;
    tab.displayUrl = toDisplayUrl(url);
    updateNavFlags();
  });

  wc.on('did-navigate-in-page', (_e, url) => {
    tab.url = url;
    tab.displayUrl = toDisplayUrl(url);
    updateNavFlags();
  });

  wc.setWindowOpenHandler(({ url }) => {
    if (url && /^https?:\/\//i.test(url)) {
      createTab(url, true);
    }
    return { action: 'deny' };
  });

  if (activate) {
    activateTab(id);
  }

  const targetUrl = normalizeInputUrl(initialUrl);
  wc.loadURL(targetUrl).catch((err) => {
    console.warn('[Tab] loadURL error:', err.message);
  });

  broadcastState();
  return id;
}

function activateTab(id) {
  if (!mainWindow || mainWindow.isDestroyed() || !tabs.has(id)) return;

  if (activeTabId !== null && activeTabId !== id) {
    const prev = tabs.get(activeTabId);
    if (prev) {
      try {
        mainWindow.contentView.removeChildView(prev.view);
      } catch (_) {}
    }
  }

  activeTabId = id;
  const next = tabs.get(id);
  mainWindow.contentView.addChildView(next.view);
  layoutActiveView();
  broadcastState();
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;

  try {
    mainWindow.contentView.removeChildView(tab.view);
  } catch (_) {}

  tab.injector.destroy();
  if (!tab.view.webContents.isDestroyed()) {
    tab.view.webContents.close();
  }
  tabs.delete(id);

  if (activeTabId === id) {
    activeTabId = null;
    const remaining = Array.from(tabs.keys());
    if (remaining.length > 0) {
      activateTab(remaining[remaining.length - 1]);
    } else {
      createTab('stealth://home', true);
      return;
    }
  }
  broadcastState();
}

async function clearIncognitoData() {
  if (!incognitoSession) return;
  try {
    await incognitoSession.clearCache();
    await incognitoSession.clearStorageData();
  } catch (_) {}
}

function setupAppMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: '关于隐私浏览器' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出（并清除痕迹）' }
      ]
    },
    {
      label: '标签页',
      submenu: [
        { label: '新建标签页', accelerator: 'CmdOrCtrl+T', click: () => handleBrowserAction('new-tab') },
        { label: '关闭当前标签页', accelerator: 'CmdOrCtrl+W', click: () => handleBrowserAction('close-tab') },
        { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => handleBrowserAction('reload') },
        { label: '聚焦地址栏', accelerator: 'CmdOrCtrl+L', click: () => handleBrowserAction('focus-url') },
        { type: 'separator' },
        {
          label: '打开防检测测试页',
          accelerator: 'CmdOrCtrl+Shift+T',
          click: () => createTab(TEST_DISPLAY_URL, true)
        }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'togglefullscreen', label: '切换全屏' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('browser:get-state', () => {
    const tabList = [];
    for (const t of tabs.values()) {
      tabList.push({
        id: t.id,
        title: t.title || '新标签页',
        url: t.displayUrl || t.url,
        loading: t.loading,
        canGoBack: t.canGoBack,
        canGoForward: t.canGoForward,
        active: t.id === activeTabId
      });
    }
    return {
      tabs: tabList,
      activeTabId,
      config: getConfig(),
      privacyPanelOpen
    };
  });

  ipcMain.handle('browser:new-tab', (_e, url) => createTab(url || 'stealth://home', true));
  ipcMain.handle('browser:activate-tab', (_e, id) => activateTab(id));
  ipcMain.handle('browser:close-tab', (_e, id) => closeTab(id));

  ipcMain.handle('browser:navigate', (_e, input) => {
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab) return;
    const url = normalizeInputUrl(input);
    tab.view.webContents.loadURL(url).catch(() => {});
  });

  ipcMain.handle('browser:nav-action', (_e, action) => {
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') wc.reload();
    else if (action === 'stop') wc.stop();
  });

  ipcMain.handle('browser:toggle-privacy-panel', (_e, forcedState) => {
    privacyPanelOpen = typeof forcedState === 'boolean' ? forcedState : !privacyPanelOpen;
    layoutActiveView();
    broadcastState();
    return privacyPanelOpen;
  });

  ipcMain.handle('browser:update-config', async (_e, partial) => {
    if (partial && typeof partial === 'object') {
      stealthConfig = { ...stealthConfig, ...partial };
      // Push updated config immediately to all open tabs
      const syncs = [];
      for (const tab of tabs.values()) {
        syncs.push(tab.injector.syncConfig());
      }
      await Promise.allSettled(syncs);
      broadcastState();
    }
    return getConfig();
  });

  ipcMain.handle('browser:clear-data', async () => {
    await clearIncognitoData();
    return true;
  });
}

async function createMainWindow() {
  // Ephemeral in-memory incognito session (no "persist:" prefix)
  incognitoSession = session.fromPartition('stealth-incognito-' + Date.now());
  incognitoSession.setUserAgent(CHROME_UA);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 680,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 12 },
    backgroundColor: '#f0f0f1',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'chrome-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.on('resize', layoutActiveView);
  mainWindow.on('maximize', layoutActiveView);
  mainWindow.on('unmaximize', layoutActiveView);
  mainWindow.on('enter-full-screen', layoutActiveView);
  mainWindow.on('leave-full-screen', layoutActiveView);

  await mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  await createTab('stealth://home', true);
}

app.whenReady().then(async () => {
  setupAppMenu();
  registerIpc();
  await createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', async () => {
  if (stealthConfig.incognito) {
    await clearIncognitoData();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
