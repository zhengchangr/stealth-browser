# macOS 源码编译与打包指南

本文档记录在 Apple Silicon（M 系列芯片、16 GB 内存）+ 外接 APFS 硬盘环境下编译 **StealthBrowser（Chromium 162 arm64）** 的完整配置与日常增量构建方法。

## 1. 环境要求

- **硬件**：Apple Silicon Mac（16 GB+ 内存）、外接 APFS 硬盘（建议预留 100 GB+ 可用空间，**卷名不可含空格**，本项目使用 `/Volumes/MyPassport`）
- **工具链**：Xcode + `MetalToolchain`（如提示缺少 `metal` 工具，执行 `xcodebuild -downloadComponent MetalToolchain`）、`depot_tools`

## 2. 16 GB 内存优化 `args.gn`

文件位置：`/Volumes/MyPassport/chromium/src/out/Release/args.gn`

```gn
target_cpu = "arm64"
is_debug = false
is_official_build = false
is_component_build = false
dcheck_always_on = false
symbol_level = 0
blink_symbol_level = 0
v8_symbol_level = 0
proprietary_codecs = true
ffmpeg_branding = "Chrome"
use_thin_lto = false
chrome_pgo_phase = 0
```

- 关闭调试符号（`symbol_level = 0`）与 ThinLTO（`use_thin_lto = false`），大幅降低链接阶段内存峰值，避免 16 GB 内存 OOM。
- 开启 `proprietary_codecs = true` 与 `ffmpeg_branding = "Chrome"`，支持 H.264 / AAC 等常见网页音视频解码。

## 3. 一键编译与增量构建

项目根目录提供了一键脚本 [../scripts/build-chromium.sh](../scripts/build-chromium.sh)：

```bash
bash scripts/build-chromium.sh
```

脚本会自动完成：
1. `gn gen out/Release` 生成 Ninja 构建文件
2. `caffeinate -i autoninja -C out/Release -j 8 chrome` 防休眠编译（首次全量约 1.5–2 小时；后续修改单个 C++ 文件的**增量编译仅需 1–2 分钟**）
3. 自动将最新 `chrome-extension/` 拷贝至 `StealthBrowser.app/Contents/Resources/stealth-extension`

> 提示：如果只修改了 `chrome-extension/` 里的扩展代码，无需重编 Chromium，直接覆盖 `.app/Contents/Resources/stealth-extension` 并在 `chrome://extensions` 点击刷新即可秒级生效。

## 4. 品牌、图标与更新入口定制

- **界面名称**：已同步替换 `chrome/app/theme/chromium/BRANDING`、`chromium_strings.grd`、`components_chromium_strings.grd` 及简体中文语言包 `*_zh-CN.xtb`。
- **全套图标**：由 `assets/icon.png` 生成 `app.icns`、`product_logo_*.png`、`Assets.xcassets` 并通过 `xcrun actool` 重编 `Assets.car`。
- **GitHub 更新**：`chrome://settings/help` 通过 `version_updater_mac.mm` 异步请求 `https://api.github.com/repos/zhengchangr/stealth-browser/releases/latest` 比对版本号并提示下载。
