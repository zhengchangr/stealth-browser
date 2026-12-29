# StealthBrowser（Chromium 内核版）文档中心

欢迎来到 **StealthBrowser v2.0（Chromium 162 原生编译版）** 文档目录。本版本基于开源 Chromium 162.0.8243.0 从源码编译，将核心防检测能力下沉至 Blink C++ 内核层，并内置 DeepSeek AI 原生侧边栏。

## 文档目录

- [内核防检测与启动参数（kernel-patches.md）](kernel-patches.md) — 详解 Blink C++ 内核补丁、反篡改优势与全部 `--stealth-*` 命令行开关
- [源码编译与打包指南（build-guide.md）](build-guide.md) — macOS Apple Silicon 外接硬盘编译流程、16 GB 内存优化配置、品牌图标与 GitHub 更新接入

---

## 快速使用

1. **安装应用**：将编译产物 `StealthBrowser.app` 拖入 macOS 的 `/Applications`（应用程序）文件夹即可脱离外接硬盘独立运行。
2. **首次启动（未公证时）**：若 macOS 提示“无法验证开发者”，在终端执行：
   ```bash
   xattr -cr /Applications/StealthBrowser.app
   ```
3. **内置功能**：
   - **正常访问 / 防检测双模式**：默认正常访问；在「设置 → 隐私和安全 → 安全 → StealthBrowser 内核防检测保护」中开启「防检测模式」前会显示使用须知与免责声明。防检测能力仅对常规 `http://` / `https://` 网页生效，自动豁免 `chrome://`、`chrome-extension://` 与开发者工具页面。
   - **内置隐私防护开关**：复制/选择解锁、右键菜单解锁、快捷键屏蔽、防截屏/防录屏保护与五项内核伪装均在同一安全设置区域逐项开关，不依赖扩展。
   - **DeepSeek AI 侧边栏**：按 `⌘⇧A` 呼出 Chrome 原生右侧 Side Panel，静默读取当前网页上下文；展开侧边栏时因 C++ 内核已拦截 `resize`，左侧网页无感知。
   - **检查更新**：打开「设置 → 关于 StealthBrowser」（`chrome://settings/help`），自动检查 GitHub Releases（`zhengchangr/stealth-browser`）最新版本。

---

## Chromium 内核版 vs 旧版 Electron 对比

| 能力维度 | v1.x（Electron + JS 注入） | v2.0（Chromium 162 C++ 内核编译版） |
| --- | --- | --- |
| 切屏 / 最小化 / 失焦 | JS 重写原型与事件包装 | Blink C++ 原生返回 `visible` / `hasFocus()=true` 且不派发事件 |
| 分屏 / 窗口缩放 | JS 重写 `innerWidth` / `screen` | `LocalDOMWindow` & `Screen` C++ 直接返回伪装分辨率，拦截 `resize` |
| 原型链 / `toString()` 反检测 | 依赖 `WeakMap` 伪装 | 100% 原生 V8/Blink C++ 函数签名，跨 `iframe` 完全一致 |
| 自动化与硬件指纹 | 主世界 JS 覆盖 | `Navigator` C++ 层隐藏 `webdriver`、泛化 8 核 / 8 GB |
| 视频解码与扩展生态 | 受限于 Electron | 开启 `proprietary_codecs`（H.264/AAC），完整兼容 Chrome 商店扩展与原生 Side Panel |
| 更新机制 | 手动下载 | 原生 `chrome://settings/help` 接入 GitHub Releases 检查 |
