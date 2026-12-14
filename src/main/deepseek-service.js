'use strict';

const fs = require('fs');
const path = require('path');
const { app, net, safeStorage } = require('electron');

const DEFAULT_AI_SETTINGS = Object.freeze({
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  redactPii: true,
  rememberKey: true
});

function getConfigFilePath() {
  return path.join(app.getPath('userData'), 'ai-config.json');
}

function redactSensitiveText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\b(sk-[a-zA-Z0-9]{16,})\b/g, '[已脱敏密钥]')
    .replace(/\b(ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,})\b/g, '[已脱敏Token]')
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [已脱敏Token]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[已脱敏JWT]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[已脱敏邮箱]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[已脱敏手机号]')
    .replace(/(?<!\d)[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, '[已脱敏证件号]')
    .replace(/(?<!\d)(?:\d[ -]?){16,19}(?!\d)/g, '[已脱敏卡号]');
}

class DeepSeekService {
  constructor() {
    this.settings = { ...DEFAULT_AI_SETTINGS };
    this.apiKey = '';
    this.activeAbort = null;
    this._loadPersisted();
  }

  _loadPersisted() {
    try {
      const file = getConfigFilePath();
      if (!fs.existsSync(file)) return;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') {
        if (typeof raw.baseUrl === 'string' && raw.baseUrl.trim()) this.settings.baseUrl = raw.baseUrl.trim();
        if (typeof raw.model === 'string' && raw.model.trim()) this.settings.model = raw.model.trim();
        if (typeof raw.redactPii === 'boolean') this.settings.redactPii = raw.redactPii;
        if (typeof raw.rememberKey === 'boolean') this.settings.rememberKey = raw.rememberKey;
        if (raw.encryptedKey && safeStorage.isEncryptionAvailable()) {
          try {
            this.apiKey = safeStorage.decryptString(Buffer.from(raw.encryptedKey, 'base64'));
          } catch (_) {
            this.apiKey = '';
          }
        }
      }
    } catch (_) {}
  }

  _savePersisted() {
    try {
      const file = getConfigFilePath();
      if (!this.settings.rememberKey) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
        return;
      }
      const data = {
        baseUrl: this.settings.baseUrl,
        model: this.settings.model,
        redactPii: this.settings.redactPii,
        rememberKey: this.settings.rememberKey,
        encryptedKey: ''
      };
      if (this.apiKey && safeStorage.isEncryptionAvailable()) {
        data.encryptedKey = safeStorage.encryptString(this.apiKey).toString('base64');
      }
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.warn('[DeepSeek] Failed to save config:', err.message);
    }
  }

  getPublicState() {
    const key = this.apiKey || '';
    const maskedKey = key
      ? key.length > 10
        ? `${key.slice(0, 6)}••••${key.slice(-4)}`
        : '••••••••'
      : '';
    return {
      ...this.settings,
      hasApiKey: Boolean(key),
      maskedKey,
      encryptionAvailable: safeStorage.isEncryptionAvailable()
    };
  }

  updateSettings(partial) {
    if (!partial || typeof partial !== 'object') return this.getPublicState();
    if (typeof partial.baseUrl === 'string') {
      const cleaned = partial.baseUrl.trim().replace(/\/+$/, '');
      this.settings.baseUrl = cleaned || DEFAULT_AI_SETTINGS.baseUrl;
    }
    if (typeof partial.model === 'string' && partial.model.trim()) {
      this.settings.model = partial.model.trim();
    }
    if (typeof partial.redactPii === 'boolean') {
      this.settings.redactPii = partial.redactPii;
    }
    if (typeof partial.rememberKey === 'boolean') {
      this.settings.rememberKey = partial.rememberKey;
    }
    if (typeof partial.apiKey === 'string') {
      this.apiKey = partial.apiKey.trim();
    }
    this._savePersisted();
    return this.getPublicState();
  }

  abort() {
    if (this.activeAbort) {
      try {
        this.activeAbort.abort();
      } catch (_) {}
      this.activeAbort = null;
    }
  }

  async extractTabContext(webContents) {
    if (!webContents || webContents.isDestroyed()) {
      return { title: '', url: '', selection: '', html: '', totalLength: 0 };
    }
    try {
      const raw = await webContents.executeJavaScript(
        `(() => {
          const selection = (window.getSelection && String(window.getSelection() || '').trim()) || '';
          let html = document.documentElement ? String(document.documentElement.outerHTML || '') : '';
          html = html.replace(/data:image\\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{200,}/g, 'data:image/[base64-omitted]');
          const totalLength = html.length;
          const MAX_HTML = 100000;
          return {
            title: String(document.title || ''),
            url: String(location.href || ''),
            selection: selection.slice(0, 8000),
            html: html.slice(0, MAX_HTML),
            totalLength
          };
        })()`,
        true
      );
      if (!raw || typeof raw !== 'object') {
        return { title: '', url: '', selection: '', html: '', totalLength: 0 };
      }
      return raw;
    } catch (_) {
      return {
        title: webContents.getTitle() || '',
        url: webContents.getURL() || '',
        selection: '',
        html: '',
        totalLength: 0
      };
    }
  }

  async testConnection(overrideKey, overrideBaseUrl) {
    const key = typeof overrideKey === 'string' && overrideKey.trim() ? overrideKey.trim() : this.apiKey;
    const baseUrl =
      typeof overrideBaseUrl === 'string' && overrideBaseUrl.trim()
        ? overrideBaseUrl.trim().replace(/\/+$/, '')
        : this.settings.baseUrl;
    if (!key) {
      return { ok: false, message: '请先输入 DeepSeek API Key' };
    }
    try {
      const res = await net.fetch(`${baseUrl}/models`, {
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json'
        }
      });
      if (res.ok) {
        return { ok: true, message: '连接成功，API Key 有效' };
      }
      const errText = await res.text().catch(() => '');
      return { ok: false, message: `验证失败 (HTTP ${res.status})${errText ? ': ' + errText.slice(0, 120) : ''}` };
    } catch (err) {
      return { ok: false, message: `网络错误：${err.message}` };
    }
  }

  async streamChat({ messages, includePage, redactPii, webContents, onChunk, onDone, onError }) {
    if (!this.apiKey) {
      onError('请先配置 DeepSeek API Key');
      return;
    }

    this.abort();
    const controller = new AbortController();
    this.activeAbort = controller;

    const shouldRedact = typeof redactPii === 'boolean' ? redactPii : this.settings.redactPii;

    let systemPrompt =
      '你是集成在 StealthBrowser 浏览器侧边栏中的 AI 助手，基于 DeepSeek。请使用简洁清晰的中文回答用户问题。';

    if (includePage && webContents && !webContents.isDestroyed()) {
      const ctx = await this.extractTabContext(webContents);
      const safeTitle = shouldRedact ? redactSensitiveText(ctx.title) : ctx.title;
      const safeUrl = ctx.url && !ctx.url.startsWith('file://') ? ctx.url : '浏览器内部页面';
      const safeSelection = shouldRedact ? redactSensitiveText(ctx.selection) : ctx.selection;
      const safeHtml = shouldRedact ? redactSensitiveText(ctx.html) : ctx.html;

      const contextParts = [
        `\n\n以下是用户当前标签页的完整网页 HTML 源码（已由用户授权提供${shouldRedact ? '，并已完成隐私脱敏' : ''}）：`,
        `标题：${safeTitle || '无标题'}`,
        `网址：${safeUrl}`
      ];
      if (safeSelection) {
        contextParts.push(`用户当前选中的文本：\n"""\n${safeSelection}\n"""`);
      }
      if (safeHtml) {
        const truncatedNote =
          ctx.totalLength > ctx.html.length
            ? `（源码总长 ${ctx.totalLength} 字符，已截取前 ${ctx.html.length} 字符）`
            : '';
        contextParts.push(`完整网页 HTML 源码${truncatedNote}：\n\`\`\`html\n${safeHtml}\n\`\`\``);
      }
      systemPrompt += contextParts.join('\n');
    }

    const sanitizedHistory = (Array.isArray(messages) ? messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-16)
      .map((m) => ({
        role: m.role,
        content: shouldRedact && m.role === 'user' ? redactSensitiveText(m.content) : m.content
      }));

    const payload = {
      model: this.settings.model || 'deepseek-chat',
      messages: [{ role: 'system', content: systemPrompt }, ...sanitizedHistory],
      stream: true
    };

    try {
      const response = await net.fetch(`${this.settings.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson && errJson.error && errJson.error.message) {
            detail = `${detail}: ${errJson.error.message}`;
          }
        } catch (_) {}
        onError(`DeepSeek 请求失败 (${detail})`);
        return;
      }

      if (!response.body) {
        onError('DeepSeek 未返回流式响应');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') {
            onDone();
            return;
          }
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
            if (delta) {
              if (delta.reasoning_content) {
                onChunk({ type: 'reasoning', text: delta.reasoning_content });
              }
              if (delta.content) {
                onChunk({ type: 'content', text: delta.content });
              }
            }
          } catch (_) {}
        }
      }

      onDone();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        onDone({ aborted: true });
      } else {
        onError(`请求异常：${err.message || String(err)}`);
      }
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }
}

module.exports = { DeepSeekService, redactSensitiveText };
