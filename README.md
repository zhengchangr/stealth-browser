<div align="center">

<img src="assets/icon.png" width="120" alt="StealthBrowser 图标"/>

# 隐私浏览器（StealthBrowser）

一个极简的 macOS 隐私防检测桌面浏览器：网页无法检测切标签页、最小化、切应用失焦、分屏缩放、退出全屏，以及右键、剪贴板和快捷键操作。

[⬇️ 下载正式版](https://github.com/zhengchangr/stealth-browser/releases)

</div>

## 功能

- **切标签页 / 最小化无感知**：网页始终读取到页面可见，且后台与最小化时定时器、帧率不降频
- **切应用 / 窗口失焦无感知**：切到其他软件、点桌面或鼠标移出窗口，网页始终认为处于聚焦状态
- **退出全屏无感知**：内置虚拟全屏状态，退出全屏不会触发网页的全屏退出检测；支持强制始终报告为全屏
- **分屏 / 窗口缩放无感知**：固定伪装窗口尺寸与屏幕坐标（支持预设与自定义分辨率），拖动窗口或分屏不触发 `resize`
- **右键 / 剪贴板 / 快捷键无感知**：网页拦截不到右键、`⌘C/⌘V/⌘X/⌘A` 及常见组合键，同时保留系统原生右键菜单与复制粘贴
- **实时控制面板**：点击右上角「隐私防护」可单项开关、修改伪装分辨率，无需刷新立即生效
- **内置诊断页与极简首页**：默认启动极简搜索页，随时可进入 `stealth://test` 实时验证各项防护是否生效
- **默认无痕模式**：纯内存会话，关闭浏览器自动清空 Cookie、缓存与本地存储

## 系统要求

- macOS 12 或更高（Apple Silicon）
- Node.js 18+（仅源码构建时需要）

## 构建

```bash
npm install
npm run build:mac
```

产物为 `dist/StealthBrowser.app`，拖入“应用程序”文件夹即可使用。本地开发调试可直接运行 `npm start`。

## 使用

1. 从 [Releases](https://github.com/zhengchangr/stealth-browser/releases) 下载 `StealthBrowser-macOS-arm64.zip`，解压得到 `StealthBrowser.app`
2. 首次打开若 macOS 提示“无法验证开发者”，在「系统设置 → 隐私与安全性」中点击“仍要打开”，或在终端执行：
   ```bash
   xattr -cr /Applications/StealthBrowser.app
   ```
3. 打开后默认进入极简搜索首页，地址栏可直接输入网址或关键词搜索
4. 点击右上角「隐私防护」展开控制面板，可按需开关各项防检测策略、切换伪装分辨率，或点击「立即清除痕迹」
5. 点击工具栏「检测页」或访问 `stealth://test`，可直接实测切屏、缩放、右键、复制粘贴、全屏退出是否被网页捕获

## 注意事项

- 浏览器默认采用纯内存无痕会话，退出软件后登录状态、Cookie 和历史记录都会自动清空
- 开启「快捷键防检测」后，`⌘/Ctrl/Alt` 组合键、`Esc` 和 `F1–F12` 不会传递给网页；浏览器自身快捷键（`⌘T` 新标签、`⌘W` 关闭、`⌘R` 刷新、`⌘L` 地址栏、`⌘C/V/X/A` 复制粘贴全选）仍正常可用
- 如需对比防护开启与关闭的效果，可在控制面板点击「全部暂停（对照测试）」

## 原理

- **提前注入主世界**：通过 Chromium DevTools Protocol 的 `Page.addScriptToEvaluateOnNewDocument` 在页面任意脚本执行之前注入防护脚本，覆盖主页面与所有 `iframe`
- **焦点与可见性伪装**：重写 `Document.prototype` 的 `visibilityState`、`hidden`、`hasFocus()` 及事件监听包装，并配合 Chromium 启动参数关闭后台降频与窗口遮挡检测（`CalculateNativeWinOcclusion`）
- **尺寸与全屏伪装**：重写 `window`、`screen`、`visualViewport`、`matchMedia` 与 `ResizeObserver`（仅过滤根元素），并维护独立的虚拟全屏状态
- **原生输入与右键**：在 Electron 主进程通过 `before-input-event` 和原生 `context-menu` 静默接管剪贴板快捷键与右键菜单，避免事件泄漏给页面脚本
- **防反篡改检查**：通过 `WeakMap` 伪装 `Function.prototype.toString`，使重写后的 API 仍返回 `[native code]`，并隐藏 `navigator.webdriver` 与 `Electron` UA 标识

## 技术栈

Electron（Chromium `WebContentsView`）+ CDP + 原生 HTML / CSS / JavaScript，无前端框架依赖。

## 开源许可

本项目使用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)。
