'use strict';

const api = window.stealthBrowser;
const SHIELD_KEYS = [
  'tabVisibility',
  'windowFocus',
  'fullscreen',
  'windowResize',
  'contextMenu',
  'clipboard',
  'shortcuts',
  'blockTrackers',
  'stripTrackingParams',
  'blockThirdPartyCookies',
  'stripReferer',
  'httpsOnly',
  'blockWebRtc',
  'strictPermissions',
  'antiFingerprint'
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
let hasRenderedTabsOnce = false;
let prevStarredState = false;
const tabElements = new Map(); // tabId -> HTMLElement
const closingTabTimers = new Map(); // tabId -> timeoutId

const CHROME_THROBBER_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6" /></svg>';
const DEFAULT_GLOBE_SVG =
  '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><circle cx="8" cy="8" r="6"/><ellipse cx="8" cy="8" rx="2.7" ry="6"/><path d="M2 8h12"/></svg>';

function createTabElement(tab) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.draggable = true;
  el.dataset.tabId = String(tab.id);

  const iconSlot = document.createElement('span');
  iconSlot.className = 'tab-icon-slot';
  iconSlot.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;';
  el.appendChild(iconSlot);

  const isoBadge = document.createElement('span');
  isoBadge.className = 'tab-iso-badge';
  isoBadge.title = '独立隔离容器标签页（关闭即销毁所有 Cookie 与存储）';
  isoBadge.textContent = '隔';
  isoBadge.hidden = true;
  el.appendChild(isoBadge);

  const title = document.createElement('span');
  title.className = 'tab-title';
  el.appendChild(title);

  const audioBtn = document.createElement('button');
  audioBtn.type = 'button';
  audioBtn.className = 'tab-audio-btn';
  audioBtn.hidden = true;
  audioBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    api.muteTab(Number(el.dataset.tabId));
  });
  el.appendChild(audioBtn);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tab-close';
  closeBtn.title = '关闭';
  closeBtn.innerHTML =
    '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    api.closeTab(Number(el.dataset.tabId));
  });
  el.appendChild(closeBtn);

  el.addEventListener('click', () => api.activateTab(Number(el.dataset.tabId)));
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      api.closeTab(Number(el.dataset.tabId));
    }
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    api.showTabMenu(Number(el.dataset.tabId));
  });

  // Drag-and-drop tab reordering
  el.addEventListener('dragstart', () => {
    draggedTabId = Number(el.dataset.tabId);
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => {
    draggedTabId = null;
    el.classList.remove('dragging');
  });
  el.addEventListener('dragover', (e) => {
    const id = Number(el.dataset.tabId);
    if (draggedTabId !== null && draggedTabId !== id) e.preventDefault();
  });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    const id = Number(el.dataset.tabId);
    if (draggedTabId !== null && draggedTabId !== id) {
      api.reorderTab(draggedTabId, id);
    }
  });

  return el;
}

function updateTabElement(el, t) {
  el.classList.toggle('active', Boolean(t.active));
  el.classList.toggle('pinned', Boolean(t.pinned));
  el.classList.toggle('isolated', Boolean(t.isolated));
  const titleText = t.title || (t.isolated ? '隔离标签页' : '新标签页');
  el.title = t.isolated ? `[独立隔离] ${titleText}` : titleText;

  const isoBadge = el.querySelector('.tab-iso-badge');
  if (isoBadge) isoBadge.hidden = !t.isolated || Boolean(t.pinned);

  const titleEl = el.querySelector('.tab-title');
  if (titleEl.textContent !== titleText) {
    titleEl.textContent = titleText;
  }

  const iconSlot = el.querySelector('.tab-icon-slot');
  const desiredIconKey = t.loading ? 'loading' : t.favicon ? 'fav:' + t.favicon : 'default';
  if (iconSlot.dataset.iconKey !== desiredIconKey) {
    iconSlot.dataset.iconKey = desiredIconKey;
    iconSlot.innerHTML = '';
    if (t.loading) {
      const sp = document.createElement('span');
      sp.className = 'tab-spinner';
      sp.innerHTML = CHROME_THROBBER_SVG;
      iconSlot.appendChild(sp);
    } else if (t.favicon) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.referrerPolicy = 'no-referrer';
      img.src = t.favicon;
      img.alt = '';
      img.addEventListener('error', () => {
        if (img.parentNode !== iconSlot) return;
        iconSlot.innerHTML = '';
        const dot = document.createElement('span');
        dot.innerHTML = DEFAULT_GLOBE_SVG;
        dot.style.cssText = 'display:inline-flex;opacity:0.62;flex-shrink:0;';
        iconSlot.appendChild(dot);
      }, { once: true });
      iconSlot.appendChild(img);
    } else {
      const dot = document.createElement('span');
      dot.innerHTML = DEFAULT_GLOBE_SVG;
      dot.style.cssText = 'display:inline-flex;opacity:0.62;flex-shrink:0;';
      iconSlot.appendChild(dot);
    }
  }

  const audioBtn = el.querySelector('.tab-audio-btn');
  const showAudio = Boolean((t.audible || t.muted) && !t.pinned);
  audioBtn.hidden = !showAudio;
  if (showAudio) {
    const audioKey = t.muted ? 'muted' : 'audible';
    if (audioBtn.dataset.audioKey !== audioKey) {
      audioBtn.dataset.audioKey = audioKey;
      audioBtn.title = t.muted ? '取消静音' : '静音此标签页';
      audioBtn.innerHTML = t.muted
        ? '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.5 6l3 4M13.5 6l-3 4"/></svg>'
        : '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.8 5.5a3.5 3.5 0 0 1 0 5"/></svg>';
    }
  }
}

function reconcileTabs(tabsEl, nextTabs) {
  const nextIds = new Set(nextTabs.map((t) => t.id));

  // Record existing positions for FLIP glide on reorder/pin
  const prevRects = new Map();
  for (const [id, el] of tabElements.entries()) {
    if (nextIds.has(id) && !el.classList.contains('tab-closing')) {
      prevRects.set(id, el.getBoundingClientRect().left);
    }
  }

  // Smoothly collapse tabs that were closed
  for (const [id, el] of Array.from(tabElements.entries())) {
    if (!nextIds.has(id) && !closingTabTimers.has(id)) {
      el.classList.remove('active');
      el.classList.add('tab-closing');
      const timer = setTimeout(() => {
        el.remove();
        tabElements.delete(id);
        closingTabTimers.delete(id);
      }, 180);
      closingTabTimers.set(id, timer);
    }
  }

  // Insert / update / reorder tabs
  const newlyAdded = [];
  let cursor = tabsEl.firstElementChild;
  for (const t of nextTabs) {
    // Skip any closing tabs sitting at cursor
    while (cursor && cursor.classList.contains('tab-closing')) {
      cursor = cursor.nextElementSibling;
    }

    let el = tabElements.get(t.id);
    if (!el) {
      el = createTabElement(t);
      tabElements.set(t.id, el);
      if (hasRenderedTabsOnce) {
        el.classList.add('tab-entering');
        newlyAdded.push(el);
      }
      tabsEl.insertBefore(el, cursor);
    } else {
      if (closingTabTimers.has(t.id)) {
        clearTimeout(closingTabTimers.get(t.id));
        closingTabTimers.delete(t.id);
        el.classList.remove('tab-closing');
      }
      if (el !== cursor) {
        tabsEl.insertBefore(el, cursor);
      } else {
        cursor = cursor.nextElementSibling;
      }
    }
    updateTabElement(el, t);
  }

  // Trigger smooth expand for newly added tabs
  if (newlyAdded.length > 0) {
    // Force layout so .tab-entering initial width: 0 is committed
    tabsEl.offsetWidth;
    requestAnimationFrame(() => {
      for (const el of newlyAdded) {
        el.classList.remove('tab-entering');
      }
    });
  }

  // FLIP animation for reordered existing tabs
  if (hasRenderedTabsOnce && newlyAdded.length === 0 && closingTabTimers.size === 0) {
    for (const [id, prevLeft] of prevRects.entries()) {
      const el = tabElements.get(id);
      if (!el) continue;
      const nextLeft = el.getBoundingClientRect().left;
      const dx = prevLeft - nextLeft;
      if (Math.abs(dx) > 4) {
        el.style.transition = 'none';
        el.style.transform = `translateX(${dx}px)`;
        el.offsetWidth;
        el.style.transition = 'transform 0.18s cubic-bezier(0.2, 0, 0, 1)';
        el.style.transform = '';
        el.addEventListener(
          'transitionend',
          () => {
            el.style.transition = '';
          },
          { once: true }
        );
      }
    }
  }

  hasRenderedTabsOnce = true;
}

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

const PRESET_HEX_PREVIEW = {
  grey: '#eef0f2',
  blue: '#d3e3fd',
  dark: '#202124',
  green: '#d3ebd8',
  rose: '#f8d8d8',
  lavender: '#e4dcfa'
};

const CUSTOM_THEME_VARS = [
  '--chrome-frame',
  '--chrome-frame-blur',
  '--chrome-tab-hover',
  '--chrome-tab-search-bg',
  '--chrome-tab-search-hover',
  '--chrome-subtle-bg',
  '--omnibox-bg',
  '--omnibox-hover',
  '--surface-container',
  '--surface-container-hover',
  '--accent',
  '--accent-bg',
  '--accent-text'
];

function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function hexToRgb(hex) {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16)
  };
}

function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixHex(hexA, hexB, weightB) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex(
    a.r + (b.r - a.r) * w,
    a.g + (b.g - a.g) * w,
    a.b + (b.b - a.b) * w
  );
}

function hslToHex(h, s, l) {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

function hexToHsl(hex) {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn: h = ((gn - bn) / d) % 6; break;
      case gn: h = (bn - rn) / d + 2; break;
      default: h = (rn - gn) / d + 4; break;
    }
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  return { h, s: Math.round(s * 100), l: Math.round(l * 100) };
}

function applyThemeToDocument(theme) {
  const root = document.documentElement;
  const val = theme || 'grey';
  if (!isHexColor(val)) {
    CUSTOM_THEME_VARS.forEach((k) => root.style.removeProperty(k));
    root.dataset.theme = val;
    return;
  }
  const { r, g, b } = hexToRgb(val);
  const isDark = 0.299 * r + 0.587 * g + 0.114 * b < 140;
  root.dataset.theme = isDark ? 'dark' : 'grey';
  root.style.setProperty('--chrome-frame', val);
  if (isDark) {
    const elevated = mixHex(val, '#ffffff', 0.08);
    root.style.setProperty('--chrome-frame-blur', mixHex(val, '#000000', 0.12));
    root.style.setProperty('--chrome-tab-hover', 'rgba(255, 255, 255, 0.12)');
    root.style.setProperty('--chrome-tab-search-bg', 'rgba(255, 255, 255, 0.12)');
    root.style.setProperty('--chrome-tab-search-hover', 'rgba(255, 255, 255, 0.2)');
    root.style.setProperty('--chrome-subtle-bg', mixHex(val, '#000000', 0.08));
    root.style.setProperty('--omnibox-bg', mixHex(val, '#000000', 0.22));
    root.style.setProperty('--omnibox-hover', elevated);
    root.style.setProperty('--surface-container', elevated);
    root.style.setProperty('--surface-container-hover', mixHex(val, '#ffffff', 0.14));
    root.style.setProperty('--accent', mixHex(val, '#ffffff', 0.62));
    root.style.setProperty('--accent-bg', mixHex(val, '#ffffff', 0.18));
    root.style.setProperty('--accent-text', '#f1f3f4');
  } else {
    root.style.setProperty('--chrome-frame-blur', mixHex(val, '#ffffff', 0.35));
    root.style.setProperty('--chrome-tab-hover', 'rgba(31, 31, 31, 0.08)');
    root.style.setProperty('--chrome-tab-search-bg', 'rgba(31, 31, 31, 0.08)');
    root.style.setProperty('--chrome-tab-search-hover', 'rgba(31, 31, 31, 0.14)');
    root.style.setProperty('--chrome-subtle-bg', mixHex(val, '#ffffff', 0.72));
    root.style.setProperty('--omnibox-bg', mixHex(val, '#ffffff', 0.58));
    root.style.setProperty('--omnibox-hover', mixHex(val, '#ffffff', 0.38));
    root.style.setProperty('--surface-container', mixHex(val, '#ffffff', 0.58));
    root.style.setProperty('--surface-container-hover', mixHex(val, '#000000', 0.06));
    root.style.setProperty('--accent', mixHex(val, '#000000', 0.52));
    root.style.setProperty('--accent-bg', val);
    root.style.setProperty('--accent-text', mixHex(val, '#000000', 0.78));
  }
}

let wheelState = { hue: 210, sat: 12, light: 94, dragging: false };

function drawColorWheel() {
  const canvas = document.getElementById('color-wheel-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const r = w / 2;
  const l = wheelState.light;
  ctx.clearRect(0, 0, w, h);

  const conic = ctx.createConicGradient(0, r, r);
  for (let i = 0; i <= 360; i += 30) {
    conic.addColorStop(i / 360, `hsl(${i}, 90%, ${l}%)`);
  }
  ctx.fillStyle = conic;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();

  const rad = ctx.createRadialGradient(r, r, 0, r, r, r);
  rad.addColorStop(0, `hsl(0, 0%, ${l}%)`);
  rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();
}

function updateWheelVisuals(hex) {
  const wrap = document.getElementById('wheel-wrap');
  const thumb = document.getElementById('wheel-thumb');
  const dot = document.getElementById('wheel-preview-dot');
  const hexLabel = document.getElementById('palette-hex-label');
  const lightSlider = document.getElementById('palette-light-slider');

  if (wrap && thumb) {
    const size = wrap.clientWidth || 176;
    const rad = (wheelState.hue * Math.PI) / 180;
    const dist = (wheelState.sat / 100) * (size / 2);
    thumb.style.left = `${size / 2 + Math.cos(rad) * dist}px`;
    thumb.style.top = `${size / 2 + Math.sin(rad) * dist}px`;
    thumb.style.background = hex;
  }
  if (dot) dot.style.background = hex;
  if (hexLabel) hexLabel.textContent = hex.toUpperCase();
  if (lightSlider) {
    if (document.activeElement !== lightSlider) {
      lightSlider.value = String(wheelState.light);
    }
    lightSlider.style.background = `linear-gradient(to right, #1f2024, ${hslToHex(wheelState.hue, Math.max(20, wheelState.sat), 55)}, #ffffff)`;
  }
}

function syncPaletteControls(theme) {
  if (wheelState.dragging) return;
  const previewHex = isHexColor(theme) ? theme : (PRESET_HEX_PREVIEW[theme] || '#eef0f2');
  const hsl = hexToHsl(previewHex);
  wheelState.hue = hsl.h;
  wheelState.sat = Math.min(100, hsl.s);
  wheelState.light = Math.max(18, Math.min(96, hsl.l));
  drawColorWheel();
  updateWheelVisuals(previewHex);
}

// ---------------------------------------------------------------------------
// Render Browser Chrome State
// ---------------------------------------------------------------------------
function renderState(next) {
  state = next;
  if (!state) return;

  // Theme, Bookmarks bar, Fullscreen, Focus, Side panel classes
  applyThemeToDocument(state.theme || 'grey');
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
  const btnPrivacy = document.getElementById('btn-privacy');
  if (btnPrivacy) {
    btnPrivacy.classList.toggle('active', Boolean(state.sidePanelOpen && state.sidePanelView === 'privacy'));
  }
  document.getElementById('btn-side-panel').classList.toggle('active', Boolean(state.sidePanelOpen));
  document.getElementById('btn-menu').classList.toggle('active', state.activePopup === 'menu');
  document.getElementById('btn-tab-search').classList.toggle('active', state.activePopup === 'tab-search');

  // Downloads toolbar button
  const dlBtn = document.getElementById('btn-downloads');
  dlBtn.hidden = !(state.downloads && state.downloads.length > 0);
  dlBtn.classList.toggle('active', Boolean(state.sidePanelOpen && state.sidePanelView === 'downloads'));

  // Render Tabs (reconciled in-place for smooth Chrome open/close/reorder animations)
  const tabsEl = document.getElementById('tabs-container');
  const nextTabs = state.tabs || [];
  let activeTab = nextTabs.find((t) => t.active) || null;
  reconcileTabs(tabsEl, nextTabs);

  // Nav buttons & Omnibox
  const urlInput = document.getElementById('url-input');
  document.getElementById('btn-back').disabled = !(activeTab && activeTab.canGoBack);
  document.getElementById('btn-forward').disabled = !(activeTab && activeTab.canGoForward);

  const reloadBtn = document.getElementById('btn-reload');
  const isLoading = Boolean(activeTab && activeTab.loading);
  reloadBtn.classList.toggle('loading', isLoading);
  reloadBtn.title = isLoading ? '停止加载此页 (Esc)' : '重新加载此页 (⌘R)';
  document.getElementById('chrome-load-bar').classList.toggle('loading', isLoading);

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

  // Bookmark star state + Chrome spring pop when newly starred
  const isStarred = Boolean(activeUrl && (state.bookmarks || []).some((b) => b.url === activeUrl));
  const starBtn = document.getElementById('btn-star');
  starBtn.classList.toggle('starred', isStarred);
  if (isStarred && !prevStarredState) {
    starBtn.classList.remove('star-pop');
    void starBtn.offsetWidth;
    starBtn.classList.add('star-pop');
  }
  prevStarredState = isStarred;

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
      img.referrerPolicy = 'no-referrer';
      img.src = bm.icon;
      img.alt = '';
      img.addEventListener('error', () => {
        const ico = document.createElement('span');
        ico.innerHTML = DEFAULT_GLOBE_SVG;
        ico.style.cssText = 'display:inline-flex;opacity:0.65;flex-shrink:0;';
        img.replaceWith(ico);
      }, { once: true });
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
  syncPaletteControls(state.theme || 'grey');
  document.getElementById('pref-bookmarks-bar').checked = Boolean(state.showBookmarksBar);
  if (state.config && state.config.searchEngine) {
    document.getElementById('pref-search-engine').value = state.config.searchEngine;
  }

  // AI tab context chip (real favicon + title)
  document.getElementById('ai-tab-ref').textContent =
    activeTab && activeTab.title ? activeTab.title.slice(0, 26) : '新标签页';
  const chipFav = document.getElementById('ai-tab-favicon');
  const chipFallback = document.getElementById('ai-tab-fallback');
  if (chipFav && chipFallback) {
    if (activeTab && activeTab.favicon) {
      if (chipFav.src !== activeTab.favicon) chipFav.src = activeTab.favicon;
      chipFav.hidden = false;
      chipFallback.hidden = true;
    } else {
      chipFav.removeAttribute('src');
      chipFav.hidden = true;
      chipFallback.hidden = false;
    }
  }

  // Privacy Shield Controls & Live Stats
  const cfg = state.config || {};
  const stats = state.privacyStats || {};
  document.getElementById('stat-trackers').textContent = String(stats.trackersBlocked || 0);
  document.getElementById('stat-params').textContent = String(stats.paramsStripped || 0);
  document.getElementById('stat-cookies').textContent = String(stats.cookiesBlocked || 0);
  document.getElementById('stat-https').textContent = String(stats.httpsUpgraded || 0);

  const activeCount = SHIELD_KEYS.filter((k) => Boolean(cfg[k])).length;
  const tbShieldBadge = document.getElementById('tb-shield-badge');
  if (tbShieldBadge) tbShieldBadge.textContent = String(activeCount);
  document.getElementById('shield-count').textContent = `${activeCount}/${SHIELD_KEYS.length}`;

  const spLevel = cfg.protectionLevel || 'enhanced';
  const spRadio = document.getElementById('sp-radio-' + spLevel);
  if (spRadio) spRadio.checked = true;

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
    const redactChecked = Boolean(state.ai.redactPii);
    document.getElementById('ai-redact-pii').checked = redactChecked;
    const redactChip = document.getElementById('ai-redact-chip');
    if (redactChip) redactChip.classList.toggle('active', redactChecked);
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
      img.referrerPolicy = 'no-referrer';
      img.src = bm.icon;
      img.addEventListener('error', () => img.remove(), { once: true });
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
      img.referrerPolicy = 'no-referrer';
      img.src = item.favicon;
      img.addEventListener('error', () => img.remove(), { once: true });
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
  const btn = document.getElementById('btn-reload');
  const isLoading = btn.classList.contains('loading');
  if (!isLoading) {
    btn.classList.remove('reloading');
    void btn.offsetWidth;
    btn.classList.add('reloading');
    setTimeout(() => btn.classList.remove('reloading'), 440);
  }
  api.navAction(isLoading ? 'stop' : 'reload');
});

document.getElementById('btn-site-info').addEventListener('click', () => api.openPopup('site-info'));
document.getElementById('btn-zoom-pill').addEventListener('click', () => api.zoom('reset'));
document.getElementById('btn-star').addEventListener('click', () => api.toggleBookmark());

document.getElementById('btn-downloads').addEventListener('click', () => api.toggleSidePanel('downloads'));
document.getElementById('btn-burn').addEventListener('click', () => api.burnSession());
document.getElementById('btn-ask-deepseek').addEventListener('click', () => api.toggleSidePanel('ai'));
const btnPrivacyEl = document.getElementById('btn-privacy');
if (btnPrivacyEl) btnPrivacyEl.addEventListener('click', () => api.toggleSidePanel('privacy'));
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

// Circular real-time color wheel
const wheelWrap = document.getElementById('wheel-wrap');
const paletteLightSlider = document.getElementById('palette-light-slider');
const paletteResetBtn = document.getElementById('palette-reset-btn');

let lastThemeSentAt = 0;
let pendingThemeHex = null;
let themeSendTimer = null;

function sendThemeThrottled(hex, force = false) {
  pendingThemeHex = hex;
  const now = performance.now();
  if (force || now - lastThemeSentAt >= 100) {
    if (themeSendTimer) {
      clearTimeout(themeSendTimer);
      themeSendTimer = null;
    }
    lastThemeSentAt = now;
    api.setTheme(hex);
    return;
  }
  if (!themeSendTimer) {
    themeSendTimer = setTimeout(() => {
      themeSendTimer = null;
      lastThemeSentAt = performance.now();
      if (pendingThemeHex) api.setTheme(pendingThemeHex);
    }, 100);
  }
}

function pickWheelFromEvent(e, force = false) {
  if (!wheelWrap) return;
  const rect = wheelWrap.getBoundingClientRect();
  const dx = e.clientX - (rect.left + rect.width / 2);
  const dy = e.clientY - (rect.top + rect.height / 2);
  const radius = rect.width / 2;
  wheelState.sat = Math.round(Math.min(1, Math.hypot(dx, dy) / radius) * 100);
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  wheelState.hue = Math.round(deg);
  const hex = hslToHex(wheelState.hue, wheelState.sat, wheelState.light);
  applyThemeToDocument(hex);
  updateWheelVisuals(hex);
  sendThemeThrottled(hex, force);
}

if (wheelWrap) {
  wheelWrap.addEventListener('pointerdown', (e) => {
    wheelState.dragging = true;
    try { wheelWrap.setPointerCapture(e.pointerId); } catch (_) {}
    pickWheelFromEvent(e, true);
  });
  wheelWrap.addEventListener('pointermove', (e) => {
    if (wheelState.dragging) pickWheelFromEvent(e, false);
  });
  const endWheelDrag = () => {
    if (!wheelState.dragging) return;
    wheelState.dragging = false;
    if (pendingThemeHex) sendThemeThrottled(pendingThemeHex, true);
  };
  wheelWrap.addEventListener('pointerup', endWheelDrag);
  wheelWrap.addEventListener('pointercancel', endWheelDrag);
}

if (paletteLightSlider) {
  paletteLightSlider.addEventListener('input', (e) => {
    wheelState.light = Number(e.target.value);
    drawColorWheel();
    const hex = hslToHex(wheelState.hue, wheelState.sat, wheelState.light);
    applyThemeToDocument(hex);
    updateWheelVisuals(hex);
    sendThemeThrottled(hex, false);
  });
  paletteLightSlider.addEventListener('change', () => {
    if (pendingThemeHex) sendThemeThrottled(pendingThemeHex, true);
  });
}

if (paletteResetBtn) {
  paletteResetBtn.addEventListener('click', () => {
    applyThemeToDocument('#eef0f2');
    syncPaletteControls('#eef0f2');
    sendThemeThrottled('#eef0f2', true);
  });
}

drawColorWheel();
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

const SP_PROTECTION_PRESETS = {
  enhanced: {
    protectionLevel: 'enhanced',
    blockTrackers: true,
    stripTrackingParams: true,
    blockThirdPartyCookies: true,
    stripReferer: true,
    httpsOnly: true,
    strictPermissions: true,
    antiFingerprint: true,
    blockWebRtc: true,
    tabVisibility: true,
    windowFocus: true,
    fullscreen: true,
    windowResize: true,
    contextMenu: true,
    clipboard: true,
    shortcuts: true
  },
  standard: {
    protectionLevel: 'standard',
    blockTrackers: true,
    stripTrackingParams: true,
    blockThirdPartyCookies: false,
    stripReferer: true,
    httpsOnly: true,
    strictPermissions: true,
    antiFingerprint: false,
    blockWebRtc: false,
    tabVisibility: true,
    windowFocus: true,
    fullscreen: false,
    windowResize: false,
    contextMenu: false,
    clipboard: false,
    shortcuts: false
  },
  off: {
    protectionLevel: 'off',
    blockTrackers: false,
    stripTrackingParams: false,
    blockThirdPartyCookies: false,
    stripReferer: false,
    httpsOnly: false,
    strictPermissions: false,
    antiFingerprint: false,
    blockWebRtc: false,
    tabVisibility: false,
    windowFocus: false,
    fullscreen: false,
    alwaysFullscreen: false,
    windowResize: false,
    contextMenu: false,
    clipboard: false,
    shortcuts: false
  }
};

document.querySelectorAll('input[name="sp-protection-level"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    const preset = SP_PROTECTION_PRESETS[radio.value];
    if (preset) api.updateConfig(preset);
  });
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

document.getElementById('btn-burn-panel').addEventListener('click', () => api.burnSession());
document.getElementById('btn-new-isolated').addEventListener('click', () => api.newIsolatedTab());
document.getElementById('btn-rotate-fp').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const orig = btn.textContent;
  btn.textContent = '已轮换 ✓';
  await api.rotateFingerprint();
  setTimeout(() => {
    btn.textContent = orig;
  }, 1200);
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
  const redactChip = document.getElementById('ai-redact-chip');
  if (redactChip) redactChip.classList.toggle('active', e.target.checked);
  api.updateAiSettings({ redactPii: e.target.checked });
});

const aiTabFav = document.getElementById('ai-tab-favicon');
if (aiTabFav) {
  aiTabFav.addEventListener('error', () => {
    aiTabFav.hidden = true;
    const fb = document.getElementById('ai-tab-fallback');
    if (fb) fb.hidden = false;
  });
}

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
  const spHeader = document.getElementById('sp-header');
  if (spHeader) spHeader.classList.remove('scrolled');
});

document.querySelectorAll('.sug-btn').forEach((btn) => {
  btn.addEventListener('click', () => sendAiPrompt(btn.dataset.prompt));
});

const aiInput = document.getElementById('ai-input');
const aiSendBtn = document.getElementById('btn-ai-send');

function syncAiSendBtn() {
  if (!aiSendBtn) return;
  const streaming = Boolean(activeRequestId);
  const hasText = aiInput.value.trim().length > 0;
  aiSendBtn.classList.toggle('streaming', streaming);
  aiSendBtn.classList.toggle('ready', !streaming && hasText);
  aiSendBtn.disabled = !streaming && !hasText;
  aiSendBtn.title = streaming ? '停止生成' : '发送 (Enter)';
}

function autoResizeAiInput() {
  aiInput.style.height = 'auto';
  aiInput.style.height = Math.min(aiInput.scrollHeight, 120) + 'px';
}

aiInput.addEventListener('input', () => {
  autoResizeAiInput();
  syncAiSendBtn();
});

aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    document.getElementById('ai-form').requestSubmit();
  }
});

// Seamless side-panel header: subtle tint only while scrolling
const spHeaderEl = document.getElementById('sp-header');
function bindHeaderScroll(el) {
  if (!el || !spHeaderEl) return;
  el.addEventListener('scroll', () => {
    spHeaderEl.classList.toggle('scrolled', el.scrollTop > 4);
  });
}
bindHeaderScroll(document.getElementById('ai-messages'));
document.querySelectorAll('.sp-scroll').forEach(bindHeaderScroll);
syncAiSendBtn();

document.getElementById('ai-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (activeRequestId) {
    api.abortAi();
    return;
  }
  const text = aiInput.value.trim();
  if (!text) return;
  aiInput.value = '';
  autoResizeAiInput();
  syncAiSendBtn();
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
  syncAiSendBtn();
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
  syncAiSendBtn();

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
