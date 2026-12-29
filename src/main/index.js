'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, clipboard, shell, safeStorage } = require('electron');
const { StealthInjector } = require('./stealth-injector');
const { DeepSeekService } = require('./deepseek-service');
const { PrivacyShield } = require('./privacy-shield');

// Prevent Chromium from throttling timers/rAF or detecting window occlusion when minimized/hidden
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Prevent WebRTC from leaking local/public IPs over non-proxied UDP
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');

const TAB_STRIP_HEIGHT = 40;
const TOOLBAR_HEIGHT = 46;
const TOP_BASE_HEIGHT = TAB_STRIP_HEIGHT + TOOLBAR_HEIGHT; // 86px
const BOOKMARKS_HEIGHT = 34;
const PANEL_WIDTH = 380;
const FRAME_GUTTER = 8;

const CHROME_VERSION = (process.versions && process.versions.chrome) || '134.0.0.0';
const CHROME_MAJOR = CHROME_VERSION.split('.')[0] || '134';
const CHROME_UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;

const APP_VERSION = require('../../package.json').version || '1.1.0';
const HOME_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'home.html');
const HOME_PAGE_URL = pathToFileURL(HOME_PAGE_FILE).href;
const SETTINGS_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'settings.html');
const SETTINGS_PAGE_URL = pathToFileURL(SETTINGS_PAGE_FILE).href;
const SETTINGS_DISPLAY_URL = 'stealth://settings';
const WHATS_NEW_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'whats-new.html');
const WHATS_NEW_PAGE_URL = pathToFileURL(WHATS_NEW_PAGE_FILE).href;
const WHATS_NEW_DISPLAY_URL = 'chrome://whats-new';
const TEST_PAGE_FILE = path.join(__dirname, '..', 'renderer', 'test-page.html');
const TEST_PAGE_URL = pathToFileURL(TEST_PAGE_FILE).href;
const TEST_DISPLAY_URL = 'stealth://test';

const THEME_FRAME_COLORS = {
  blue: '#d3e3fd',
  grey: '#eef0f2',
  dark: '#202124',
  green: '#d3ebd8',
  rose: '#f8d8d8',
  lavender: '#e4dcfa'
};

function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function isValidTheme(theme) {
  return Boolean(THEME_FRAME_COLORS[theme] || isHexColor(theme));
}

function resolveFrameColor(theme) {
  if (THEME_FRAME_COLORS[theme]) return THEME_FRAME_COLORS[theme];
  if (isHexColor(theme)) return theme;
  return THEME_FRAME_COLORS.grey;
}

const SEARCH_ENGINES = {
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  baidu: 'https://www.baidu.com/s?wd=',
  ddg: 'https://duckduckgo.com/?q='
};

const DEFAULT_BOOKMARKS = [
  { id: 'bm-google', title: 'Google', url: 'https://www.google.com', icon: './icons/google.ico' },
  { id: 'bm-bing', title: 'Bing', url: 'https://www.bing.com', icon: './icons/bing.ico' },
  { id: 'bm-github', title: 'GitHub', url: 'https://github.com', icon: './icons/github.ico' },
  { id: 'bm-test', title: '行为检测诊断', url: 'stealth://test', icon: '' }
];

const VALID_SIDE_VIEWS = new Set(['ai', 'privacy', 'bookmarks', 'history', 'downloads', 'appearance']);

let mainWindow = null;
let popupView = null;
let popupReady = false;
let activePopup = null; // null | 'menu' | 'tab-search' | 'find' | 'site-info'
let incognitoSession = null;
let privacyShield = null;
let deepseek = null;
let clipboardClearTimer = null;
let sidePanelOpen = false;
let sidePanelView = 'ai';
let showBookmarksBar = true;
let currentTheme = 'grey';
let lastWhatsNewVersion = '';
let windowFocused = true;
let nextTabId = 1;
let activeTabId = null;
let bookmarks = [...DEFAULT_BOOKMARKS];
let closedTabs = []; // Stack of recently closed tabs (max 20)
let sessionHistory = []; // In-memory session history (max 100)
let downloads = []; // In-memory session downloads

/** @type {Map<number, { id: number, view: WebContentsView, devtoolsView: WebContentsView | null, injector: StealthInjector, title: string, url: string, displayUrl: string, favicon: string, loading: boolean, canGoBack: boolean, canGoForward: boolean, pinned: boolean, muted: boolean, audible: boolean }>} */
const tabs = new Map();

function generateFingerprintSeed() {
  return crypto.randomBytes(4).readUInt32BE(0);
}

const DEFAULT_STEALTH_CONFIG = Object.freeze({
  protectionLevel: 'enhanced',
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
  incognito: true,
  blockTrackers: true,
  stripTrackingParams: true,
  blockThirdPartyCookies: true,
  stripReferer: true,
  httpsOnly: true,
  strictPermissions: true,
  antiFingerprint: true,
  blockWebRtc: true,
  contentProtection: false,
  clipboardAutoClear: false,
  searchEngine: 'google'
});

let stealthConfig = { ...DEFAULT_STEALTH_CONFIG, fingerprintSeed: generateFingerprintSeed() };

function applyContentProtection() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setContentProtection(Boolean(stealthConfig.contentProtection));
  }
}

function scheduleClipboardAutoClear() {
  if (!stealthConfig.clipboardAutoClear) return;
  if (clipboardClearTimer) {
    clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
  }
  setTimeout(() => {
    const captured = clipboard.readText();
    if (!captured) return;
    clipboardClearTimer = setTimeout(() => {
      clipboardClearTimer = null;
      try {
        if (clipboard.readText() === captured) {
          clipboard.clear();
        }
      } catch (_) {}
    }, 30000);
  }, 150);
}

function getConfig() {
  return { ...stealthConfig, chromeMajor: CHROME_MAJOR, chromeVersion: CHROME_VERSION };
}

function getPrefsFile() {
  return path.join(app.getPath('userData'), 'browser-prefs.json');
}

function getBookmarksFile() {
  return path.join(app.getPath('userData'), 'bookmarks.json');
}

function loadPrefs() {
  try {
    const file = getPrefsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        if (parsed.theme && isValidTheme(parsed.theme)) currentTheme = parsed.theme;
        if (typeof parsed.showBookmarksBar === 'boolean') showBookmarksBar = parsed.showBookmarksBar;
        if (parsed.searchEngine && SEARCH_ENGINES[parsed.searchEngine]) {
          stealthConfig.searchEngine = parsed.searchEngine;
        }
        if (typeof parsed.lastWhatsNewVersion === 'string') {
          lastWhatsNewVersion = parsed.lastWhatsNewVersion;
        }
        if (parsed.stealthConfig && typeof parsed.stealthConfig === 'object') {
          for (const key of Object.keys(DEFAULT_STEALTH_CONFIG)) {
            if (key in parsed.stealthConfig && typeof parsed.stealthConfig[key] === typeof DEFAULT_STEALTH_CONFIG[key]) {
              stealthConfig[key] = parsed.stealthConfig[key];
            }
          }
          if (parsed.searchEngine && SEARCH_ENGINES[parsed.searchEngine]) {
            stealthConfig.searchEngine = parsed.searchEngine;
          }
        }
      }
    }
  } catch (_) {}
}

function savePrefs() {
  try {
    const persistedStealth = {};
    for (const key of Object.keys(DEFAULT_STEALTH_CONFIG)) {
      persistedStealth[key] = stealthConfig[key];
    }
    fs.writeFileSync(
      getPrefsFile(),
      JSON.stringify(
        {
          theme: currentTheme,
          showBookmarksBar,
          searchEngine: stealthConfig.searchEngine,
          lastWhatsNewVersion,
          stealthConfig: persistedStealth
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (_) {}
}

function loadBookmarks() {
  try {
    const file = getBookmarksFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        bookmarks = parsed;
      } else if (parsed && parsed.encrypted && safeStorage.isEncryptionAvailable()) {
        const decrypted = safeStorage.decryptString(Buffer.from(parsed.encrypted, 'base64'));
        const list = JSON.parse(decrypted);
        if (Array.isArray(list) && list.length > 0) {
          bookmarks = list;
        }
      }
    }
  } catch (_) {}
}

function saveBookmarks() {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(JSON.stringify(bookmarks)).toString('base64');
      fs.writeFileSync(getBookmarksFile(), JSON.stringify({ encrypted }, null, 2), 'utf8');
    } else {
      fs.writeFileSync(getBookmarksFile(), JSON.stringify(bookmarks, null, 2), 'utf8');
    }
  } catch (_) {}
}

function matchesInternalFileUrl(rawUrl, expectedBaseUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (!rawUrl.startsWith(expectedBaseUrl)) return false;
  const nextChar = rawUrl.charAt(expectedBaseUrl.length);
  return nextChar === '' || nextChar === '?' || nextChar === '#';
}

function getHomeUrlWithParams() {
  return `${HOME_PAGE_URL}?theme=${encodeURIComponent(currentTheme)}&engine=${encodeURIComponent(stealthConfig.searchEngine)}`;
}

function isHomeUrl(rawUrl) {
  return matchesInternalFileUrl(rawUrl, HOME_PAGE_URL);
}

function getSettingsUrlWithParams() {
  return `${SETTINGS_PAGE_URL}?theme=${encodeURIComponent(currentTheme)}`;
}

function isSettingsUrl(rawUrl) {
  return matchesInternalFileUrl(rawUrl, SETTINGS_PAGE_URL);
}

function getWhatsNewUrlWithParams() {
  return `${WHATS_NEW_PAGE_URL}?theme=${encodeURIComponent(currentTheme)}&version=${encodeURIComponent(APP_VERSION)}`;
}

function isWhatsNewUrl(rawUrl) {
  return matchesInternalFileUrl(rawUrl, WHATS_NEW_PAGE_URL);
}

function openSettingsTab() {
  closePopup();
  for (const t of tabs.values()) {
    if (isSettingsUrl(t.url)) {
      activateTab(t.id);
      return t.id;
    }
  }
  return createTab(SETTINGS_DISPLAY_URL, true);
}

function openWhatsNewTab() {
  closePopup();
  for (const t of tabs.values()) {
    if (isWhatsNewUrl(t.url)) {
      activateTab(t.id);
      return t.id;
    }
  }
  return createTab(WHATS_NEW_DISPLAY_URL, true);
}

async function handleSettingsCommand(cmd) {
  if (!cmd || !cmd.action) return;
  switch (cmd.action) {
    case 'set-theme':
      setTheme(cmd.data);
      break;
    case 'toggle-bookmarks-bar':
      showBookmarksBar = !showBookmarksBar;
      savePrefs();
      layoutActiveView();
      broadcastState();
      break;
    case 'zoom':
      adjustZoom(cmd.data);
      break;
    case 'update-config':
      if (cmd.data && typeof cmd.data === 'object') {
        stealthConfig = { ...stealthConfig, ...cmd.data };
        savePrefs();
        applyContentProtection();
        await Promise.allSettled(Array.from(tabs.values()).map((t) => t.injector.syncConfig()));
        broadcastState();
      }
      break;
    case 'clear-data':
      await clearIncognitoData();
      break;
    case 'burn-session':
      await burnSession();
      break;
    case 'update-ai':
      if (deepseek && cmd.data && typeof cmd.data === 'object') {
        const safeAiData = { ...cmd.data };
        if (typeof safeAiData.baseUrl === 'string' && safeAiData.baseUrl.trim()) {
          try {
            const parsedBase = new URL(safeAiData.baseUrl.trim());
            const isLocal = parsedBase.hostname === 'localhost' || parsedBase.hostname === '127.0.0.1';
            if (parsedBase.protocol !== 'https:' && !(parsedBase.protocol === 'http:' && isLocal)) {
              delete safeAiData.baseUrl;
            }
          } catch (_) {
            delete safeAiData.baseUrl;
          }
        }
        deepseek.updateSettings(safeAiData);
        broadcastState();
      }
      break;
    case 'open-side-panel':
      toggleSidePanel(cmd.data, true);
      break;
    case 'open-settings':
      openSettingsTab();
      break;
    case 'open-whats-new':
      openWhatsNewTab();
      break;
    case 'new-isolated-tab':
      createTab(cmd.data || 'stealth://home', true, { isolated: true });
      break;
    case 'new-tab':
      createTab(cmd.data || 'stealth://home', true);
      break;
    case 'reset-settings':
      stealthConfig = { ...DEFAULT_STEALTH_CONFIG, fingerprintSeed: generateFingerprintSeed() };
      showBookmarksBar = true;
      setTheme('grey');
      savePrefs();
      applyContentProtection();
      layoutActiveView();
      await Promise.allSettled(Array.from(tabs.values()).map((t) => t.injector.syncConfig()));
      broadcastState();
      break;
  }
}

function getTopChromeHeight() {
  return TOP_BASE_HEIGHT + (showBookmarksBar ? BOOKMARKS_HEIGHT : 0);
}

function toDisplayUrl(rawUrl) {
  if (!rawUrl) return '';
  if (isHomeUrl(rawUrl)) return '';
  if (isSettingsUrl(rawUrl)) return SETTINGS_DISPLAY_URL;
  if (isWhatsNewUrl(rawUrl)) return WHATS_NEW_DISPLAY_URL;
  if (matchesInternalFileUrl(rawUrl, TEST_PAGE_URL)) return TEST_DISPLAY_URL;
  return rawUrl;
}

function normalizeInputUrl(input) {
  const trimmed = (input || '').trim();
  if (!trimmed || trimmed === 'stealth://home' || trimmed === 'chrome://newtab') return getHomeUrlWithParams();
  if (trimmed === SETTINGS_DISPLAY_URL || trimmed === 'chrome://settings') return getSettingsUrlWithParams();
  if (trimmed === WHATS_NEW_DISPLAY_URL || trimmed === 'stealth://whats-new') return getWhatsNewUrlWithParams();
  if (trimmed === TEST_DISPLAY_URL || trimmed === 'stealth://test') return TEST_PAGE_URL;
  if (/^https?:\/\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#:].*)?$/.test(trimmed)) return 'https://' + trimmed;
  const searchBase = SEARCH_ENGINES[stealthConfig.searchEngine] || SEARCH_ENGINES.google;
  return searchBase + encodeURIComponent(trimmed);
}

let savePrefsTimer = null;
let themeSyncTimer = null;

function savePrefsDebounced() {
  if (savePrefsTimer) clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    savePrefsTimer = null;
    savePrefs();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(resolveFrameColor(currentTheme));
    }
  }, 180);
}

function flushThemeSync() {
  themeSyncTimer = null;
  // Live-sync theme to any open New Tab or What's New pages
  for (const t of tabs.values()) {
    const wc = t.view && t.view.webContents;
    if (!wc || wc.isDestroyed() || wc.isCrashed()) continue;
    const tabUrl = wc.getURL();
    if (isHomeUrl(tabUrl) || isWhatsNewUrl(tabUrl)) {
      wc.executeJavaScript(`if (window.__applyChromeTheme) window.__applyChromeTheme(${JSON.stringify(currentTheme)});`, true)
        .catch(() => {});
    }
  }
  broadcastState();
}

function setTheme(theme) {
  if (!isValidTheme(theme)) return currentTheme;
  const normalized = isHexColor(theme) ? theme.toLowerCase() : theme;
  if (normalized === currentTheme) return currentTheme;
  currentTheme = normalized;
  savePrefsDebounced();
  if (!themeSyncTimer) {
    themeSyncTimer = setTimeout(flushThemeSync, 60);
  }
  return currentTheme;
}

function recordHistory(tab) {
  if (!tab || !tab.displayUrl || tab.displayUrl.startsWith('stealth://') || tab.url === 'about:blank') return;
  const last = sessionHistory[0];
  if (last && last.url === tab.displayUrl && Date.now() - last.timestamp < 5000) {
    if (tab.title) last.title = tab.title;
    if (tab.favicon) last.favicon = tab.favicon;
    return;
  }
  sessionHistory.unshift({
    id: 'h-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    title: tab.title || tab.displayUrl,
    url: tab.displayUrl,
    favicon: tab.favicon || '',
    timestamp: Date.now()
  });
  if (sessionHistory.length > 100) sessionHistory.length = 100;
}

// ---------------------------------------------------------------------------
// Layout & Floating Chrome Popups
// ---------------------------------------------------------------------------
function getPopupBounds(type) {
  if (!mainWindow || mainWindow.isDestroyed()) return { x: 0, y: 0, width: 0, height: 0 };
  const [contentWidth, contentHeight] = mainWindow.getContentSize();
  const topY = getTopChromeHeight();
  const isFs = mainWindow.isFullScreen();
  const rightReserve = sidePanelOpen ? PANEL_WIDTH + FRAME_GUTTER * 2 : 0;

  if (type === 'menu') {
    const w = 314;
    const h = Math.min(618, Math.max(300, contentHeight - TOP_BASE_HEIGHT - 12));
    return { x: Math.max(8, contentWidth - w - 8), y: TOP_BASE_HEIGHT - 2, width: w, height: h };
  }
  if (type === 'tab-search') {
    const w = 328;
    const h = Math.min(436, Math.max(240, contentHeight - TAB_STRIP_HEIGHT - 16));
    return { x: isFs ? 10 : 74, y: TAB_STRIP_HEIGHT - 2, width: w, height: h };
  }
  if (type === 'find') {
    const w = 356;
    const h = 54;
    const availRight = contentWidth - rightReserve;
    return { x: Math.max(8, availRight - w - 16), y: topY + 6, width: w, height: h };
  }
  if (type === 'site-info') {
    const w = 328;
    const h = 264;
    return { x: 112, y: TOP_BASE_HEIGHT - 2, width: w, height: h };
  }
  return { x: 0, y: 0, width: 0, height: 0 };
}

function attachPopupToTop() {
  if (!mainWindow || mainWindow.isDestroyed() || !popupView || !activePopup) return;
  try {
    mainWindow.contentView.removeChildView(popupView);
  } catch (_) {}
  mainWindow.contentView.addChildView(popupView);
  popupView.setBounds(getPopupBounds(activePopup));
}

function openPopup(type) {
  if (!mainWindow || mainWindow.isDestroyed() || !popupView) return null;
  if (activePopup === type && type !== 'find') {
    closePopup();
    return null;
  }
  activePopup = type;
  attachPopupToTop();
  if (popupReady && !popupView.webContents.isDestroyed()) {
    popupView.webContents.send('popup:mode', { type, state: buildStatePayload() });
    popupView.webContents.focus();
  }
  broadcastState();
  return activePopup;
}

function closePopup() {
  if (!activePopup) return;
  const wasFind = activePopup === 'find';
  activePopup = null;
  if (mainWindow && !mainWindow.isDestroyed() && popupView) {
    try {
      mainWindow.contentView.removeChildView(popupView);
    } catch (_) {}
  }
  if (wasFind) {
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (tab && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.stopFindInPage('clearSelection');
    }
  }
  broadcastState();
}

function layoutActiveView() {
  if (!mainWindow || mainWindow.isDestroyed() || activeTabId === null) return;
  const tab = tabs.get(activeTabId);
  if (!tab) return;

  const [contentWidth, contentHeight] = mainWindow.getContentSize();
  const topY = getTopChromeHeight();
  const rightReserve = sidePanelOpen ? PANEL_WIDTH + FRAME_GUTTER * 2 : 0;
  const bottomReserve = sidePanelOpen ? FRAME_GUTTER : 0;
  const leftInset = sidePanelOpen ? FRAME_GUTTER : 0;

  const availWidth = Math.max(240, contentWidth - rightReserve - leftInset);
  const viewHeight = Math.max(120, contentHeight - topY - bottomReserve);

  if (tab.devtoolsView) {
    const dtWidth = Math.min(460, Math.max(280, Math.floor(availWidth * 0.4)));
    const pageWidth = Math.max(200, availWidth - dtWidth);
    tab.view.setBounds({ x: leftInset, y: topY, width: pageWidth, height: viewHeight });
    tab.devtoolsView.setBounds({
      x: leftInset + pageWidth,
      y: topY,
      width: Math.max(160, availWidth - pageWidth),
      height: viewHeight
    });
  } else {
    tab.view.setBounds({ x: leftInset, y: topY, width: availWidth, height: viewHeight });
  }

  if (activePopup && popupView) {
    attachPopupToTop();
  }
}

function closeTabDevTools(tab) {
  if (!tab) return;
  const dtView = tab.devtoolsView;
  tab.devtoolsView = null;
  if (dtView && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.contentView.removeChildView(dtView);
    } catch (_) {}
  }
  if (!tab.closing && tab.view.webContents && !tab.view.webContents.isDestroyed() && tab.view.webContents.isDevToolsOpened()) {
    tab.view.webContents.closeDevTools();
  }
  if (dtView && !dtView.webContents.isDestroyed()) {
    dtView.webContents.close();
  }
  layoutActiveView();
}

function openTabDevTools(tab) {
  if (!tab || !mainWindow || mainWindow.isDestroyed() || tab.view.webContents.isDestroyed()) return;
  if (tab.devtoolsView) return;

  const dtView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  tab.devtoolsView = dtView;
  tab.view.webContents.setDevToolsWebContents(dtView.webContents);
  tab.view.webContents.openDevTools({ mode: 'detach' });

  if (tab.id === activeTabId) {
    mainWindow.contentView.addChildView(dtView);
    layoutActiveView();
  }
}

function getActiveZoomPercent() {
  const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
  if (!tab || tab.closing || !tab.view.webContents || tab.view.webContents.isDestroyed()) return 100;
  return tab.zoomPercent || 100;
}

function getOrderedTabs() {
  const all = Array.from(tabs.values());
  const pinned = all.filter((t) => t.pinned);
  const normal = all.filter((t) => !t.pinned);
  return [...pinned, ...normal];
}

function buildStatePayload() {
  const tabList = getOrderedTabs().map((t) => ({
    id: t.id,
    title: t.title || '新标签页',
    url: t.displayUrl || '',
    rawUrl: t.url || '',
    favicon: t.favicon || '',
    loading: t.loading,
    canGoBack: t.canGoBack,
    canGoForward: t.canGoForward,
    pinned: t.pinned,
    muted: t.muted,
    audible: t.audible,
    isolated: Boolean(t.isolated),
    privacyStats: privacyShield && !t.view.webContents.isDestroyed()
      ? privacyShield.getTabStats(t.view.webContents.id)
      : null,
    active: t.id === activeTabId
  }));
  return {
    tabs: tabList,
    activeTabId,
    closedTabs: closedTabs.slice(0, 10),
    config: getConfig(),
    privacyStats: privacyShield ? privacyShield.getGlobalStats() : null,
    ai: deepseek ? deepseek.getPublicState() : null,
    sidePanelOpen,
    sidePanelView,
    activePopup,
    showBookmarksBar,
    bookmarks,
    history: sessionHistory.slice(0, 60),
    downloads: downloads.slice(0, 30),
    theme: currentTheme,
    windowFocused,
    zoomPercent: getActiveZoomPercent(),
    isFullScreen: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen())
  };
}

function broadcastState() {
  const payload = buildStatePayload();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('browser:state', payload);
  }
  if (activePopup && popupView && popupReady && !popupView.webContents.isDestroyed()) {
    popupView.webContents.send('browser:state', payload);
  }
  // Sync state to any open stealth://settings tabs
  const serialized = JSON.stringify(payload);
  for (const t of tabs.values()) {
    if (!t.view.webContents.isDestroyed() && isSettingsUrl(t.view.webContents.getURL())) {
      t.view.webContents
        .executeJavaScript(`if (window.__onChromeState) window.__onChromeState(${serialized});`, true)
        .catch(() => {});
    }
  }
}

function adjustZoom(direction) {
  const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
  if (!tab || tab.closing || !tab.view.webContents || tab.view.webContents.isDestroyed() || tab.view.webContents.isCrashed()) {
    return 100;
  }
  const wc = tab.view.webContents;
  const current = tab.zoomPercent || 100;
  let next = 100;
  if (direction === 'in') next = Math.min(200, Math.round((current + 10) / 10) * 10);
  else if (direction === 'out') next = Math.max(50, Math.round((current - 10) / 10) * 10);
  tab.zoomPercent = next;
  wc.setZoomFactor(next / 100);
  broadcastState();
  return next;
}

function toggleSidePanel(view, forcedState) {
  const validView = VALID_SIDE_VIEWS.has(view) ? view : null;
  if (typeof forcedState === 'boolean') {
    sidePanelOpen = forcedState;
    if (validView) sidePanelView = validView;
  } else if (validView && sidePanelOpen && sidePanelView !== validView) {
    sidePanelView = validView;
  } else {
    sidePanelOpen = !sidePanelOpen;
    if (sidePanelOpen && validView) sidePanelView = validView;
  }
  layoutActiveView();
  broadcastState();
  return sidePanelOpen;
}

function toggleBookmarkForActiveTab() {
  const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
  if (!tab || !tab.displayUrl) return bookmarks;
  const existsIdx = bookmarks.findIndex((b) => b.url === tab.displayUrl);
  if (existsIdx >= 0) {
    bookmarks.splice(existsIdx, 1);
  } else {
    bookmarks.push({
      id: 'bm-' + Date.now(),
      title: (tab.title || tab.displayUrl).slice(0, 26),
      url: tab.displayUrl,
      icon: tab.favicon || ''
    });
  }
  saveBookmarks();
  broadcastState();
  return bookmarks;
}

function switchTabByOffset(offset) {
  const ordered = getOrderedTabs();
  if (ordered.length <= 1) return;
  const idx = ordered.findIndex((t) => t.id === activeTabId);
  if (idx < 0) return;
  const nextIdx = (idx + offset + ordered.length) % ordered.length;
  activateTab(ordered[nextIdx].id);
}

function switchTabByNumber(num) {
  const ordered = getOrderedTabs();
  if (ordered.length === 0) return;
  if (num === 9) {
    activateTab(ordered[ordered.length - 1].id);
  } else if (num >= 1 && num <= ordered.length) {
    activateTab(ordered[num - 1].id);
  }
}

function handleBrowserAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const activeTab = activeTabId !== null ? tabs.get(activeTabId) : null;

  if (typeof action === 'string' && action.startsWith('open-url:')) {
    createTab(action.slice('open-url:'.length), true);
    return;
  }
  if (typeof action === 'string' && action.startsWith('switch-tab-')) {
    const n = parseInt(action.slice('switch-tab-'.length), 10);
    if (!Number.isNaN(n)) switchTabByNumber(n);
    return;
  }

  switch (action) {
    case 'new-tab':
      createTab('stealth://home', true);
      break;
    case 'new-isolated-tab':
      createTab('stealth://home', true, { isolated: true });
      break;
    case 'burn-session':
      burnSession();
      break;
    case 'clipboard-copied':
      scheduleClipboardAutoClear();
      break;
    case 'close-tab':
      if (activeTabId !== null) closeTab(activeTabId);
      break;
    case 'reopen-tab':
      reopenClosedTab(0);
      break;
    case 'reload':
      if (activeTab && !activeTab.view.webContents.isDestroyed()) activeTab.view.webContents.reload();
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
      closePopup();
      mainWindow.webContents.focus();
      mainWindow.webContents.send('browser:focus-url');
      break;
    case 'find':
      openPopup('find');
      break;
    case 'bookmark':
      toggleBookmarkForActiveTab();
      break;
    case 'toggle-bookmarks':
      showBookmarksBar = !showBookmarksBar;
      savePrefs();
      layoutActiveView();
      broadcastState();
      break;
    case 'toggle-ai':
      toggleSidePanel('ai');
      break;
    case 'toggle-privacy':
      toggleSidePanel('privacy');
      break;
    case 'open-history':
      toggleSidePanel('history', true);
      break;
    case 'open-downloads':
      toggleSidePanel('downloads', true);
      break;
    case 'toggle-devtools':
      if (activeTab && !activeTab.view.webContents.isDestroyed()) {
        if (activeTab.devtoolsView || activeTab.view.webContents.isDevToolsOpened()) closeTabDevTools(activeTab);
        else openTabDevTools(activeTab);
      }
      break;
    case 'print':
      if (activeTab && !activeTab.view.webContents.isDestroyed()) activeTab.view.webContents.print();
      break;
    case 'zoom-in':
      adjustZoom('in');
      break;
    case 'zoom-out':
      adjustZoom('out');
      break;
    case 'zoom-reset':
      adjustZoom('reset');
      break;
    case 'next-tab':
      switchTabByOffset(1);
      break;
    case 'prev-tab':
      switchTabByOffset(-1);
      break;
    case 'open-settings':
      openSettingsTab();
      break;
    case 'quit':
      app.quit();
      break;
  }
}

// ---------------------------------------------------------------------------
// Tab Lifecycle
// ---------------------------------------------------------------------------
async function createTab(initialUrl = 'stealth://home', activate = true, options = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;

  const id = nextTabId++;
  const isolated = Boolean(options && options.isolated);
  let tabSession = incognitoSession;
  if (isolated) {
    tabSession = session.fromPartition(`stealth-iso-${id}-${Date.now()}`);
    tabSession.setUserAgent(CHROME_UA);
    if (privacyShield) privacyShield.attachToSession(tabSession);
    setupDownloadsForSession(tabSession);
  }

  const view = new WebContentsView({
    webPreferences: {
      session: tabSession,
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
    devtoolsView: null,
    injector,
    isolated,
    tabSession: isolated ? tabSession : null,
    title: isolated ? '隔离标签页' : '新标签页',
    url: '',
    displayUrl: '',
    favicon: '',
    loading: true,
    canGoBack: false,
    canGoForward: false,
    pinned: false,
    muted: false,
    audible: false,
    zoomPercent: 100,
    closing: false
  };
  tabs.set(id, tab);

  wc.on('did-start-navigation', (_e, url, _isInPlace, isMainFrame) => {
    if (isMainFrame && privacyShield && url && url !== 'about:blank') {
      privacyShield.resetTabStats(wc.id);
    }
  });

  wc.on('did-fail-load', (_e, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (
      isMainFrame &&
      stealthConfig.httpsOnly &&
      privacyShield &&
      validatedURL &&
      validatedURL.startsWith('https://') &&
      (errorCode === -102 || errorCode === -107 || errorCode === -113 || errorCode === -200 || errorCode === -201 || errorCode === -202 || errorCode === -203)
    ) {
      privacyShield.allowHttpFallback(validatedURL);
      const fallbackUrl = 'http://' + validatedURL.slice('https://'.length);
      wc.loadURL(fallbackUrl).catch(() => {});
    }
  });

  wc.on('devtools-closed', () => closeTabDevTools(tab));

  wc.on('focus', () => {
    if (activePopup && activePopup !== 'find') {
      closePopup();
    }
  });

  wc.on('media-started-playing', () => {
    tab.audible = true;
    broadcastState();
  });

  wc.on('media-paused', () => {
    tab.audible = false;
    broadcastState();
  });

  wc.on('found-in-page', (_e, result) => {
    if (activePopup === 'find' && popupView && !popupView.webContents.isDestroyed()) {
      popupView.webContents.send('browser:find-result', {
        activeMatchOrdinal: result.activeMatchOrdinal || 0,
        matches: result.matches || 0
      });
    }
  });

  const updateNavFlags = () => {
    if (wc.isDestroyed()) return;
    tab.canGoBack = wc.navigationHistory.canGoBack();
    tab.canGoForward = wc.navigationHistory.canGoForward();
    broadcastState();
  };

  wc.on('page-title-updated', (_e, title) => {
    tab.title = title || tab.displayUrl || '新标签页';
    recordHistory(tab);
    broadcastState();
  });

  wc.on('page-favicon-updated', (_e, favicons) => {
    if (Array.isArray(favicons) && favicons.length > 0) {
      tab.favicon = favicons[0];
      broadcastState();
    }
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
    if (isSettingsUrl(tab.url)) {
      wc.executeJavaScript(`if (window.__onChromeState) window.__onChromeState(${JSON.stringify(buildStatePayload())});`, true).catch(() => {});
    }
    recordHistory(tab);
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
    tab.favicon = '';
    updateNavFlags();
  });

  wc.on('did-navigate-in-page', (_e, url) => {
    // Handle Chrome New Tab Page customization signals cleanly
    if (isHomeUrl(url)) {
      const hashIdx = url.indexOf('#');
      if (hashIdx >= 0) {
        const hash = url.slice(hashIdx + 1);
        if (hash.startsWith('chrome-theme=')) {
          const nextTheme = hash.slice('chrome-theme='.length);
          setTheme(nextTheme);
          return;
        }
        if (hash === 'chrome-customize') {
          toggleSidePanel('appearance', true);
          return;
        }
        if (hash.startsWith('chrome-engine=')) {
          const nextEngine = hash.slice('chrome-engine='.length);
          if (SEARCH_ENGINES[nextEngine]) {
            stealthConfig.searchEngine = nextEngine;
            savePrefs();
            broadcastState();
          }
          return;
        }
      }
    }
    // Handle stealth://settings and chrome://whats-new internal commands securely
    if (isSettingsUrl(url) || isWhatsNewUrl(url)) {
      const hashIdx = url.indexOf('#cmd=');
      if (hashIdx >= 0) {
        try {
          const cmd = JSON.parse(decodeURIComponent(url.slice(hashIdx + 5)));
          handleSettingsCommand(cmd);
        } catch (_) {}
        return;
      }
    }
    tab.url = url;
    tab.displayUrl = toDisplayUrl(url);
    updateNavFlags();
  });

  wc.setWindowOpenHandler(({ url, disposition }) => {
    // Preserve native popup windows (with window.opener) for OAuth/payment flows
    if (disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            session: tabSession,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      };
    }
    if (url && /^https?:\/\//i.test(url)) {
      createTab(url, true);
    }
    return { action: 'deny' };
  });

  if (activate) activateTab(id);

  const targetUrl = normalizeInputUrl(initialUrl);
  wc.loadURL(targetUrl).catch((err) => console.warn('[Tab] loadURL error:', err.message));

  broadcastState();
  return id;
}

function activateTab(id) {
  if (!mainWindow || mainWindow.isDestroyed() || !tabs.has(id)) return;

  if (activePopup && activePopup !== 'find') {
    closePopup();
  }

  if (activeTabId !== null && activeTabId !== id) {
    const prev = tabs.get(activeTabId);
    if (prev) {
      try {
        mainWindow.contentView.removeChildView(prev.view);
      } catch (_) {}
      if (prev.devtoolsView) {
        try {
          mainWindow.contentView.removeChildView(prev.devtoolsView);
        } catch (_) {}
      }
    }
  }

  activeTabId = id;
  const next = tabs.get(id);
  mainWindow.contentView.addChildView(next.view);
  if (next.devtoolsView) mainWindow.contentView.addChildView(next.devtoolsView);
  layoutActiveView();
  broadcastState();
}

function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  tab.closing = true;

  if (tab.displayUrl) {
    closedTabs.unshift({
      title: tab.title || tab.displayUrl,
      url: tab.displayUrl,
      favicon: tab.favicon || ''
    });
    if (closedTabs.length > 20) closedTabs.length = 20;
  }

  const orderedBefore = getOrderedTabs();
  const closedIdx = orderedBefore.findIndex((t) => t.id === id);

  closeTabDevTools(tab);
  try {
    mainWindow.contentView.removeChildView(tab.view);
  } catch (_) {}

  const wcId = !tab.view.webContents.isDestroyed() ? tab.view.webContents.id : null;
  tab.injector.destroy();
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
  if (privacyShield && wcId) privacyShield.deleteTabStats(wcId);
  if (tab.isolated && tab.tabSession) {
    tab.tabSession.clearCache().catch(() => {});
    tab.tabSession.clearStorageData().catch(() => {});
  }
  tabs.delete(id);

  if (activeTabId === id) {
    activeTabId = null;
    const orderedAfter = getOrderedTabs();
    if (orderedAfter.length > 0) {
      const nextIdx = Math.min(closedIdx, orderedAfter.length - 1);
      activateTab(orderedAfter[Math.max(0, nextIdx)].id);
    } else {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      }
      return;
    }
  }
  broadcastState();
}

function reopenClosedTab(index = 0) {
  if (!closedTabs.length) return null;
  const safeIdx = Math.max(0, Math.min(index, closedTabs.length - 1));
  const [item] = closedTabs.splice(safeIdx, 1);
  if (item && item.url) {
    return createTab(item.url, true);
  }
  return null;
}

function duplicateTab(id) {
  const tab = tabs.get(id);
  if (!tab) return null;
  return createTab(tab.displayUrl || 'stealth://home', true);
}

function pinTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  tab.pinned = !tab.pinned;
  broadcastState();
}

function muteTab(id) {
  const tab = tabs.get(id);
  if (!tab || tab.view.webContents.isDestroyed()) return;
  tab.muted = !tab.muted;
  tab.view.webContents.setAudioMuted(tab.muted);
  broadcastState();
}

function reorderTab(fromId, toId) {
  if (fromId === toId || !tabs.has(fromId) || !tabs.has(toId)) return;
  const entries = Array.from(tabs.entries());
  const fromIdx = entries.findIndex(([k]) => k === fromId);
  const toIdx = entries.findIndex(([k]) => k === toId);
  if (fromIdx < 0 || toIdx < 0) return;
  const [moved] = entries.splice(fromIdx, 1);
  entries.splice(toIdx, 0, moved);
  tabs.clear();
  for (const [k, v] of entries) tabs.set(k, v);
  broadcastState();
}

function closeOtherTabs(keepId) {
  const toClose = Array.from(tabs.keys()).filter((id) => id !== keepId && !tabs.get(id).pinned);
  for (const id of toClose) closeTab(id);
}

function closeTabsToRight(anchorId) {
  const ordered = getOrderedTabs();
  const idx = ordered.findIndex((t) => t.id === anchorId);
  if (idx < 0) return;
  const toClose = ordered.slice(idx + 1).filter((t) => !t.pinned).map((t) => t.id);
  for (const id of toClose) closeTab(id);
}

function showTabContextMenu(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  const ordered = getOrderedTabs();
  const idx = ordered.findIndex((t) => t.id === id);
  const hasRight = ordered.slice(idx + 1).some((t) => !t.pinned);
  const hasOther = ordered.some((t) => t.id !== id && !t.pinned);

  const menu = Menu.buildFromTemplate([
    { label: '在右侧新建标签页', click: () => createTab('stealth://home', true) },
    { label: '新建独立隔离标签页', click: () => createTab('stealth://home', true, { isolated: true }) },
    { type: 'separator' },
    {
      label: '重新加载',
      click: () => {
        if (!tab.view.webContents.isDestroyed()) tab.view.webContents.reload();
      }
    },
    { label: '复制', click: () => duplicateTab(id) },
    { label: tab.pinned ? '取消固定' : '固定', click: () => pinTab(id) },
    { label: tab.muted ? '取消将网站静音' : '将网站静音', click: () => muteTab(id) },
    { type: 'separator' },
    { label: '关闭', click: () => closeTab(id) },
    { label: '关闭其他标签页', enabled: hasOther, click: () => closeOtherTabs(id) },
    { label: '关闭右侧标签页', enabled: hasRight, click: () => closeTabsToRight(id) },
    { type: 'separator' },
    {
      label: '重新打开已关闭的标签页',
      enabled: closedTabs.length > 0,
      click: () => reopenClosedTab(0)
    }
  ]);
  menu.popup({ window: mainWindow });
}

function showBookmarkContextMenu(bookmarkId) {
  const bm = bookmarks.find((b) => b.id === bookmarkId);
  if (!bm) return;
  const menu = Menu.buildFromTemplate([
    { label: '在新标签页中打开', click: () => createTab(bm.url, true) },
    { label: '复制网址', click: () => clipboard.writeText(bm.url) },
    { type: 'separator' },
    {
      label: '删除',
      click: () => {
        bookmarks = bookmarks.filter((b) => b.id !== bookmarkId);
        saveBookmarks();
        broadcastState();
      }
    }
  ]);
  menu.popup({ window: mainWindow });
}

async function clearIncognitoData() {
  sessionHistory = [];
  downloads = [];
  closedTabs = [];
  stealthConfig.fingerprintSeed = generateFingerprintSeed();
  if (privacyShield) privacyShield.resetAll();
  const sessionsToClear = new Set();
  if (incognitoSession) sessionsToClear.add(incognitoSession);
  for (const t of tabs.values()) {
    if (t.isolated && t.tabSession) sessionsToClear.add(t.tabSession);
  }
  for (const ses of sessionsToClear) {
    try {
      await ses.clearCache();
      await ses.clearStorageData();
    } catch (_) {}
  }
  await Promise.allSettled(Array.from(tabs.values()).map((t) => t.injector.syncConfig()));
  broadcastState();
}

async function burnSession() {
  closePopup();
  const allTabs = Array.from(tabs.values());
  activeTabId = null;
  for (const tab of allTabs) {
    tab.closing = true;
    closeTabDevTools(tab);
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.contentView.removeChildView(tab.view);
      }
    } catch (_) {}
    const wcId = !tab.view.webContents.isDestroyed() ? tab.view.webContents.id : null;
    tab.injector.destroy();
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    if (privacyShield && wcId) privacyShield.deleteTabStats(wcId);
    if (tab.isolated && tab.tabSession) {
      await tab.tabSession.clearCache().catch(() => {});
      await tab.tabSession.clearStorageData().catch(() => {});
    }
    tabs.delete(tab.id);
  }
  try {
    clipboard.clear();
  } catch (_) {}
  await clearIncognitoData();
  if (mainWindow && !mainWindow.isDestroyed()) {
    await createTab('stealth://home', true);
  }
}

function setupDownloadsForSession(ses) {
  if (!ses) return;
  ses.on('will-download', (_event, item) => {
    const dl = {
      id: 'dl-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      filename: item.getFilename(),
      url: item.getURL(),
      totalBytes: item.getTotalBytes(),
      receivedBytes: 0,
      state: 'progressing',
      savePath: '',
      startTime: Date.now()
    };
    downloads.unshift(dl);
    if (downloads.length > 30) downloads.length = 30;
    broadcastState();

    item.on('updated', (_e, state) => {
      dl.receivedBytes = item.getReceivedBytes();
      dl.totalBytes = item.getTotalBytes();
      dl.state = state;
      dl.savePath = item.getSavePath();
      broadcastState();
    });

    item.once('done', (_e, state) => {
      dl.receivedBytes = item.getReceivedBytes();
      dl.totalBytes = item.getTotalBytes();
      dl.state = state;
      dl.savePath = item.getSavePath();
      broadcastState();
    });
  });
}

function setupAppMenu() {
  const template = [
    {
      label: 'StealthBrowser',
      submenu: [
        { role: 'about', label: '关于 StealthBrowser' },
        { label: '新功能介绍…', click: () => openWhatsNewTab() },
        { type: 'separator' },
        { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => openSettingsTab() },
        { label: '自定义外观…', click: () => toggleSidePanel('appearance', true) },
        { type: 'separator' },
        { role: 'hide', label: '隐藏' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出' }
      ]
    },
    {
      label: '文件',
      submenu: [
        { label: '新建标签页', accelerator: 'CmdOrCtrl+T', click: () => handleBrowserAction('new-tab') },
        { label: '新建独立隔离标签页', accelerator: 'CmdOrCtrl+Shift+N', click: () => handleBrowserAction('new-isolated-tab') },
        { label: '重新打开已关闭的标签页', accelerator: 'CmdOrCtrl+Shift+T', click: () => handleBrowserAction('reopen-tab') },
        { label: '打开地址栏', accelerator: 'CmdOrCtrl+L', click: () => handleBrowserAction('focus-url') },
        { type: 'separator' },
        { label: '一键焚毁所有痕迹', accelerator: 'CmdOrCtrl+Shift+Backspace', click: () => handleBrowserAction('burn-session') },
        { type: 'separator' },
        { label: '关闭标签页', accelerator: 'CmdOrCtrl+W', click: () => handleBrowserAction('close-tab') },
        { type: 'separator' },
        { label: '打印…', accelerator: 'CmdOrCtrl+P', click: () => handleBrowserAction('print') }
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
        { role: 'selectAll', label: '全选' },
        { type: 'separator' },
        { label: '查找…', accelerator: 'CmdOrCtrl+F', click: () => handleBrowserAction('find') }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '始终显示书签栏', accelerator: 'CmdOrCtrl+Shift+B', click: () => handleBrowserAction('toggle-bookmarks') },
        { label: '重新加载此页', accelerator: 'CmdOrCtrl+R', click: () => handleBrowserAction('reload') },
        { type: 'separator' },
        { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => adjustZoom('reset') },
        { label: '放大', accelerator: 'CmdOrCtrl+=', click: () => adjustZoom('in') },
        { label: '缩小', accelerator: 'CmdOrCtrl+-', click: () => adjustZoom('out') },
        { type: 'separator' },
        { label: '问问 DeepSeek', accelerator: 'CmdOrCtrl+Shift+A', click: () => toggleSidePanel('ai') },
        { label: '隐私与防检测设置', accelerator: 'CmdOrCtrl+Shift+P', click: () => toggleSidePanel('privacy') },
        { label: '开发者工具', accelerator: 'Alt+CmdOrCtrl+I', click: () => handleBrowserAction('toggle-devtools') }
      ]
    },
    {
      label: '历史记录',
      submenu: [
        { label: '返回', accelerator: 'CmdOrCtrl+[', click: () => handleBrowserAction('back') },
        { label: '前进', accelerator: 'CmdOrCtrl+]', click: () => handleBrowserAction('forward') },
        { type: 'separator' },
        { label: '显示全部历史记录', accelerator: 'CmdOrCtrl+Y', click: () => toggleSidePanel('history', true) }
      ]
    },
    {
      label: '书签',
      submenu: [
        { label: '为此标签页添加书签…', accelerator: 'CmdOrCtrl+D', click: () => toggleBookmarkForActiveTab() },
        { label: '书签管理器', click: () => toggleSidePanel('bookmarks', true) }
      ]
    },
    {
      label: '标签页',
      submenu: [
        { label: '选择下一个标签页', accelerator: 'Alt+CmdOrCtrl+Right', click: () => switchTabByOffset(1) },
        { label: '选择上一个标签页', accelerator: 'Alt+CmdOrCtrl+Left', click: () => switchTabByOffset(-1) },
        { label: '搜索标签页', accelerator: 'CmdOrCtrl+Shift+E', click: () => openPopup('tab-search') }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'togglefullscreen', label: '进入/退出全屏' },
        { type: 'separator' },
        { label: '下载内容', accelerator: 'CmdOrCtrl+Shift+J', click: () => toggleSidePanel('downloads', true) }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('browser:get-state', () => buildStatePayload());
  ipcMain.handle('browser:new-tab', (_e, url) => {
    closePopup();
    return createTab(url || 'stealth://home', true);
  });
  ipcMain.handle('browser:new-isolated-tab', (_e, url) => {
    closePopup();
    return createTab(url || 'stealth://home', true, { isolated: true });
  });
  ipcMain.handle('browser:burn-session', async () => {
    await burnSession();
    return true;
  });
  ipcMain.handle('browser:rotate-fingerprint', async () => {
    stealthConfig.fingerprintSeed = generateFingerprintSeed();
    await Promise.allSettled(Array.from(tabs.values()).map((t) => t.injector.syncConfig()));
    broadcastState();
    return stealthConfig.fingerprintSeed;
  });
  ipcMain.handle('browser:activate-tab', (_e, id) => {
    closePopup();
    activateTab(id);
  });
  ipcMain.handle('browser:close-tab', (_e, id) => closeTab(id));
  ipcMain.handle('browser:duplicate-tab', (_e, id) => duplicateTab(id));
  ipcMain.handle('browser:pin-tab', (_e, id) => pinTab(id));
  ipcMain.handle('browser:mute-tab', (_e, id) => muteTab(id));
  ipcMain.handle('browser:reorder-tab', (_e, fromId, toId) => reorderTab(fromId, toId));
  ipcMain.handle('browser:reopen-closed-tab', (_e, index) => {
    closePopup();
    return reopenClosedTab(index || 0);
  });
  ipcMain.handle('browser:show-tab-menu', (_e, id) => showTabContextMenu(id));
  ipcMain.handle('browser:show-bookmark-menu', (_e, id) => showBookmarkContextMenu(id));

  ipcMain.handle('browser:navigate', (_e, input) => {
    closePopup();
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab) return;
    tab.view.webContents.loadURL(normalizeInputUrl(input)).catch(() => {});
  });

  ipcMain.handle('browser:nav-action', (_e, action) => {
    closePopup();
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const wc = tab.view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') wc.reload();
    else if (action === 'stop') wc.stop();
  });

  ipcMain.handle('browser:toggle-side-panel', (_e, view, forcedState) => {
    closePopup();
    return toggleSidePanel(view, forcedState);
  });

  ipcMain.handle('browser:toggle-bookmarks-bar', () => {
    closePopup();
    showBookmarksBar = !showBookmarksBar;
    savePrefs();
    layoutActiveView();
    broadcastState();
    return showBookmarksBar;
  });

  ipcMain.handle('browser:toggle-bookmark', () => toggleBookmarkForActiveTab());

  ipcMain.handle('browser:remove-bookmark', (_e, id) => {
    bookmarks = bookmarks.filter((b) => b.id !== id);
    saveBookmarks();
    broadcastState();
    return bookmarks;
  });

  ipcMain.handle('browser:set-theme', (_e, theme) => setTheme(theme));

  // Floating popups
  ipcMain.handle('browser:open-popup', (_e, type) => openPopup(type));
  ipcMain.handle('browser:close-popup', () => {
    closePopup();
    return true;
  });

  ipcMain.handle('browser:find-in-page', (_e, text, forward = true) => {
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return false;
    const q = (text || '').trim();
    if (!q) {
      tab.view.webContents.stopFindInPage('clearSelection');
      return false;
    }
    tab.view.webContents.findInPage(q, { forward: Boolean(forward), findNext: true });
    return true;
  });

  ipcMain.handle('browser:stop-find-in-page', () => {
    closePopup();
    return true;
  });

  ipcMain.handle('browser:edit-action', (_e, action) => {
    closePopup();
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return false;
    const wc = tab.view.webContents;
    if (action === 'cut') {
      wc.cut();
      scheduleClipboardAutoClear();
    } else if (action === 'copy') {
      wc.copy();
      scheduleClipboardAutoClear();
    } else if (action === 'paste') wc.paste();
    return true;
  });

  ipcMain.handle('browser:zoom', (_e, direction) => adjustZoom(direction));

  ipcMain.handle('browser:toggle-fullscreen', () => {
    closePopup();
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('browser:print', () => {
    closePopup();
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return false;
    tab.view.webContents.print();
    return true;
  });

  ipcMain.handle('browser:toggle-devtools', () => {
    closePopup();
    const tab = activeTabId !== null ? tabs.get(activeTabId) : null;
    if (!tab || tab.view.webContents.isDestroyed()) return false;
    if (tab.devtoolsView || tab.view.webContents.isDevToolsOpened()) closeTabDevTools(tab);
    else openTabDevTools(tab);
    return true;
  });

  ipcMain.handle('browser:update-config', async (_e, partial) => {
    if (partial && typeof partial === 'object') {
      stealthConfig = { ...stealthConfig, ...partial };
      savePrefs();
      applyContentProtection();
      await Promise.allSettled(Array.from(tabs.values()).map((t) => t.injector.syncConfig()));
      broadcastState();
    }
    return getConfig();
  });

  ipcMain.handle('browser:clear-data', async () => {
    closePopup();
    await clearIncognitoData();
    return true;
  });

  ipcMain.handle('browser:clear-history', () => {
    sessionHistory = [];
    broadcastState();
    return true;
  });

  ipcMain.handle('browser:show-in-folder', (_e, savePath) => {
    if (savePath && fs.existsSync(savePath)) {
      shell.showItemInFolder(savePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('browser:open-settings', () => openSettingsTab());

  ipcMain.handle('browser:quit', () => {
    app.quit();
  });

  // DeepSeek AI IPC
  ipcMain.handle('ai:update-settings', (_e, partial) => {
    const next = deepseek.updateSettings(partial);
    broadcastState();
    return next;
  });

  ipcMain.handle('ai:test-connection', (_e, apiKey, baseUrl) => deepseek.testConnection(apiKey, baseUrl));

  ipcMain.handle('ai:abort', () => {
    deepseek.abort();
    return true;
  });

  ipcMain.handle('ai:send-message', async (_e, payload) => {
    const { requestId, messages, includePage, redactPii } = payload || {};
    const activeTab = activeTabId !== null ? tabs.get(activeTabId) : null;
    const wc = activeTab && !activeTab.view.webContents.isDestroyed() ? activeTab.view.webContents : null;

    deepseek.streamChat({
      messages,
      includePage: Boolean(includePage),
      redactPii,
      webContents: wc,
      onChunk: (chunk) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:chunk', { requestId, ...chunk });
        }
      },
      onDone: (meta) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:done', { requestId, ...(meta || {}) });
        }
      },
      onError: (message) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ai:error', { requestId, message });
        }
      }
    });
    return true;
  });
}

function createPopupView() {
  popupView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'chrome-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  popupView.setBackgroundColor('#00000000');
  popupView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'popup.html'));
  popupView.webContents.once('did-finish-load', () => {
    popupReady = true;
    if (activePopup) {
      popupView.webContents.send('popup:mode', { type: activePopup, state: buildStatePayload() });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 820,
    minHeight: 560,
    title: 'StealthBrowser',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 13 },
    backgroundColor: resolveFrameColor(currentTheme),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'chrome-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  applyContentProtection();
  createPopupView();

  mainWindow.on('resize', layoutActiveView);
  mainWindow.on('focus', () => {
    windowFocused = true;
    broadcastState();
  });
  mainWindow.on('blur', () => {
    windowFocused = false;
    if (activePopup && activePopup !== 'find') {
      closePopup();
    } else {
      broadcastState();
    }
  });
  mainWindow.on('enter-full-screen', () => {
    layoutActiveView();
    broadcastState();
  });
  mainWindow.on('leave-full-screen', () => {
    layoutActiveView();
    broadcastState();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    popupView = null;
    popupReady = false;
  });

  mainWindow.webContents.once('did-finish-load', async () => {
    await createTab('stealth://home', true);
    if (lastWhatsNewVersion !== APP_VERSION) {
      lastWhatsNewVersion = APP_VERSION;
      savePrefs();
      await createTab(WHATS_NEW_DISPLAY_URL, true);
    }
  });
}

app.whenReady().then(() => {
  app.setName('StealthBrowser');
  privacyShield = new PrivacyShield(
    getConfig,
    () => broadcastState(),
    () => mainWindow
  );
  incognitoSession = session.fromPartition('stealth-incognito-memory');
  incognitoSession.setUserAgent(CHROME_UA);
  privacyShield.attachToSession(incognitoSession);
  setupDownloadsForSession(incognitoSession);
  deepseek = new DeepSeekService();
  loadPrefs();
  loadBookmarks();

  setupAppMenu();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  if (deepseek) deepseek.abort();
  clearIncognitoData();
});

app.on('window-all-closed', () => {
  app.quit();
});
