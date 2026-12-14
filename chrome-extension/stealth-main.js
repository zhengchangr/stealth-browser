(() => {
  'use strict';

  const CHANNEL = '__sg_cfg_sync_v1__';
  const cfg = {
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

  // Capture originals before wrapping
  const origAddEventListener = EventTarget.prototype.addEventListener;
  const origRemoveEventListener = EventTarget.prototype.removeEventListener;

  // Listen for live config updates from the isolated-world bridge
  origAddEventListener.call(window, CHANNEL, (ev) => {
    if (ev && ev.detail && typeof ev.detail === 'object') {
      Object.assign(cfg, ev.detail);
    }
  }, true);

  // ---------------------------------------------------------------------------
  // 1. Function.prototype.toString cloaking
  // ---------------------------------------------------------------------------
  const nativeFnStrings = new WeakMap();
  const origFnToString = Function.prototype.toString;

  function markNative(fn, name) {
    if (typeof fn === 'function') {
      nativeFnStrings.set(fn, 'function ' + (name || fn.name || '') + '() { [native code] }');
    }
    return fn;
  }

  const cloakedToString = function toString() {
    if (nativeFnStrings.has(this)) {
      return nativeFnStrings.get(this);
    }
    return origFnToString.apply(this, arguments);
  };
  markNative(cloakedToString, 'toString');
  try {
    Object.defineProperty(Function.prototype, 'toString', {
      value: cloakedToString,
      writable: true,
      configurable: true
    });
  } catch (_) {}

  function defineGetter(obj, prop, getter, name) {
    if (!obj) return;
    try {
      const desc = Object.getOwnPropertyDescriptor(obj, prop);
      if (desc && desc.configurable === false) return;
      markNative(getter, 'get ' + (name || prop));
      Object.defineProperty(obj, prop, {
        get: getter,
        set: desc && desc.set ? desc.set : undefined,
        enumerable: desc ? desc.enumerable : true,
        configurable: true
      });
    } catch (_) {}
  }

  function defineMethod(obj, prop, fn, name) {
    if (!obj) return;
    try {
      markNative(fn, name || prop);
      Object.defineProperty(obj, prop, {
        value: fn,
        writable: true,
        enumerable: true,
        configurable: true
      });
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 2. Event listener interception
  // ---------------------------------------------------------------------------
  const listenerMap = new WeakMap();
  const SYNTHETIC_FS_FLAG = Symbol('sg_synthetic_fs');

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
    if (cfg.tabVisibility && VISIBILITY_EVENTS.has(type)) return true;

    if (cfg.windowFocus) {
      if (WINDOW_FOCUS_EVENTS.has(type)) {
        if (target === window || target === document) {
          if (!e || e.target === window || e.target === document) return true;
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

    if (cfg.fullscreen && FULLSCREEN_EVENTS.has(type)) {
      if (e && e[SYNTHETIC_FS_FLAG]) return false;
      return true;
    }

    if (cfg.windowResize && type === 'resize') {
      if (target === window || (window.visualViewport && target === window.visualViewport)) {
        return true;
      }
    }

    if (cfg.contextMenu) {
      if (type === 'contextmenu') return true;
      if (RIGHT_CLICK_POINTER_EVENTS.has(type) && e && (e.button === 2 || (e.buttons & 2) !== 0)) {
        return true;
      }
    }

    if (cfg.clipboard) {
      if (CLIPBOARD_EVENTS.has(type) || type === 'selectstart') return true;
    }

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
    if (perType.has(cacheKey)) return perType.get(cacheKey);

    const wrapped = function (event) {
      if (shouldSwallowEvent(target, type, event)) return;
      if (isFn) return listener.apply(this, arguments);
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

  function guardEventProp(proto, prop, eventType) {
    if (!proto) return;
    const origDesc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!origDesc || !origDesc.set) return;
    const stored = new WeakMap();
    const getter = function () {
      return stored.has(this) ? stored.get(this) : null;
    };
    const setter = function (fn) {
      stored.set(this, typeof fn === 'function' ? fn : null);
      if (typeof fn !== 'function') {
        origDesc.set.call(this, null);
        return;
      }
      const self = this;
      origDesc.set.call(this, function (e) {
        if (shouldSwallowEvent(self, eventType, e)) return undefined;
        return fn.apply(this, arguments);
      });
    };
    markNative(getter, 'get ' + prop);
    markNative(setter, 'set ' + prop);
    try {
      Object.defineProperty(proto, prop, {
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
  guardEventProp(Window.prototype, 'onkeydown', 'keydown');
  guardEventProp(Window.prototype, 'onkeyup', 'keyup');
  guardEventProp(Window.prototype, 'onkeypress', 'keypress');
  guardEventProp(Document.prototype, 'onkeydown', 'keydown');
  guardEventProp(Document.prototype, 'onkeyup', 'keyup');
  guardEventProp(Document.prototype, 'onkeypress', 'keypress');

  // ---------------------------------------------------------------------------
  // 3. Tab Visibility & Focus Spoofing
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

  const origHasFocus = Document.prototype.hasFocus;
  defineMethod(Document.prototype, 'hasFocus', function hasFocus() {
    if (cfg.windowFocus) return true;
    return origHasFocus.call(this);
  }, 'hasFocus');

  // ---------------------------------------------------------------------------
  // 4. Fullscreen Exit Spoofing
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

  defineGetter(Document.prototype, 'fullscreenElement', function () { return getEffectiveFsElement(this); }, 'fullscreenElement');
  defineGetter(Document.prototype, 'webkitFullscreenElement', function () {
    if (cfg.fullscreen) return getEffectiveFsElement(this);
    return origWebkitFsElement && origWebkitFsElement.get ? origWebkitFsElement.get.call(this) : null;
  }, 'webkitFullscreenElement');
  defineGetter(Document.prototype, 'fullscreen', function () { return Boolean(getEffectiveFsElement(this)); }, 'fullscreen');
  defineGetter(Document.prototype, 'webkitIsFullScreen', function () { return Boolean(getEffectiveFsElement(this)); }, 'webkitIsFullScreen');
  defineGetter(Document.prototype, 'fullscreenEnabled', function () { return true; }, 'fullscreenEnabled');

  // ---------------------------------------------------------------------------
  // 5. Window Resize & Split-Screen Spoofing
  // ---------------------------------------------------------------------------
  const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const origOuterWidth = Object.getOwnPropertyDescriptor(window, 'outerWidth');
  const origOuterHeight = Object.getOwnPropertyDescriptor(window, 'outerHeight');
  const origScreenX = Object.getOwnPropertyDescriptor(window, 'screenX');
  const origScreenY = Object.getOwnPropertyDescriptor(window, 'screenY');
  const origScreenLeft = Object.getOwnPropertyDescriptor(window, 'screenLeft');
  const origScreenTop = Object.getOwnPropertyDescriptor(window, 'screenTop');

  defineGetter(window, 'innerWidth', () => (cfg.windowResize ? cfg.spoofWidth : (origInnerWidth?.get?.call(window) ?? window.document.documentElement.clientWidth)), 'innerWidth');
  defineGetter(window, 'innerHeight', () => (cfg.windowResize ? cfg.spoofHeight : (origInnerHeight?.get?.call(window) ?? window.document.documentElement.clientHeight)), 'innerHeight');
  defineGetter(window, 'outerWidth', () => (cfg.windowResize ? cfg.spoofWidth : (origOuterWidth?.get?.call(window) ?? cfg.spoofWidth)), 'outerWidth');
  defineGetter(window, 'outerHeight', () => (cfg.windowResize ? cfg.spoofHeight : (origOuterHeight?.get?.call(window) ?? cfg.spoofHeight)), 'outerHeight');
  defineGetter(window, 'screenX', () => (cfg.windowResize ? 0 : (origScreenX?.get?.call(window) ?? 0)), 'screenX');
  defineGetter(window, 'screenY', () => (cfg.windowResize ? 0 : (origScreenY?.get?.call(window) ?? 0)), 'screenY');
  defineGetter(window, 'screenLeft', () => (cfg.windowResize ? 0 : (origScreenLeft?.get?.call(window) ?? 0)), 'screenLeft');
  defineGetter(window, 'screenTop', () => (cfg.windowResize ? 0 : (origScreenTop?.get?.call(window) ?? 0)), 'screenTop');

  const screenProto = Object.getPrototypeOf(window.screen);
  if (screenProto) {
    const origScrW = Object.getOwnPropertyDescriptor(screenProto, 'width');
    const origScrH = Object.getOwnPropertyDescriptor(screenProto, 'height');
    const origAvailW = Object.getOwnPropertyDescriptor(screenProto, 'availWidth');
    const origAvailH = Object.getOwnPropertyDescriptor(screenProto, 'availHeight');
    const origAvailL = Object.getOwnPropertyDescriptor(screenProto, 'availLeft');
    const origAvailT = Object.getOwnPropertyDescriptor(screenProto, 'availTop');

    defineGetter(screenProto, 'width', function () { return cfg.windowResize ? cfg.spoofWidth : (origScrW?.get?.call(this) ?? 1920); }, 'width');
    defineGetter(screenProto, 'height', function () { return cfg.windowResize ? cfg.spoofHeight : (origScrH?.get?.call(this) ?? 1080); }, 'height');
    defineGetter(screenProto, 'availWidth', function () { return cfg.windowResize ? cfg.spoofWidth : (origAvailW?.get?.call(this) ?? 1920); }, 'availWidth');
    defineGetter(screenProto, 'availHeight', function () { return cfg.windowResize ? cfg.spoofHeight : (origAvailH?.get?.call(this) ?? 1080); }, 'availHeight');
    defineGetter(screenProto, 'availLeft', function () { return cfg.windowResize ? 0 : (origAvailL?.get?.call(this) ?? 0); }, 'availLeft');
    defineGetter(screenProto, 'availTop', function () { return cfg.windowResize ? 0 : (origAvailT?.get?.call(this) ?? 0); }, 'availTop');
  }

  if (window.visualViewport) {
    const vvProto = Object.getPrototypeOf(window.visualViewport);
    if (vvProto) {
      const origVvW = Object.getOwnPropertyDescriptor(vvProto, 'width');
      const origVvH = Object.getOwnPropertyDescriptor(vvProto, 'height');
      const origVvScale = Object.getOwnPropertyDescriptor(vvProto, 'scale');
      defineGetter(vvProto, 'width', function () { return cfg.windowResize ? cfg.spoofWidth : (origVvW?.get?.call(this) ?? cfg.spoofWidth); }, 'width');
      defineGetter(vvProto, 'height', function () { return cfg.windowResize ? cfg.spoofHeight : (origVvH?.get?.call(this) ?? cfg.spoofHeight); }, 'height');
      defineGetter(vvProto, 'scale', function () { return cfg.windowResize ? 1 : (origVvScale?.get?.call(this) ?? 1); }, 'scale');
    }
  }

  if (typeof window.ResizeObserver === 'function') {
    const OrigRO = window.ResizeObserver;
    const WrappedRO = function ResizeObserver(callback) {
      return new OrigRO(function (entries, observer) {
        if (cfg.windowResize && Array.isArray(entries)) {
          const safe = entries.filter((e) => e.target !== document.documentElement && e.target !== document.body);
          if (safe.length === 0) return;
          return callback.call(this, safe, observer);
        }
        return callback.apply(this, arguments);
      });
    };
    WrappedRO.prototype = OrigRO.prototype;
    markNative(WrappedRO, 'ResizeObserver');
    try { window.ResizeObserver = WrappedRO; } catch (_) {}
  }

  if (typeof window.matchMedia === 'function') {
    const origMM = window.matchMedia.bind(window);
    defineMethod(window, 'matchMedia', function matchMedia(query) {
      const mql = origMM(query);
      const q = String(query || '').toLowerCase();
      const isFsQuery = q.includes('display-mode') && q.includes('fullscreen');
      const isSizeQuery = /\b(min-width|max-width|width|min-height|max-height|height|orientation)\b/.test(q);
      if (!isFsQuery && !isSizeQuery) return mql;
      return new Proxy(mql, {
        get(target, prop) {
          if (prop === 'matches') {
            if (isFsQuery && cfg.fullscreen) return Boolean(getEffectiveFsElement(document));
            if (isSizeQuery && cfg.windowResize) {
              const w = cfg.spoofWidth;
              const h = cfg.spoofHeight;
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
            return function () {
              if ((isFsQuery && cfg.fullscreen) || (isSizeQuery && cfg.windowResize)) return;
              return target[prop].apply(target, arguments);
            };
          }
          const val = Reflect.get(target, prop, target);
          return typeof val === 'function' ? val.bind(target) : val;
        }
      });
    }, 'matchMedia');
  }

  // ---------------------------------------------------------------------------
  // 6. Navigator webdriver masking
  // ---------------------------------------------------------------------------
  defineGetter(Navigator.prototype, 'webdriver', function () {
    return cfg.hideWebdriver ? false : false;
  }, 'webdriver');
})();
