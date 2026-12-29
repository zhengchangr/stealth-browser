'use strict';

let aiSettings = {
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  redactPii: true
};

let includePage = true;
let chatHistory = [];
let activeAbort = null;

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
    .replace(/(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}(?:[ -]\d{1,3})?(?!\d)/g, '[已脱敏卡号]');
}

async function refreshActiveTabTitle() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    document.getElementById('tab-ref').textContent =
      tab && tab.title ? tab.title.slice(0, 26) : '当前标签页';
    const favEl = document.getElementById('tab-favicon');
    const fbEl = document.getElementById('tab-fallback');
    if (favEl && fbEl) {
      if (tab && tab.favIconUrl && !tab.favIconUrl.startsWith('chrome://')) {
        if (favEl.src !== tab.favIconUrl) favEl.src = tab.favIconUrl;
        favEl.hidden = false;
        fbEl.hidden = true;
      } else {
        favEl.removeAttribute('src');
        favEl.hidden = true;
        fbEl.hidden = false;
      }
    }
  } catch (_) {}
}

chrome.tabs.onActivated.addListener(refreshActiveTabTitle);
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.title || info.favIconUrl) refreshActiveTabTitle();
});
refreshActiveTabTitle();

const tabFavEl = document.getElementById('tab-favicon');
if (tabFavEl) {
  tabFavEl.addEventListener('error', () => {
    tabFavEl.hidden = true;
    const fb = document.getElementById('tab-fallback');
    if (fb) fb.hidden = false;
  });
}

chrome.storage.local.get('aiSettings', (res) => {
  if (res && res.aiSettings) {
    aiSettings = Object.assign({}, aiSettings, res.aiSettings);
  }
  document.getElementById('api-key').value = aiSettings.apiKey || '';
  document.getElementById('base-url').value = aiSettings.baseUrl || 'https://api.deepseek.com';
  document.getElementById('model-select').value = aiSettings.model || 'deepseek-chat';
  const redactChecked = aiSettings.redactPii !== false;
  document.getElementById('redact-pii').checked = redactChecked;
  const redactChip = document.getElementById('redact-chip');
  if (redactChip) redactChip.classList.toggle('active', redactChecked);
  if (!aiSettings.apiKey) {
    document.getElementById('drawer').hidden = false;
  }
});

async function saveAiSettings(partial) {
  aiSettings = Object.assign({}, aiSettings, partial);
  await chrome.storage.local.set({ aiSettings });
}

document.getElementById('btn-settings').addEventListener('click', () => {
  const d = document.getElementById('drawer');
  d.hidden = !d.hidden;
  document.getElementById('drawer-msg').textContent = '';
});

document.getElementById('btn-save').addEventListener('click', async () => {
  const apiKey = document.getElementById('api-key').value.trim();
  const baseUrl = (document.getElementById('base-url').value.trim() || 'https://api.deepseek.com').replace(/\/+$/, '');
  await saveAiSettings({ apiKey, baseUrl });
  document.getElementById('drawer-msg').textContent = '已保存配置 ✓';
  setTimeout(() => { document.getElementById('drawer').hidden = true; }, 450);
});

document.getElementById('btn-test').addEventListener('click', async () => {
  const apiKey = document.getElementById('api-key').value.trim() || aiSettings.apiKey;
  const baseUrl = (document.getElementById('base-url').value.trim() || aiSettings.baseUrl).replace(/\/+$/, '');
  const msgEl = document.getElementById('drawer-msg');
  if (!apiKey) {
    msgEl.textContent = '请先输入 API Key';
    return;
  }
  msgEl.textContent = '正在测试连接…';
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    msgEl.textContent = res.ok ? '连接成功 ✓' : `连接失败 (HTTP ${res.status})`;
  } catch (err) {
    msgEl.textContent = '网络错误: ' + err.message;
  }
});

document.getElementById('model-select').addEventListener('change', (e) => {
  saveAiSettings({ model: e.target.value });
});

document.getElementById('redact-pii').addEventListener('change', (e) => {
  const redactChip = document.getElementById('redact-chip');
  if (redactChip) redactChip.classList.toggle('active', e.target.checked);
  saveAiSettings({ redactPii: e.target.checked });
});

document.getElementById('btn-tab-chip').addEventListener('click', () => {
  includePage = !includePage;
  document.getElementById('btn-tab-chip').classList.toggle('active', includePage);
  document.getElementById('tab-x').textContent = includePage ? '×' : '+';
});

const inputEl = document.getElementById('ai-input');
const sendBtnEl = document.getElementById('btn-send');

function syncSendBtn() {
  const streaming = Boolean(activeAbort);
  const hasText = inputEl.value.trim().length > 0;
  sendBtnEl.classList.toggle('streaming', streaming);
  sendBtnEl.classList.toggle('ready', !streaming && hasText);
  sendBtnEl.disabled = !streaming && !hasText;
  sendBtnEl.title = streaming ? '停止生成' : '发送';
}

function autoResizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
}

inputEl.addEventListener('input', () => {
  autoResizeInput();
  syncSendBtn();
});

const messagesEl = document.getElementById('messages');
const spHeaderEl = document.getElementById('sp-header');
if (messagesEl && spHeaderEl) {
  messagesEl.addEventListener('scroll', () => {
    spHeaderEl.classList.toggle('scrolled', messagesEl.scrollTop > 4);
  });
}
syncSendBtn();

document.getElementById('btn-new').addEventListener('click', () => {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  chatHistory = [];
  document.querySelectorAll('#messages .msg').forEach((n) => n.remove());
  document.getElementById('welcome').hidden = false;
  if (spHeaderEl) spHeaderEl.classList.remove('scrolled');
  syncSendBtn();
});

document.querySelectorAll('.sug-btn').forEach((btn) => {
  btn.addEventListener('click', () => sendPrompt(btn.dataset.prompt));
});

inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    document.getElementById('ai-form').requestSubmit();
  }
});

document.getElementById('ai-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
    syncSendBtn();
    return;
  }
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = '';
  autoResizeInput();
  syncSendBtn();
  sendPrompt(text);
});

function appendMsg(role, text) {
  document.getElementById('welcome').hidden = true;
  const box = document.getElementById('messages');
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
  return el;
}

async function sendPrompt(text) {
  if (!aiSettings.apiKey) {
    document.getElementById('drawer').hidden = false;
    document.getElementById('drawer-msg').textContent = '请先输入并保存 DeepSeek API Key';
    return;
  }

  appendMsg('user', text);
  chatHistory.push({ role: 'user', content: text });

  const assistantEl = appendMsg('assistant', '思考中…');

  const controller = new AbortController();
  activeAbort = controller;
  syncSendBtn();

  try {
    const messagesPayload = [];
    const redact = document.getElementById('redact-pii').checked;

    if (includePage) {
      const ctx = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_PAGE_CONTEXT' });
      if (ctx && (ctx.text || ctx.selection)) {
        let sys = `你是一个集成在 Chrome 侧边栏中的高效 AI 助手。以下是用户当前浏览的网页上下文：\n标题：${ctx.title || ''}\n网址：${ctx.url || ''}\n`;
        if (ctx.selection) sys += `\n用户选中的文字：\n${ctx.selection}\n`;
        if (ctx.text) sys += `\n页面正文摘要：\n${ctx.text}\n`;
        messagesPayload.push({ role: 'system', content: redact ? redactSensitiveText(sys) : sys });
      }
    }

    for (const m of chatHistory) {
      messagesPayload.push({
        role: m.role,
        content: redact ? redactSensitiveText(m.content) : m.content
      });
    }

    const baseUrl = (aiSettings.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aiSettings.apiKey}`
      },
      body: JSON.stringify({
        model: aiSettings.model || 'deepseek-chat',
        messages: messagesPayload,
        stream: true
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(`DeepSeek API 错误 (HTTP ${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let contentText = '';
    let reasoningNode = null;
    let contentNode = null;
    const box = document.getElementById('messages');

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
          if (!delta) continue;
          if (!contentNode) {
            assistantEl.textContent = '';
            contentNode = document.createElement('div');
            assistantEl.appendChild(contentNode);
          }
          if (delta.reasoning_content) {
            if (!reasoningNode) {
              reasoningNode = document.createElement('div');
              reasoningNode.className = 'msg-reasoning';
              assistantEl.insertBefore(reasoningNode, contentNode);
            }
            reasoningNode.textContent += delta.reasoning_content;
          }
          if (delta.content) {
            contentText += delta.content;
            contentNode.textContent = contentText;
          }
          box.scrollTop = box.scrollHeight;
        } catch (_) {}
      }
    }

    if (contentText) {
      chatHistory.push({ role: 'assistant', content: contentText });
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (assistantEl.textContent === '思考中…') assistantEl.textContent = '（已停止生成）';
    } else {
      assistantEl.className = 'msg error';
      assistantEl.textContent = err.message || '请求失败';
    }
  } finally {
    activeAbort = null;
    syncSendBtn();
  }
}
