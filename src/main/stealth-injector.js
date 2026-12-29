'use strict';

const crypto = require('crypto');
const { Menu, webFrameMain } = require('electron');
const { buildStealthScript } = require('./stealth-script');

const FORCE_SELECT_CSS = '* { -webkit-user-select: text !important; user-select: text !important; }';

function isInternalChromeUrl(url) {
  return Boolean(url && url.startsWith('file://') && /\/renderer\/(home|settings|whats-new)\.html(?:[?#]|$)/i.test(url));
}

class StealthInjector {
  constructor(webContents, getConfig, onBrowserAction) {
    this.wc = webContents;
    this.getConfig = getConfig;
    this.onBrowserAction = onBrowserAction || (() => {});
    this.updateKey = '__st_' + crypto.randomBytes(8).toString('hex');
    this.scriptIdentifier = null;
    this.selectCssKey = null;
    this.attached = false;

    this._setupFrameInjection();
    this._setupInputInterception();
    this._setupNativeContextMenu();
  }

  _setupFrameInjection() {
    this.wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        this.selectCssKey = null;
      }
    });

    this.wc.on('dom-ready', () => {
      this._syncSelectionCss();
    });

    // Cover cross-origin iframes (OOPIFs) and tabs where DevTools detached CDP
    this.wc.on('did-frame-finish-load', (_e, isMainFrame, frameProcessId, frameRoutingId) => {
      if (isMainFrame && this.attached) return;
      const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
      if (!frame || frame.isDestroyed() || isInternalChromeUrl(frame.url)) return;
      frame.executeJavaScript(buildStealthScript(this.getConfig(), this.updateKey), true).catch(() => {});
    });

    this.wc.on('devtools-closed', () => {
      if (!this.attached && !this.wc.isDestroyed()) {
        this.attach();
      }
    });
  }

  async _syncSelectionCss() {
    if (this.wc.isDestroyed()) return;
    const cfg = this.getConfig();
    const url = this.wc.getURL();
    const shouldEnable = Boolean(cfg.clipboard && url && url !== 'about:blank' && !isInternalChromeUrl(url));

    if (shouldEnable) {
      if (!this.selectCssKey) {
        try {
          this.selectCssKey = await this.wc.insertCSS(FORCE_SELECT_CSS, { cssOrigin: 'user' });
        } catch (_) {}
      }
    } else if (this.selectCssKey) {
      const key = this.selectCssKey;
      this.selectCssKey = null;
      // shortcut: Electron removeInsertedCSS does not unload cssOrigin:'user' until reload; acceptable since toggle-off is rare
      try {
        await this.wc.removeInsertedCSS(key);
      } catch (_) {}
    }
  }

  async attach() {
    if (this.attached || this.wc.isDestroyed()) return;
    try {
      // Ensure a renderer process exists before sending CDP commands
      if (!this.wc.getURL()) {
        await this.wc.loadURL('about:blank');
      }
      this.wc.debugger.attach('1.3');
      this.attached = true;
      await this.wc.debugger.sendCommand('Page.enable');
      await this._installDocumentScript();

      this.wc.debugger.on('detach', () => {
        this.attached = false;
        this.scriptIdentifier = null;
      });
    } catch (err) {
      // Fallback: if DevTools is manually opened on this tab, debugger may detach
      console.warn('[StealthInjector] CDP attach note:', err.message);
    }
  }

  async _installDocumentScript() {
    if (!this.attached || this.wc.isDestroyed()) return;
    const cfg = this.getConfig();
    const source = buildStealthScript(cfg, this.updateKey);

    try {
      if (this.scriptIdentifier) {
        await this.wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
          identifier: this.scriptIdentifier
        });
        this.scriptIdentifier = null;
      }
      const res = await this.wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source
      });
      this.scriptIdentifier = res && res.identifier ? res.identifier : null;
    } catch (err) {
      console.warn('[StealthInjector] Failed to install document script:', err.message);
    }
  }

  async syncConfig() {
    if (this.wc.isDestroyed()) return;
    const cfg = this.getConfig();
    const updateExpr = `if (typeof window[${JSON.stringify(this.updateKey)}] === 'function') { window[${JSON.stringify(this.updateKey)}](${JSON.stringify(cfg)}); }`;

    await this._syncSelectionCss();

    // Update future navigations & iframes
    if (this.attached) {
      await this._installDocumentScript();
      // Live-update current document immediately
      try {
        await this.wc.debugger.sendCommand('Runtime.evaluate', {
          expression: updateExpr,
          silent: true
        });
      } catch (_) {}
    } else {
      // Fallback via executeJavaScript if debugger is detached
      try {
        await this.wc.executeJavaScript(updateExpr, true);
      } catch (_) {}
    }

    // Live-update subframes (including cross-origin OOPIFs)
    try {
      const frames = this.wc.mainFrame && this.wc.mainFrame.framesInSubtree;
      if (Array.isArray(frames)) {
        await Promise.allSettled(
          frames
            .filter((f) => f && f !== this.wc.mainFrame && !f.isDestroyed())
            .map((f) => f.executeJavaScript(updateExpr, true))
        );
      }
    } catch (_) {}
  }

  _setupInputInterception() {
    this.wc.on('before-input-event', (event, input) => {
      const cfg = this.getConfig();
      const isMac = process.platform === 'darwin';
      const primaryMod = isMac ? input.meta : input.control;
      const rawKey = (input.key || '').toLowerCase();
      const code = input.code || '';
      const key =
        /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() :
        /^Digit[0-9]$/.test(code) ? code.slice(5) :
        rawKey;

      // 1. Native clipboard & editing shortcuts handled silently at engine level
      if (cfg.clipboard && primaryMod && !input.alt) {
        if (!input.shift && (key === 'c' || key === 'x' || key === 'v' || key === 'a' || key === 'z')) {
          event.preventDefault();
          if (input.type === 'keyDown') {
            if (key === 'c') {
              this.wc.copy();
              this.onBrowserAction('clipboard-copied');
            } else if (key === 'x') {
              this.wc.cut();
              this.onBrowserAction('clipboard-copied');
            } else if (key === 'v') this.wc.paste();
            else if (key === 'a') this.wc.selectAll();
            else if (key === 'z') this.wc.undo();
          }
          return;
        }
        if (input.shift && key === 'z') {
          event.preventDefault();
          if (input.type === 'keyDown') this.wc.redo();
          return;
        }
      }

      // 1b. Browser shell shortcuts (handled natively, invisible to webpage)
      if (primaryMod && input.type === 'keyDown') {
        if (input.shift && !input.alt && key === 'n') {
          event.preventDefault();
          this.onBrowserAction('new-isolated-tab');
          return;
        }
        if (input.shift && !input.alt && key === 'backspace') {
          event.preventDefault();
          this.onBrowserAction('burn-session');
          return;
        }
        if (input.shift && !input.alt && key === 't') {
          event.preventDefault();
          this.onBrowserAction('reopen-tab');
          return;
        }
        if (input.shift && !input.alt && key === 'b') {
          event.preventDefault();
          this.onBrowserAction('toggle-bookmarks');
          return;
        }
        if (input.shift && !input.alt && key === 'a') {
          event.preventDefault();
          this.onBrowserAction('toggle-ai');
          return;
        }
        if (input.shift && !input.alt && key === 'p') {
          event.preventDefault();
          this.onBrowserAction('toggle-privacy');
          return;
        }
        if (input.shift && !input.alt && key === 'j') {
          event.preventDefault();
          this.onBrowserAction('open-downloads');
          return;
        }
        if (input.alt && key === 'i') {
          event.preventDefault();
          this.onBrowserAction('toggle-devtools');
          return;
        }
        if (input.alt && key === 'arrowright') {
          event.preventDefault();
          this.onBrowserAction('next-tab');
          return;
        }
        if (input.alt && key === 'arrowleft') {
          event.preventDefault();
          this.onBrowserAction('prev-tab');
          return;
        }
        if (!input.alt && !input.shift) {
          if (key === 't') {
            event.preventDefault();
            this.onBrowserAction('new-tab');
            return;
          }
          if (key === 'w') {
            event.preventDefault();
            this.onBrowserAction('close-tab');
            return;
          }
          if (key === 'r') {
            event.preventDefault();
            this.onBrowserAction('reload');
            return;
          }
          if (key === 'l') {
            event.preventDefault();
            this.onBrowserAction('focus-url');
            return;
          }
          if (key === 'f') {
            event.preventDefault();
            this.onBrowserAction('find');
            return;
          }
          if (key === 'd') {
            event.preventDefault();
            this.onBrowserAction('bookmark');
            return;
          }
          if (key === 'y') {
            event.preventDefault();
            this.onBrowserAction('open-history');
            return;
          }
          if (key === 'p') {
            event.preventDefault();
            this.onBrowserAction('print');
            return;
          }
          if (key === 'q') {
            event.preventDefault();
            this.onBrowserAction('quit');
            return;
          }
          if (key === '[' || key === 'arrowleft') {
            event.preventDefault();
            this.onBrowserAction('back');
            return;
          }
          if (key === ']' || key === 'arrowright') {
            event.preventDefault();
            this.onBrowserAction('forward');
            return;
          }
          if (key === '=' || key === '+') {
            event.preventDefault();
            this.onBrowserAction('zoom-in');
            return;
          }
          if (key === '-') {
            event.preventDefault();
            this.onBrowserAction('zoom-out');
            return;
          }
          if (key === '0') {
            event.preventDefault();
            this.onBrowserAction('zoom-reset');
            return;
          }
          if (key === ',') {
            event.preventDefault();
            this.onBrowserAction('open-settings');
            return;
          }
          if (/^[1-9]$/.test(key)) {
            event.preventDefault();
            this.onBrowserAction('switch-tab-' + key);
            return;
          }
        }
      }

      // 2. Intercept browser/OS shortcuts so the page never receives them
      if (cfg.shortcuts) {
        const isFunctionKey = /^f([1-9]|1[0-2])$/.test(key);
        const isModifierOnly = key === 'meta' || key === 'control' || key === 'alt';
        const isSensitiveCombo =
          input.meta ||
          input.control ||
          input.alt ||
          key === 'escape' ||
          key === 'printscreen' ||
          isFunctionKey ||
          isModifierOnly;

        if (isSensitiveCombo) {
          // Let Electron's application menu / browser shortcuts still work when we forward them,
          // while preventing the web page renderer from seeing the raw key events.
          event.preventDefault();
        }
      }
    });
  }

  _setupNativeContextMenu() {
    this.wc.on('context-menu', (_event, params) => {
      const template = [];

      if (params.selectionText) {
        template.push({
          label: '复制',
          click: () => {
            this.wc.copy();
            this.onBrowserAction('clipboard-copied');
          }
        });
      }

      if (params.isEditable) {
        template.push({
          label: '剪切',
          click: () => {
            this.wc.cut();
            this.onBrowserAction('clipboard-copied');
          }
        });
        if (!params.selectionText) {
          template.push({
            label: '复制',
            click: () => {
              this.wc.copy();
              this.onBrowserAction('clipboard-copied');
            }
          });
        }
        template.push(
          { label: '粘贴', click: () => this.wc.paste() },
          { label: '全选', click: () => this.wc.selectAll() }
        );
      }

      if (params.linkURL) {
        if (template.length > 0) template.push({ type: 'separator' });
        template.push(
          {
            label: '在新标签页中打开链接',
            click: () => this.onBrowserAction('open-url:' + params.linkURL)
          },
          {
            label: '复制链接地址',
            click: () => {
              const { clipboard } = require('electron');
              clipboard.writeText(params.linkURL);
            }
          }
        );
      }

      if (template.length > 0) template.push({ type: 'separator' });

      template.push(
        {
          label: '返回',
          enabled: this.wc.navigationHistory.canGoBack(),
          click: () => this.wc.navigationHistory.goBack()
        },
        {
          label: '前进',
          enabled: this.wc.navigationHistory.canGoForward(),
          click: () => this.wc.navigationHistory.goForward()
        },
        {
          label: '重新加载',
          click: () => this.wc.reload()
        },
        { type: 'separator' },
        {
          label: '打印…',
          click: () => this.wc.print()
        },
        {
          label: '检查',
          click: () => this.onBrowserAction('toggle-devtools')
        }
      );

      const menu = Menu.buildFromTemplate(template);
      menu.popup();
    });
  }

  destroy() {
    if (this.attached && !this.wc.isDestroyed()) {
      try {
        this.wc.debugger.detach();
      } catch (_) {}
    }
    this.attached = false;
  }
}

module.exports = { StealthInjector };
