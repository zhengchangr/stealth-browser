'use strict';

/**
 * Generates the main-world JavaScript payload injected via CDP
 * `Page.addScriptToEvaluateOnNewDocument` so it runs before any page script
 * across the main frame and every iframe.
 *
 * @param {object} initialConfig
 * @param {string} updateChannelKey - random per-tab symbol/key for live config updates from CDP
 */
function buildStealthScript(initialConfig, updateChannelKey) {
  const cfgJson = JSON.stringify(initialConfig);
  const keyJson = JSON.stringify(updateChannelKey);

  return `(() => {
  'use strict';

  const UPDATE_KEY = ${keyJson};
  if (window[UPDATE_KEY]) {
    window[UPDATE_KEY](${cfgJson});
    return;
  }

  const cfg = Object.assign({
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
    antiFingerprint: true,
    blockWebRtc: true,
    blockTrackers: true,
    stripReferer: true,
    fingerprintSeed: 1337
  }, ${cfgJson});

  // Expose a non-enumerable live-update hook reachable only by CDP using the random key
  let syncSelectStyle = () => {};
  Object.defineProperty(window, UPDATE_KEY, {
    value: (nextCfg) => {
      if (nextCfg && typeof nextCfg === 'object') {
        Object.assign(cfg, nextCfg);
        syncSelectStyle();
      }
    },
    enumerable: false,
    configurable: false,
    writable: false
  });

  // ---------------------------------------------------------------------------
  // 1. Function.prototype.toString cloaking
  // ---------------------------------------------------------------------------
  const nativeFnStrings = new WeakMap();
  const origFnToString = Function.prototype.toString;

  function markNative(fn, name) {
    if (typeof fn === 'function') {
      const displayName = name || fn.name || '';
      try {
        Object.defineProperty(fn, 'name', {
          value: displayName,
          writable: false,
          enumerable: false,
          configurable: true
        });
      } catch (_) {}
      nativeFnStrings.set(fn, 'function ' + displayName + '() { [native code] }');
    }
    return fn;
  }

  const cloakedToString = ({
    toString() {
      if (nativeFnStrings.has(this)) {
        return nativeFnStrings.get(this);
      }
      return origFnToString.apply(this, arguments);
    }
  }).toString;
  markNative(cloakedToString, 'toString');
  try {
    Object.defineProperty(Function.prototype, 'toString', {
      value: cloakedToString,
      writable: true,
      configurable: true
    });
  } catch (_) {}

  function makeNonConstructable(fn) {
    return ({
      m() {
        return fn.apply(this, arguments);
      }
    }).m;
  }

  function defineGetter(obj, prop, getter, name) {
    if (!obj) return;
    try {
      const desc = Object.getOwnPropertyDescriptor(obj, prop);
      if (desc && desc.configurable === false) return;
      const wrappedGetter = makeNonConstructable(getter);
      markNative(wrappedGetter, 'get ' + (name || prop));
      Object.defineProperty(obj, prop, {
        get: wrappedGetter,
        set: desc && desc.set ? desc.set : undefined,
        enumerable: desc ? desc.enumerable : true,
        configurable: true
      });
    } catch (_) {}
  }

  function defineMethod(obj, prop, fn, name) {
    if (!obj) return;
    try {
      const wrappedFn = makeNonConstructable(fn);
      markNative(wrappedFn, name || prop);
      Object.defineProperty(obj, prop, {
        value: wrappedFn,
        writable: true,
        enumerable: true,
        configurable: true
      });
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 2. Event listener interception (centralized wrapper)
  // ---------------------------------------------------------------------------
  const origAddEventListener = EventTarget.prototype.addEventListener;
  const origRemoveEventListener = EventTarget.prototype.removeEventListener;
  const listenerMap = new WeakMap(); // original listener -> Map<type, wrapper>
  const SYNTHETIC_FS_FLAG = Symbol('stealth_synthetic_fs');

  const VISIBILITY_EVENTS = new Set([
    'visibilitychange',
    'webkitvisibilitychange',
    'mozvisibilitychange',
    'msvisibilitychange',
    'pagehide',
    'freeze',
    'resume'
  ]);

  const WINDOW_FOCUS_EVENTS = new Set(['blur', 'focus', 'focusout', 'focusin']);
  const MOUSE_LEAVE_EVENTS = new Set(['mouseleave', 'mouseout', 'pointerleave', 'pointerout']);
  const FULLSCREEN_EVENTS = new Set([
    'fullscreenchange',
    'webkitfullscreenchange',
    'mozfullscreenchange',
    'MSFullscreenChange',
    'fullscreenerror',
    'webkitfullscreenerror'
  ]);
  const CLIPBOARD_EVENTS = new Set([
    'copy',
    'cut',
    'paste',
    'beforecopy',
    'beforecut',
    'beforepaste'
  ]);
  const KEY_EVENTS = new Set(['keydown', 'keyup', 'keypress']);
  const RIGHT_CLICK_POINTER_EVENTS = new Set([
    'mousedown',
    'mouseup',
    'pointerdown',
    'pointerup',
    'auxclick'
  ]);

  function isBlockedShortcut(e) {
    if (!e) return false;
    const key = e.key || '';
    if (e.metaKey || e.ctrlKey || e.altKey) return true;
    if (key === 'Meta' || key === 'Control' || key === 'Alt' || key === 'Escape' || key === 'PrintScreen') {
      return true;
    }
    if (/^F([1-9]|1[0-2])$/.test(key)) return true;
    return false;
  }

  function shouldSwallowEvent(target, type, e) {
    // 1. Tab switch / minimize
    if (cfg.tabVisibility && VISIBILITY_EVENTS.has(type)) {
      return true;
    }

    // 2. App switch / window blur (only window & document level; preserve input focus!)
    if (cfg.windowFocus) {
      if (WINDOW_FOCUS_EVENTS.has(type)) {
        if (target === window || target === document) {
          if (!e || e.target === window || e.target === document) {
            return true;
          }
        }
      }
      if (MOUSE_LEAVE_EVENTS.has(type)) {
        if (
          (target === window || target === document || target === document.documentElement) &&
          e &&
          e.relatedTarget === null
        ) {
          return true;
        }
      }
    }

    // 3. Fullscreen exit
    if (cfg.fullscreen && FULLSCREEN_EVENTS.has(type)) {
      if (e && e[SYNTHETIC_FS_FLAG]) {
        return false;
      }
      return true;
    }

    // 4. Split-screen / window resize
    if (cfg.windowResize && type === 'resize') {
      if (target === window || (window.visualViewport && target === window.visualViewport)) {
        return true;
      }
    }

    // 5. Right-click
    if (cfg.contextMenu) {
      if (type === 'contextmenu') return true;
      if (RIGHT_CLICK_POINTER_EVENTS.has(type) && e && (e.button === 2 || (e.buttons & 2) !== 0)) {
        return true;
      }
    }

    // 6. Clipboard
    if (cfg.clipboard) {
      if (CLIPBOARD_EVENTS.has(type) || type === 'selectstart') {
        return true;
      }
    }

    // 7. Shortcuts
    if (cfg.shortcuts && KEY_EVENTS.has(type)) {
      if (isBlockedShortcut(e)) return true;
    }

    return false;
  }

  function getWrappedListener(target, type, listener) {
    if (!listener) return listener;
    const isFn = typeof listener === 'function';
    const isObj = typeof listener === 'object' && typeof listener.handleEvent === 'function';
    if (!isFn && !isObj) return listener;

    let perType = listenerMap.get(listener);
    if (!perType) {
      perType = new Map();
      listenerMap.set(listener, perType);
    }
    const cacheKey = type + '::' + (target === window ? 'W' : target === document ? 'D' : 'E');
    if (perType.has(cacheKey)) {
      return perType.get(cacheKey);
    }

    const wrapped = function (event) {
      if (shouldSwallowEvent(target, type, event)) {
        return;
      }
      if (isFn) {
        return listener.apply(this, arguments);
      }
      return listener.handleEvent.apply(listener, arguments);
    };
    perType.set(cacheKey, wrapped);
    return wrapped;
  }

  defineMethod(EventTarget.prototype, 'addEventListener', function addEventListener(type, listener, options) {
    const t = String(type || '');
    const wrapped = getWrappedListener(this, t, listener);
    return origAddEventListener.call(this, type, wrapped, options);
  }, 'addEventListener');

  defineMethod(EventTarget.prototype, 'removeEventListener', function removeEventListener(type, listener, options) {
    const t = String(type || '');
    const perType = listener && listenerMap.get(listener);
    const cacheKey = t + '::' + (this === window ? 'W' : this === document ? 'D' : 'E');
    const wrapped = perType && perType.get(cacheKey);
    return origRemoveEventListener.call(this, type, wrapped || listener, options);
  }, 'removeEventListener');

  // Helper to wrap inline event handler properties (e.g. window.onblur, document.onvisibilitychange)
  function guardEventProp(proto, prop, eventType, targetCheck) {
    if (!proto) return;
    let targetObj = proto;
    let origDesc = Object.getOwnPropertyDescriptor(targetObj, prop);
    if ((!origDesc || !origDesc.set) && proto === Window.prototype) {
      targetObj = window;
      origDesc = Object.getOwnPropertyDescriptor(targetObj, prop);
    }
    if (!origDesc || !origDesc.set) return;
    const stored = new WeakMap();
    const getter = makeNonConstructable(function () {
      return stored.has(this) ? stored.get(this) : null;
    });
    const setter = makeNonConstructable(function (fn) {
      stored.set(this, typeof fn === 'function' ? fn : null);
      if (typeof fn !== 'function') {
        origDesc.set.call(this, null);
        return;
      }
      const self = this;
      origDesc.set.call(this, function (e) {
        if (targetCheck && !targetCheck(self)) {
          return fn.apply(this, arguments);
        }
        if (shouldSwallowEvent(self, eventType, e)) {
          return undefined;
        }
        return fn.apply(this, arguments);
      });
    });
    markNative(getter, 'get ' + prop);
    markNative(setter, 'set ' + prop);
    try {
      Object.defineProperty(targetObj, prop, {
        get: getter,
        set: setter,
        enumerable: origDesc.enumerable,
        configurable: true
      });
    } catch (_) {}
  }

  guardEventProp(Document.prototype, 'onvisibilitychange', 'visibilitychange');
  guardEventProp(Window.prototype, 'onpagehide', 'pagehide');
  guardEventProp(Window.prototype, 'onblur', 'blur');
  guardEventProp(Window.prototype, 'onfocus', 'focus');
  guardEventProp(Document.prototype, 'onblur', 'blur');
  guardEventProp(Document.prototype, 'onfocus', 'focus');
  guardEventProp(Window.prototype, 'onresize', 'resize');
  guardEventProp(Document.prototype, 'onfullscreenchange', 'fullscreenchange');
  guardEventProp(Document.prototype, 'onfullscreenerror', 'fullscreenerror');
  guardEventProp(HTMLElement.prototype, 'oncontextmenu', 'contextmenu');
  guardEventProp(Document.prototype, 'oncontextmenu', 'contextmenu');
  guardEventProp(Window.prototype, 'oncontextmenu', 'contextmenu');
  guardEventProp(HTMLElement.prototype, 'oncopy', 'copy');
  guardEventProp(HTMLElement.prototype, 'oncut', 'cut');
  guardEventProp(HTMLElement.prototype, 'onpaste', 'paste');
  guardEventProp(Document.prototype, 'oncopy', 'copy');
  guardEventProp(Document.prototype, 'oncut', 'cut');
  guardEventProp(Document.prototype, 'onpaste', 'paste');
  guardEventProp(Window.prototype, 'oncopy', 'copy');
  guardEventProp(Window.prototype, 'oncut', 'cut');
  guardEventProp(Window.prototype, 'onpaste', 'paste');
  guardEventProp(HTMLElement.prototype, 'onselectstart', 'selectstart');
  guardEventProp(Document.prototype, 'onselectstart', 'selectstart');
  guardEventProp(Window.prototype, 'onselectstart', 'selectstart');
  guardEventProp(Window.prototype, 'onkeydown', 'keydown');
  guardEventProp(Window.prototype, 'onkeyup', 'keyup');
  guardEventProp(Window.prototype, 'onkeypress', 'keypress');
  guardEventProp(Document.prototype, 'onkeydown', 'keydown');
  guardEventProp(Document.prototype, 'onkeyup', 'keyup');
  guardEventProp(Document.prototype, 'onkeypress', 'keypress');

  // ---------------------------------------------------------------------------
  // 2b. Capture-phase clipboard/contextmenu shield & CSS user-select unlock
  // ---------------------------------------------------------------------------
  // HTML inline attributes (e.g. <body oncopy="return false">) bypass JS setters;
  // stopping propagation at window capture prevents page handlers without blocking native copy/select.
  for (const evType of CLIPBOARD_EVENTS) {
    origAddEventListener.call(window, evType, (e) => {
      if (cfg.clipboard) e.stopImmediatePropagation();
    }, true);
  }
  origAddEventListener.call(window, 'selectstart', (e) => {
    if (cfg.clipboard) e.stopImmediatePropagation();
  }, true);
  origAddEventListener.call(window, 'contextmenu', (e) => {
    if (cfg.contextMenu) e.stopImmediatePropagation();
  }, true);

  const isInternalChromePage =
    location.protocol === 'file:' &&
    /\\/renderer\\/(home|settings|whats-new)\\.html$/i.test(location.pathname);

  if (!isInternalChromePage) {
    // Main frame uses Electron insertCSS(cssOrigin:'user') which beats inline !important and Shadow DOM;
    // subframes (including OOPIFs) use a high-specificity constructable stylesheet.
    if (window !== window.top) {
      const FORCE_SELECT_CSS =
        ':not(#__st_s0):not(#__st_s1):not(#__st_s2) { -webkit-user-select: text !important; user-select: text !important; }';
      let selectSheet = null;

      syncSelectStyle = () => {
        if (typeof CSSStyleSheet !== 'function') return;
        try {
          if (!selectSheet) selectSheet = new CSSStyleSheet();
          selectSheet.replaceSync(cfg.clipboard ? FORCE_SELECT_CSS : '');
          if (document.adoptedStyleSheets && !document.adoptedStyleSheets.includes(selectSheet)) {
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, selectSheet];
          }
        } catch (_) {}
      };
      syncSelectStyle();

      // Fallback for inline style="user-select: none !important" inside subframes
      origAddEventListener.call(window, 'mousedown', (e) => {
        if (!cfg.clipboard) return;
        let el = e.target;
        while (el && el.nodeType === 1) {
          if (el.style && (el.style.userSelect === 'none' || el.style.webkitUserSelect === 'none')) {
            el.style.setProperty('user-select', 'text', 'important');
            el.style.setProperty('-webkit-user-select', 'text', 'important');
          }
          el = el.parentElement;
        }
      }, true);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Tab Visibility & Minimize Spoofing
  // ---------------------------------------------------------------------------
  const origVisibilityState = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  const origHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');

  defineGetter(Document.prototype, 'visibilityState', function () {
    if (cfg.tabVisibility) return 'visible';
    return origVisibilityState && origVisibilityState.get ? origVisibilityState.get.call(this) : 'visible';
  }, 'visibilityState');

  defineGetter(Document.prototype, 'hidden', function () {
    if (cfg.tabVisibility) return false;
    return origHidden && origHidden.get ? origHidden.get.call(this) : false;
  }, 'hidden');

  defineGetter(Document.prototype, 'webkitVisibilityState', function () {
    if (cfg.tabVisibility) return 'visible';
    return origVisibilityState && origVisibilityState.get ? origVisibilityState.get.call(this) : 'visible';
  }, 'webkitVisibilityState');

  defineGetter(Document.prototype, 'webkitHidden', function () {
    if (cfg.tabVisibility) return false;
    return origHidden && origHidden.get ? origHidden.get.call(this) : false;
  }, 'webkitHidden');

  defineGetter(Document.prototype, 'prerendering', function () {
    return false;
  }, 'prerendering');

  // ---------------------------------------------------------------------------
  // 4. App Switch / Window Focus Spoofing
  // ---------------------------------------------------------------------------
  const origHasFocus = Document.prototype.hasFocus;
  defineMethod(Document.prototype, 'hasFocus', function hasFocus() {
    if (cfg.windowFocus) return true;
    return origHasFocus.call(this);
  }, 'hasFocus');

  // ---------------------------------------------------------------------------
  // 5. Fullscreen Exit Spoofing
  // ---------------------------------------------------------------------------
  let virtualFsElement = null;
  const origRequestFs = Element.prototype.requestFullscreen;
  const origWebkitRequestFs = Element.prototype.webkitRequestFullscreen;
  const origExitFs = Document.prototype.exitFullscreen;
  const origWebkitExitFs = Document.prototype.webkitExitFullscreen;
  const origFsElement = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
  const origWebkitFsElement = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitFullscreenElement');

  function getEffectiveFsElement(doc) {
    if (!cfg.fullscreen) {
      return origFsElement && origFsElement.get ? origFsElement.get.call(doc) : null;
    }
    if (virtualFsElement) return virtualFsElement;
    if (cfg.alwaysFullscreen) return doc.documentElement;
    const real = origFsElement && origFsElement.get ? origFsElement.get.call(doc) : null;
    if (real) {
      virtualFsElement = real;
      return real;
    }
    return null;
  }

  function dispatchSyntheticFsChange(target) {
    try {
      const ev = new Event('fullscreenchange', { bubbles: true, cancelable: false });
      ev[SYNTHETIC_FS_FLAG] = true;
      document.dispatchEvent(ev);
      if (target && target !== document) {
        const ev2 = new Event('fullscreenchange', { bubbles: false, cancelable: false });
        ev2[SYNTHETIC_FS_FLAG] = true;
        target.dispatchEvent(ev2);
      }
    } catch (_) {}
  }

  defineMethod(Element.prototype, 'requestFullscreen', function requestFullscreen() {
    if (cfg.fullscreen) {
      virtualFsElement = this;
      dispatchSyntheticFsChange(this);
      return Promise.resolve();
    }
    return origRequestFs ? origRequestFs.apply(this, arguments) : Promise.resolve();
  }, 'requestFullscreen');

  if (origWebkitRequestFs) {
    defineMethod(Element.prototype, 'webkitRequestFullscreen', function webkitRequestFullscreen() {
      if (cfg.fullscreen) {
        virtualFsElement = this;
        dispatchSyntheticFsChange(this);
        return Promise.resolve();
      }
      return origWebkitRequestFs.apply(this, arguments);
    }, 'webkitRequestFullscreen');
  }

  defineMethod(Document.prototype, 'exitFullscreen', function exitFullscreen() {
    if (cfg.fullscreen) {
      const prev = virtualFsElement;
      virtualFsElement = null;
      if (prev) dispatchSyntheticFsChange(prev);
      return Promise.resolve();
    }
    return origExitFs ? origExitFs.apply(this, arguments) : Promise.resolve();
  }, 'exitFullscreen');

  if (origWebkitExitFs) {
    defineMethod(Document.prototype, 'webkitExitFullscreen', function webkitExitFullscreen() {
      if (cfg.fullscreen) {
        const prev = virtualFsElement;
        virtualFsElement = null;
        if (prev) dispatchSyntheticFsChange(prev);
        return Promise.resolve();
      }
      return origWebkitExitFs.apply(this, arguments);
    }, 'webkitExitFullscreen');
  }

  defineGetter(Document.prototype, 'fullscreenElement', function () {
    return getEffectiveFsElement(this);
  }, 'fullscreenElement');

  defineGetter(Document.prototype, 'webkitFullscreenElement', function () {
    if (cfg.fullscreen) return getEffectiveFsElement(this);
    return origWebkitFsElement && origWebkitFsElement.get ? origWebkitFsElement.get.call(this) : null;
  }, 'webkitFullscreenElement');

  defineGetter(Document.prototype, 'webkitCurrentFullScreenElement', function () {
    return getEffectiveFsElement(this);
  }, 'webkitCurrentFullScreenElement');

  defineGetter(Document.prototype, 'fullscreen', function () {
    return Boolean(getEffectiveFsElement(this));
  }, 'fullscreen');

  defineGetter(Document.prototype, 'webkitIsFullScreen', function () {
    return Boolean(getEffectiveFsElement(this));
  }, 'webkitIsFullScreen');

  defineGetter(Document.prototype, 'fullscreenEnabled', function () {
    return true;
  }, 'fullscreenEnabled');

  defineGetter(Document.prototype, 'webkitFullscreenEnabled', function () {
    return true;
  }, 'webkitFullscreenEnabled');

  // Mask InputEvent.prototype.inputType so paste/cut cannot be detected via input/beforeinput
  if (typeof InputEvent !== 'undefined') {
    const origInputType = Object.getOwnPropertyDescriptor(InputEvent.prototype, 'inputType');
    if (origInputType && origInputType.get) {
      defineGetter(InputEvent.prototype, 'inputType', function () {
        const val = origInputType.get.call(this);
        if (cfg.clipboard) {
          if (val === 'insertFromPaste' || val === 'insertFromPasteAsQuotation') return 'insertText';
          if (val === 'deleteByCut') return 'deleteContentBackward';
        }
        return val;
      }, 'inputType');
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Split-Screen & Window Resize Spoofing (physically consistent macOS geometry)
  // ---------------------------------------------------------------------------
  const isTopFrame = window === window.top;
  const MAC_MENUBAR_H = 25;
  const CHROME_TOP_UI_H = 88;

  function getSpoofGeometry() {
    const sw = Math.max(800, Number(cfg.spoofWidth) || 1920);
    const sh = Math.max(600, Number(cfg.spoofHeight) || 1080);
    const isFs = Boolean(getEffectiveFsElement(document));
    const availTop = isFs ? 0 : MAC_MENUBAR_H;
    const availHeight = isFs ? sh : Math.max(400, sh - MAC_MENUBAR_H);
    const outerHeight = isFs ? sh : availHeight;
    const innerHeight = isFs ? sh : Math.max(300, outerHeight - CHROME_TOP_UI_H);
    return {
      screenWidth: sw,
      screenHeight: sh,
      availWidth: sw,
      availHeight,
      availLeft: 0,
      availTop,
      outerWidth: sw,
      outerHeight,
      innerWidth: sw,
      innerHeight,
      screenX: 0,
      screenY: availTop
    };
  }

  const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const origOuterWidth = Object.getOwnPropertyDescriptor(window, 'outerWidth');
  const origOuterHeight = Object.getOwnPropertyDescriptor(window, 'outerHeight');
  const origScreenX = Object.getOwnPropertyDescriptor(window, 'screenX');
  const origScreenY = Object.getOwnPropertyDescriptor(window, 'screenY');
  const origScreenLeft = Object.getOwnPropertyDescriptor(window, 'screenLeft');
  const origScreenTop = Object.getOwnPropertyDescriptor(window, 'screenTop');

  if (isTopFrame) {
    defineGetter(window, 'innerWidth', function () {
      if (cfg.windowResize) return getSpoofGeometry().innerWidth;
      return origInnerWidth && origInnerWidth.get ? origInnerWidth.get.call(window) : window.document.documentElement.clientWidth;
    }, 'innerWidth');

    defineGetter(window, 'innerHeight', function () {
      if (cfg.windowResize) return getSpoofGeometry().innerHeight;
      return origInnerHeight && origInnerHeight.get ? origInnerHeight.get.call(window) : window.document.documentElement.clientHeight;
    }, 'innerHeight');

    defineGetter(window, 'outerWidth', function () {
      if (cfg.windowResize) return getSpoofGeometry().outerWidth;
      return origOuterWidth && origOuterWidth.get ? origOuterWidth.get.call(window) : cfg.spoofWidth;
    }, 'outerWidth');

    defineGetter(window, 'outerHeight', function () {
      if (cfg.windowResize) return getSpoofGeometry().outerHeight;
      return origOuterHeight && origOuterHeight.get ? origOuterHeight.get.call(window) : cfg.spoofHeight;
    }, 'outerHeight');

    defineGetter(window, 'screenX', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenX;
      return origScreenX && origScreenX.get ? origScreenX.get.call(window) : 0;
    }, 'screenX');

    defineGetter(window, 'screenY', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenY;
      return origScreenY && origScreenY.get ? origScreenY.get.call(window) : 0;
    }, 'screenY');

    defineGetter(window, 'screenLeft', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenX;
      return origScreenLeft && origScreenLeft.get ? origScreenLeft.get.call(window) : 0;
    }, 'screenLeft');

    defineGetter(window, 'screenTop', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenY;
      return origScreenTop && origScreenTop.get ? origScreenTop.get.call(window) : 0;
    }, 'screenTop');
  }

  // Screen.prototype spoofing
  const screenProto = Object.getPrototypeOf(window.screen);
  if (screenProto) {
    const origScrW = Object.getOwnPropertyDescriptor(screenProto, 'width');
    const origScrH = Object.getOwnPropertyDescriptor(screenProto, 'height');
    const origAvailW = Object.getOwnPropertyDescriptor(screenProto, 'availWidth');
    const origAvailH = Object.getOwnPropertyDescriptor(screenProto, 'availHeight');
    const origAvailL = Object.getOwnPropertyDescriptor(screenProto, 'availLeft');
    const origAvailT = Object.getOwnPropertyDescriptor(screenProto, 'availTop');

    defineGetter(screenProto, 'width', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenWidth;
      return origScrW && origScrW.get ? origScrW.get.call(this) : 1920;
    }, 'width');

    defineGetter(screenProto, 'height', function () {
      if (cfg.windowResize) return getSpoofGeometry().screenHeight;
      return origScrH && origScrH.get ? origScrH.get.call(this) : 1080;
    }, 'height');

    defineGetter(screenProto, 'availWidth', function () {
      if (cfg.windowResize) return getSpoofGeometry().availWidth;
      return origAvailW && origAvailW.get ? origAvailW.get.call(this) : 1920;
    }, 'availWidth');

    defineGetter(screenProto, 'availHeight', function () {
      if (cfg.windowResize) return getSpoofGeometry().availHeight;
      return origAvailH && origAvailH.get ? origAvailH.get.call(this) : 1055;
    }, 'availHeight');

    defineGetter(screenProto, 'availLeft', function () {
      if (cfg.windowResize) return getSpoofGeometry().availLeft;
      return origAvailL && origAvailL.get ? origAvailL.get.call(this) : 0;
    }, 'availLeft');

    defineGetter(screenProto, 'availTop', function () {
      if (cfg.windowResize) return getSpoofGeometry().availTop;
      return origAvailT && origAvailT.get ? origAvailT.get.call(this) : 25;
    }, 'availTop');
  }

  // VisualViewport spoofing (top-level frame only)
  if (isTopFrame && window.visualViewport) {
    const vvProto = Object.getPrototypeOf(window.visualViewport);
    if (vvProto) {
      const origVvW = Object.getOwnPropertyDescriptor(vvProto, 'width');
      const origVvH = Object.getOwnPropertyDescriptor(vvProto, 'height');
      const origVvScale = Object.getOwnPropertyDescriptor(vvProto, 'scale');

      defineGetter(vvProto, 'width', function () {
        if (cfg.windowResize) return getSpoofGeometry().innerWidth;
        return origVvW && origVvW.get ? origVvW.get.call(this) : cfg.spoofWidth;
      }, 'width');

      defineGetter(vvProto, 'height', function () {
        if (cfg.windowResize) return getSpoofGeometry().innerHeight;
        return origVvH && origVvH.get ? origVvH.get.call(this) : cfg.spoofHeight;
      }, 'height');

      defineGetter(vvProto, 'scale', function () {
        if (cfg.windowResize) return 1;
        return origVvScale && origVvScale.get ? origVvScale.get.call(this) : 1;
      }, 'scale');
    }
  }

  // Filter ResizeObserver on root elements (documentElement / body)
  if (typeof window.ResizeObserver === 'function') {
    const OrigResizeObserver = window.ResizeObserver;
    const WrappedResizeObserver = function ResizeObserver(callback) {
      const filteredCb = function (entries, observer) {
        if (cfg.windowResize && Array.isArray(entries)) {
          const safeEntries = entries.filter(
            (entry) => entry.target !== document.documentElement && entry.target !== document.body
          );
          if (safeEntries.length === 0) return;
          return callback.call(this, safeEntries, observer);
        }
        return callback.apply(this, arguments);
      };
      return new OrigResizeObserver(filteredCb);
    };
    WrappedResizeObserver.prototype = OrigResizeObserver.prototype;
    markNative(WrappedResizeObserver, 'ResizeObserver');
    try {
      window.ResizeObserver = WrappedResizeObserver;
    } catch (_) {}
  }

  // Spoof matchMedia for fullscreen & viewport dimension queries
  if (typeof window.matchMedia === 'function') {
    const origMatchMedia = window.matchMedia.bind(window);
    const wrappedMatchMedia = function matchMedia(query) {
      const mql = origMatchMedia(query);
      const q = String(query || '').toLowerCase();

      const isFsQuery = q.includes('display-mode') && q.includes('fullscreen');
      const isSizeQuery =
        isTopFrame && /\b(min-width|max-width|width|min-height|max-height|height|orientation)\b/.test(q);

      if (!isFsQuery && !isSizeQuery) return mql;

      const fnCache = new Map();
      return new Proxy(mql, {
        get(target, prop) {
          if (prop === 'matches') {
            if (isFsQuery && cfg.fullscreen) {
              return Boolean(getEffectiveFsElement(document));
            }
            if (isSizeQuery && cfg.windowResize) {
              const g = getSpoofGeometry();
              const w = g.innerWidth;
              const h = g.innerHeight;
              const minW = q.match(/min-width\s*:\s*(\d+)px/);
              const maxW = q.match(/max-width\s*:\s*(\d+)px/);
              const minH = q.match(/min-height\s*:\s*(\d+)px/);
              const maxH = q.match(/max-height\s*:\s*(\d+)px/);
              let ok = true;
              if (minW) ok = ok && w >= Number(minW[1]);
              if (maxW) ok = ok && w <= Number(maxW[1]);
              if (minH) ok = ok && h >= Number(minH[1]);
              if (maxH) ok = ok && h <= Number(maxH[1]);
              if (q.includes('orientation: landscape')) ok = ok && w >= h;
              if (q.includes('orientation: portrait')) ok = ok && h > w;
              return ok;
            }
          }
          if (prop === 'addEventListener' || prop === 'addListener') {
            if (!fnCache.has(prop)) {
              const fn = makeNonConstructable(function () {
                if ((isFsQuery && cfg.fullscreen) || (isSizeQuery && cfg.windowResize)) {
                  return;
                }
                return target[prop].apply(target, arguments);
              });
              markNative(fn, String(prop));
              fnCache.set(prop, fn);
            }
            return fnCache.get(prop);
          }
          const val = Reflect.get(target, prop, target);
          if (typeof val === 'function') {
            if (!fnCache.has(prop)) {
              fnCache.set(prop, val.bind(target));
            }
            return fnCache.get(prop);
          }
          return val;
        }
      });
    };
    defineMethod(window, 'matchMedia', wrappedMatchMedia, 'matchMedia');
  }

  // ---------------------------------------------------------------------------
  // 7. Navigator Webdriver & Client Hints Alignment
  // ---------------------------------------------------------------------------
  if (cfg.hideWebdriver) {
    defineGetter(Navigator.prototype, 'webdriver', function () {
      return false;
    }, 'webdriver');
  }

  // Align navigator.userAgentData with HTTP Sec-CH-UA and spoofed Chrome UA
  if (navigator.userAgentData) {
    const major = String(cfg.chromeMajor || '134');
    const fullVer = String(cfg.chromeVersion || (major + '.0.0.0'));
    const uadProto = Object.getPrototypeOf(navigator.userAgentData);
    const chromeBrands = [
      { brand: 'Chromium', version: major },
      { brand: 'Google Chrome', version: major },
      { brand: 'Not.A/Brand', version: '99' }
    ];
    const chromeFullBrands = [
      { brand: 'Chromium', version: fullVer },
      { brand: 'Google Chrome', version: fullVer },
      { brand: 'Not.A/Brand', version: '99.0.0.0' }
    ];
    if (uadProto) {
      defineGetter(uadProto, 'brands', function () {
        return chromeBrands.map((b) => ({ brand: b.brand, version: b.version }));
      }, 'brands');
      defineGetter(uadProto, 'mobile', function () { return false; }, 'mobile');
      defineGetter(uadProto, 'platform', function () { return 'macOS'; }, 'platform');
      if (typeof uadProto.getHighEntropyValues === 'function') {
        const origGetHEV = uadProto.getHighEntropyValues;
        defineMethod(uadProto, 'getHighEntropyValues', function getHighEntropyValues(hints) {
          return origGetHEV.apply(this, arguments).then((res) => {
            const out = Object.assign({}, res, {
              brands: chromeBrands.map((b) => ({ brand: b.brand, version: b.version })),
              mobile: false,
              platform: 'macOS'
            });
            if (Array.isArray(hints) && hints.includes('fullVersionList')) {
              out.fullVersionList = chromeFullBrands.map((b) => ({ brand: b.brand, version: b.version }));
            }
            if (Array.isArray(hints) && hints.includes('uaFullVersion')) {
              out.uaFullVersion = fullVer;
            }
            return out;
          });
        }, 'getHighEntropyValues');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 8. Anti-Fingerprinting (Canvas, WebGL, Audio, Hardware, GPC, Client Hints)
  // ---------------------------------------------------------------------------
  function getSeededNoise(index) {
    const seed = (Number(cfg.fingerprintSeed) || 1337) >>> 0;
    let x = (seed ^ Math.imul(index + 1, 2654435761)) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 2246822519) >>> 0;
    x ^= x >>> 13;
    return (x & 1) ? 1 : -1;
  }

  // 8a. Global Privacy Control (navigator.globalPrivacyControl & doNotTrack)
  defineGetter(Navigator.prototype, 'globalPrivacyControl', function () {
    return Boolean(cfg.stripReferer);
  }, 'globalPrivacyControl');

  defineGetter(Navigator.prototype, 'doNotTrack', function () {
    return cfg.stripReferer ? '1' : null;
  }, 'doNotTrack');

  // 8b. Hardware & Sensor API Generalization
  const origHwConc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency');
  defineGetter(Navigator.prototype, 'hardwareConcurrency', function () {
    if (cfg.antiFingerprint) return 8;
    return origHwConc && origHwConc.get ? origHwConc.get.call(this) : 8;
  }, 'hardwareConcurrency');

  const origDevMem = Object.getOwnPropertyDescriptor(Navigator.prototype, 'deviceMemory');
  if (origDevMem || 'deviceMemory' in Navigator.prototype) {
    defineGetter(Navigator.prototype, 'deviceMemory', function () {
      if (cfg.antiFingerprint) return 8;
      return origDevMem && origDevMem.get ? origDevMem.get.call(this) : 8;
    }, 'deviceMemory');
  }

  // Generalize BatteryManager getters in-place so instanceof BatteryManager stays true
  if (typeof BatteryManager !== 'undefined' && BatteryManager.prototype) {
    const bp = BatteryManager.prototype;
    const origCharging = Object.getOwnPropertyDescriptor(bp, 'charging');
    const origChargingTime = Object.getOwnPropertyDescriptor(bp, 'chargingTime');
    const origDischargingTime = Object.getOwnPropertyDescriptor(bp, 'dischargingTime');
    const origLevel = Object.getOwnPropertyDescriptor(bp, 'level');
    defineGetter(bp, 'charging', function () {
      return cfg.antiFingerprint ? true : (origCharging && origCharging.get ? origCharging.get.call(this) : true);
    }, 'charging');
    defineGetter(bp, 'chargingTime', function () {
      return cfg.antiFingerprint ? 0 : (origChargingTime && origChargingTime.get ? origChargingTime.get.call(this) : 0);
    }, 'chargingTime');
    defineGetter(bp, 'dischargingTime', function () {
      return cfg.antiFingerprint ? Infinity : (origDischargingTime && origDischargingTime.get ? origDischargingTime.get.call(this) : Infinity);
    }, 'dischargingTime');
    defineGetter(bp, 'level', function () {
      return cfg.antiFingerprint ? 1 : (origLevel && origLevel.get ? origLevel.get.call(this) : 1);
    }, 'level');
  }

  // 8c. Canvas Fingerprinting Protection (session-consistent micro-noise)
  function applyImageDataNoise(imageData) {
    if (!imageData || !imageData.data || imageData.data.length < 16) return;
    const data = imageData.data;
    const totalPixels = Math.floor(data.length / 4);
    const step = Math.max(1, Math.floor(totalPixels / 12));
    for (let i = 0; i < totalPixels; i += step) {
      const idx = i * 4;
      if (data[idx + 3] === 0) continue; // skip fully transparent pixels
      const delta = getSeededNoise(i + imageData.width * 31 + imageData.height);
      const next = data[idx] + delta;
      data[idx] = next < 0 ? 0 : next > 255 ? 255 : next;
    }
  }

  if (typeof CanvasRenderingContext2D !== 'undefined') {
    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    if (typeof origGetImageData === 'function') {
      defineMethod(CanvasRenderingContext2D.prototype, 'getImageData', function getImageData() {
        const img = origGetImageData.apply(this, arguments);
        if (cfg.antiFingerprint && img) {
          try { applyImageDataNoise(img); } catch (_) {}
        }
        return img;
      }, 'getImageData');
    }
  }

  if (typeof HTMLCanvasElement !== 'undefined') {
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    if (typeof origToDataURL === 'function') {
      defineMethod(HTMLCanvasElement.prototype, 'toDataURL', function toDataURL() {
        if (cfg.antiFingerprint && this.width > 0 && this.height > 0 && this.width <= 1024 && this.height <= 1024) {
          try {
            const clone = document.createElement('canvas');
            clone.width = this.width;
            clone.height = this.height;
            const ctx = clone.getContext('2d');
            if (ctx) {
              ctx.drawImage(this, 0, 0);
              const img = ctx.getImageData(0, 0, clone.width, clone.height);
              applyImageDataNoise(img);
              ctx.putImageData(img, 0, 0);
              return origToDataURL.apply(clone, arguments);
            }
          } catch (_) {}
        }
        return origToDataURL.apply(this, arguments);
      }, 'toDataURL');
    }

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    if (typeof origToBlob === 'function') {
      defineMethod(HTMLCanvasElement.prototype, 'toBlob', function toBlob() {
        if (cfg.antiFingerprint && this.width > 0 && this.height > 0 && this.width <= 1024 && this.height <= 1024) {
          try {
            const clone = document.createElement('canvas');
            clone.width = this.width;
            clone.height = this.height;
            const ctx = clone.getContext('2d');
            if (ctx) {
              ctx.drawImage(this, 0, 0);
              const img = ctx.getImageData(0, 0, clone.width, clone.height);
              applyImageDataNoise(img);
              ctx.putImageData(img, 0, 0);
              return origToBlob.apply(clone, arguments);
            }
          } catch (_) {}
        }
        return origToBlob.apply(this, arguments);
      }, 'toBlob');
    }
  }

  // 8d. WebGL Fingerprinting Masking
  function patchWebGL(Ctor) {
    if (!Ctor || !Ctor.prototype || typeof Ctor.prototype.getParameter !== 'function') return;
    const origGetParam = Ctor.prototype.getParameter;
    defineMethod(Ctor.prototype, 'getParameter', function getParameter(param) {
      if (cfg.antiFingerprint) {
        if (param === 37445) return 'Google Inc. (Apple)';
        if (param === 37446) return 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)';
      }
      return origGetParam.apply(this, arguments);
    }, 'getParameter');
  }
  if (typeof WebGLRenderingContext !== 'undefined') patchWebGL(WebGLRenderingContext);
  if (typeof WebGL2RenderingContext !== 'undefined') patchWebGL(WebGL2RenderingContext);

  // 8e. AudioContext Fingerprinting Noise
  if (typeof AudioBuffer !== 'undefined' && typeof AudioBuffer.prototype.getChannelData === 'function') {
    const origGetChannelData = AudioBuffer.prototype.getChannelData;
    const noisyBuffers = new WeakSet();
    defineMethod(AudioBuffer.prototype, 'getChannelData', function getChannelData() {
      const channel = origGetChannelData.apply(this, arguments);
      if (cfg.antiFingerprint && channel && channel.length > 0 && !noisyBuffers.has(channel)) {
        noisyBuffers.add(channel);
        const step = Math.max(1, Math.floor(channel.length / 32));
        for (let i = 0; i < channel.length; i += step) {
          channel[i] = channel[i] + getSeededNoise(i) * 1e-7;
        }
      }
      return channel;
    }, 'getChannelData');
  }

  // ---------------------------------------------------------------------------
  // 9. Cross-Site Beacon Blocking (preserve same-site subdomains)
  // ---------------------------------------------------------------------------
  function getSiteKey(hostname) {
    const parts = String(hostname || '').toLowerCase().split('.');
    return parts.length <= 2 ? parts.join('.') : parts.slice(-2).join('.');
  }

  if (typeof Navigator.prototype.sendBeacon === 'function') {
    const origSendBeacon = Navigator.prototype.sendBeacon;
    defineMethod(Navigator.prototype, 'sendBeacon', function sendBeacon(url, data) {
      if (cfg.blockTrackers && url) {
        try {
          const target = new URL(String(url), window.location.href);
          if (getSiteKey(target.hostname) !== getSiteKey(window.location.hostname)) {
            return true;
          }
        } catch (_) {}
      }
      return origSendBeacon.apply(this, arguments);
    }, 'sendBeacon');
  }
})();`;
}

module.exports = { buildStealthScript };
