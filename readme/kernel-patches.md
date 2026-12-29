# Blink / Chromium C++ 内核防检测说明

本项目的内核补丁保存在 [../chromium-patches/stealth-chromium.patch](../chromium-patches/stealth-chromium.patch)，所有改动均在 Chromium 162.0.8243.0 源码树中完成。

## 1. 作用域保护

统一配置头文件 `third_party/blink/renderer/core/frame/stealth_config.h` 通过 `url.ProtocolIsInHttpFamily()` 限制伪装仅作用于普通网页（`http://` 与 `https://`）：
- `chrome://settings`、`chrome://extensions`、`chrome://newtab`、`devtools://` 及内置扩展页面全部自动豁免，确保浏览器自身界面正常渲染。

## 2. 核心 C++ 补丁清单

| 源码路径 | 拦截 / 修改内容 |
| --- | --- |
| `third_party/blink/renderer/core/frame/stealth_config.h` | 统一内核开关、HTTP(S) 作用域判断与伪装宽高读取 |
| `third_party/blink/renderer/core/dom/document.cc` | `visibilityState()` 恒返 `visible`、`hidden()` 恒返 `false`、`DidChangeVisibilityState()` 静默拦截、`hasFocus()` 恒返 `true`、`EnqueueResizeEvent()` 拦截 `resize` |
| `third_party/blink/renderer/core/page/focus_controller.cc` | 按总模式与窗口焦点单项开关决定是否模拟焦点；关闭时不抑制 `blur`/`focus` 等原生事件 |
| `third_party/blink/renderer/core/frame/local_dom_window.cc` | `innerWidth/Height`、`outerWidth/Height` 返回伪装分辨率（默认 `1920×1080`），`screenX/Y` 返回 `0` |
| `third_party/blink/renderer/core/frame/screen.cc` | `width/height/availWidth/availHeight` 返回伪装分辨率，`availLeft/availTop` 返回 `0` |
| `third_party/blink/renderer/core/frame/navigator.cc` | `webdriver()` 恒返 `false` |
| `third_party/blink/renderer/core/execution_context/navigator_base.cc` | 主世界和 Worker 均按渲染偏好读取总模式与硬件开关；开启时 `hardwareConcurrency()` 返回 `8`、`deviceMemory()` 返回 `8.0f` |
| `third_party/blink/renderer/core/fullscreen/fullscreen.cc`、`document_fullscreen.cc`、`element_fullscreen.cc` | 防检测模式下使用虚拟全屏：拦截 `requestFullscreen`/`exitFullscreen`，`fullscreenElement`、`fullscreen`、`webkitIsFullScreen` 等读取虚拟状态，`matchMedia('(display-mode: fullscreen)')` 返回 `true`，并屏蔽主世界的原生 fullscreen 事件 |
| `third_party/blink/renderer/core/dom/events/event_target.cc` | 开启对应开关时跳过网页主世界对 `copy`/`cut`/`paste`/`selectstart`、右键相关事件和受保护键盘事件的监听，保留浏览器自身默认行为 |
| `third_party/blink/renderer/core/dom/node.cc`、`editing_strategy.cc`、`layout_object.cc` | 在复制解锁开启时忽略网页的 `user-select: none` 对文本选择和复制的限制 |
| `chrome/browser/ui/views/frame/browser_view.cc`、`components/remote_cocoa/app_shim/native_widget_ns_window_bridge.mm` | 防截屏/防录屏：调用 Chromium 自带的 `SetAllowScreenshots(false)` 排除窗口捕获；在 macOS 原生窗口创建完成、显示/激活后以及延迟任务中重新应用，修复启动时设置早于窗口创建导致不生效的问题 |
| `content/browser/renderer_host/render_process_host_impl.cc` | 将所有 `--stealth-*` 命令行开关透传至全部渲染进程（含跨站 OOPIF） |
| `chrome/browser/contextual_tasks/stealth_deepseek_handler.cc` | DeepSeek 侧边栏请求改由浏览器进程 `SimpleURLLoader` 发起并流式回传 SSE；框选搜索复用同一链路 |
| `chrome/browser/glic/browser_ui/glic_button_controller.cc` | 强制显示原生 Glic 工具栏入口，不再受 Google 账号 Glic 资格与固定偏好限制 |
| `chrome/browser/glic/browser_ui/glic_split_button_controller.cc` | 点击原生「问问 DeepSeek」入口时打开/关闭内置 DeepSeek 侧边栏，不再调用 Google Glic |
| `chrome/app/glic_strings.grdp` 等字符串资源 | 原生「Ask Gemini」入口文案改为「Ask DeepSeek」，并同步打包的中文翻译 |
| `chrome/browser/ui/webui/help/version_updater_mac.mm` | 将原生「关于」页更新检查重定向至 GitHub Releases API，移除 Google Updater 调用 |

## 3. 模式与开关

内核防护的入口在 `chrome://settings/security` 现有的「StealthBrowser 内核防检测保护」区域，不依赖扩展：

- **防检测模式**总开关，偏好项 `stealth.enabled`，**默认关闭 = 正常访问**。关闭时，下面所有单项开关都不生效，浏览器按原生 Chromium 行为处理焦点、切屏、窗口尺寸、自动化标志、硬件信息、复制/右键/快捷键和窗口截屏捕获。
- **单项开关**仅在总模式开启后生效：
  - `stealth.tab_visibility`：切标签页、最小化时不被发现；
  - `stealth.window_focus`：切到其他应用时不被发现；
  - `stealth.window_resize`：调整窗口大小时不被发现（伪装为 `1920×1080`）；
  - `stealth.hide_webdriver`：隐藏自动化标志；
  - `stealth.hardware_spoof`：统一设备信息（8 核 / 8 GB）；
  - `stealth.clipboard_unlock`：解除网页复制与选择限制；
  - `stealth.context_menu_unlock`：解除网页右键菜单限制；
  - `stealth.shortcut_shield`：屏蔽网页对受保护快捷键的感知；
  - `stealth.fullscreen`：退出全屏时不被发现（虚拟全屏状态）；
  - `stealth.always_fullscreen`：始终报告为全屏（仅在上一项开启时生效）；
  - `stealth.content_protection`：防截屏/防录屏保护（默认关闭）。
- 除 `stealth.content_protection`、`stealth.always_fullscreen` 默认关闭外，其余单项保存用户选择、默认开启；但总模式关闭时一律不生效。
- 开启「防检测模式」前，设置页会弹出内置的使用须知与免责声明；取消后保持正常模式。
- 防截屏/防录屏复用 Chromium 自带的窗口捕获排除能力（macOS 上为 `CGSWindowCaptureExcludeShape`），实际效果取决于系统版本与截屏 API。
- 全屏伪装与旧版一致，使用虚拟全屏状态：开启后网页的 `requestFullscreen`/`exitFullscreen` 不驱动真实原生全屏，而是更新虚拟状态并派发 `fullscreenchange`；网页只能看到自己主动退出，用户退出真实全屏不会让网页收到退出事件。

## 4. 命令行启动开关

以下开关仍然可用，用于强制关闭对应单项或调整伪装尺寸；它们不会绕过总模式：

| 参数 | 说明 |
| --- | --- |
| `--stealth-width=<像素>` | 自定义伪装宽度（默认 `1920`） |
| `--stealth-height=<像素>` | 自定义伪装高度（默认 `1080`） |
| `--stealth-disable-visibility` | 关闭切标签页 / 最小化可见性伪装 |
| `--stealth-disable-focus` | 关闭窗口焦点模拟与 `hasFocus()` 伪装 |
| `--stealth-disable-resize` | 关闭窗口与屏幕尺寸伪装及 `resize` 拦截 |
| `--stealth-allow-webdriver` | 恢复原生 `navigator.webdriver` 行为 |
| `--stealth-disable-hardware-spoof` | 关闭 CPU 核心数与内存泛化 |

示例（以 `1440×900` 分辨率启动）：
```bash
open -a StealthBrowser --args --stealth-width=1440 --stealth-height=900
```
