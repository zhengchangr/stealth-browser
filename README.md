<div align="center">

<img src="assets/icon.png" width="120" alt="StealthBrowser 图标"/>

# StealthBrowser v2.0（Chromium 162 原生内核版）

基于开源 **Chromium 162.0.8243.0** 从源码原生编译的 macOS 隐私防检测浏览器：  
**熟悉的 Chrome 速度与扩展生态，Blink C++ 内核级的隐私防检测保护，以及内置 DeepSeek AI 原生侧边栏。**

[⬇️ 下载最新正式版（v2.0.0 · Apple Silicon DMG）](https://github.com/zhengchangr/stealth-browser/releases/latest) · [📖 内核与编译文档](readme/README.md)

</div>

---

## 核心特性

- **Blink C++ 内核级防检测**：将核心防检测能力直接编译进 Chromium 162 的 C++ 内核层（而非 JS 注入），100% 原生 V8/Blink `[native code]` 函数签名，跨 `iframe` 完全一致：
  - **切标签页 / 最小化无感知**：`document.visibilityState` 始终返回 `visible`，后台不降频
  - **切应用 / 窗口失焦无感知**：`document.hasFocus()` 始终返回 `true`，不派发 `blur` 事件
  - **分屏 / 窗口缩放无感知**：`LocalDOMWindow` & `Screen` 返回伪装分辨率，C++ 层拦截 `resize`
  - **内置隐私开关**：在「设置 → 隐私和安全 → 安全 → StealthBrowser 内核防检测保护」中逐项控制，无需安装扩展，自动豁免 `chrome://` 与开发者工具页面
- **完整 Chrome 生态与媒体解码**：与最新版 Chrome 同步网页引擎，开启 `proprietary_codecs`（原生支持 H.264 / AAC 视频解码），支持直接从 Chrome 网上应用店安装扩展。
- **DeepSeek AI 原生侧边栏（`⌘⇧A`）**：集成 Chrome 原生右侧 Side Panel，静默读取当前网页上下文并支持框选识别；展开侧边栏时因内核拦截 `resize`，左侧网页完全无感知。
- **远程配置与节日彩蛋（[remote-config.json](remote-config.json)）**：
  - 支持 Chrome 原生全局顶部提示栏（`GlobalConfirmInfoBar`）远程公告与定时上下线
  - 支持新标签页搜索框样式远程换肤、Doodle 替换及内置 7 套轻量节日特效（`spring` 春节灯笼金箔、`fireworks` 礼花、`lantern` 元宵孔明灯、`midautumn` 中秋明月桂花、`petal` 落英花瓣、`snow`、`confetti`）
- **原生自动检查更新**：在「设置 → 关于 StealthBrowser」（`chrome://settings/help`）自动检查 GitHub Releases 最新版本。

---

## 安装与升级

### 全新安装
1. 前往 [Releases](https://github.com/zhengchangr/stealth-browser/releases/latest) 下载 `StealthBrowser-2.0.0-arm64.dmg`
2. 双击打开镜像，将 `StealthBrowser.app` 拖入「应用程序」文件夹
3. 首次打开若 macOS 提示“无法验证开发者”，在终端执行一次：
   ```bash
   xattr -cr /Applications/StealthBrowser.app
   ```

### 从旧版 v1.x（Electron 版）升级
- v2.0 已从 Electron 全面重构为 **Chromium 162 原生编译版**，旧版 v1.x 无法通过软件内直接更新，请直接下载 `StealthBrowser-2.0.0-arm64.dmg` 拖入「应用程序」覆盖安装。
- 升级到 v2.0 之后，后续新版本均可直接在「设置 → 关于 StealthBrowser」内检查更新。

---

## v2.0（Chromium 162）vs v1.x（Electron）

| 能力维度 | v1.x（Electron + JS 注入） | v2.0（Chromium 162 C++ 原生版） |
| --- | --- | --- |
| 切屏 / 最小化 / 失焦 | JS 重写原型与事件包装 | Blink C++ 原生返回 `visible` / `hasFocus()=true` 且不派发事件 |
| 分屏 / 窗口缩放 | JS 重写 `innerWidth` / `screen` | `LocalDOMWindow` & `Screen` C++ 直接返回伪装分辨率，拦截 `resize` |
| 原型链 / `toString()` 反检测 | 依赖 `WeakMap` 伪装 | 100% 原生 V8/Blink C++ 函数签名，跨 `iframe` 完全一致 |
| 视频解码与扩展生态 | 受限于 Electron | 开启 `proprietary_codecs`（H.264/AAC），完整兼容 Chrome 商店扩展 |
| AI 助手与更新机制 | 自定义侧边栏 / 手动下载 | 原生 Side Panel（`⌘⇧A`）+ `chrome://settings/help` 联网检查更新 |

---

## 更多文档

- [Chromium 内核版文档中心](readme/README.md)
- [内核防检测补丁与 `--stealth-*` 启动参数](readme/kernel-patches.md)
- [macOS Apple Silicon 源码编译与打包指南](readme/build-guide.md)

## 开源许可

本项目基于 [MIT + NO CLAUDE (MITNC-1.0)](LICENSE) 开源。
