# StealthBrowser

A minimalist, privacy-first macOS desktop browser built on Electron (Chromium) that prevents websites from tracking tab switches, window focus changes, resizing/split-screen, fullscreen exits, right-clicks, clipboard actions, and keyboard shortcuts.

## Features

- **Tab Switch & Minimize Protection**: Locks `document.visibilityState` (`visible`) and `document.hidden` (`false`), blocks `visibilitychange` / `pagehide` / `freeze` events, and disables Chromium background timer/rAF throttling.
- **App Switch & Window Blur Protection**: Locks `document.hasFocus()` to `true` and blocks window/document `blur`, `focus`, and window-exit `mouseleave` events while preserving normal form input focus.
- **Fullscreen Exit Protection**: Virtual fullscreen state so exiting fullscreen does not emit `fullscreenchange` or clear `document.fullscreenElement`.
- **Split-Screen & Resize Protection**: Spoofs `innerWidth/Height`, `outerWidth/Height`, `screen`, `visualViewport`, and `screenX/Y` (customizable resolution presets), and blocks `window.resize`, root `ResizeObserver`, and viewport `matchMedia` change events.
- **Right-Click / Clipboard / Shortcuts Protection**: Swallows page-level `contextmenu`, `copy`/`cut`/`paste`/`selectstart`, and modifier shortcuts (`⌘`/`Ctrl`/`Alt`/`Esc`/`F1-F12`), while providing native macOS context menus and engine-level copy/paste.
- **Minimalist Home Page & Built-in Diagnostics**: Clean dark search homepage (`stealth://home`), live diagnostic console (`stealth://test`), real-time Privacy Control Panel, and default in-memory incognito session.

## Download

Download the pre-built macOS (Apple Silicon) `.zip` from the [Releases](https://github.com/zhengchangr/stealth-browser/releases) page, unzip, and open `StealthBrowser.app`.

## Development & Build

```bash
npm install
npm start
```

Build standalone macOS `.app` bundle:

```bash
npm run build:mac
```

The built application will be output to `dist/StealthBrowser.app`.
