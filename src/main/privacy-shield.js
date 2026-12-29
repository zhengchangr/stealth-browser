'use strict';

const { dialog } = require('electron');

// High-signal third-party tracker, analytics, ad-network, and telemetry domains
const TRACKER_DOMAINS = new Set([
  // Google
  'google-analytics.com',
  'ssl.google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'googlesyndication.com',
  'doubleclick.net',
  'googleadservices.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'analytics.google.com',
  // Meta / Facebook
  'connect.facebook.net',
  'pixel.facebook.com',
  'an.facebook.com',
  // Microsoft / LinkedIn / X
  'bat.bing.com',
  'clarity.ms',
  'px.ads.linkedin.com',
  'snap.licdn.com',
  'analytics.twitter.com',
  'static.ads-twitter.com',
  // TikTok / ByteDance
  'analytics.tiktok.com',
  'mon.byteoversea.com',
  'mcs.snssdk.com',
  'log.snssdk.com',
  'toblog.ctobsnssdk.com',
  // China Analytics & Ad Networks
  'hm.baidu.com',
  'pos.baidu.com',
  'cpro.baidu.com',
  'eclick.baidu.com',
  'zz.bdstatic.com',
  's4.cnzz.com',
  's9.cnzz.com',
  's11.cnzz.com',
  's13.cnzz.com',
  's19.cnzz.com',
  's23.cnzz.com',
  's95.cnzz.com',
  's96.cnzz.com',
  'z1.cnzz.com',
  'cnzz.com',
  'umeng.com',
  'alog.umeng.com',
  'sensorsdata.cn',
  'growingio.com',
  'giocdn.com',
  'gio.ren',
  '51.la',
  'js.users.51.la',
  'pingjs.qq.com',
  'tajs.qq.com',
  'beacon.qq.com',
  'trace.qq.com',
  'gdt.qq.com',
  'log.mmstat.com',
  'gm.mmstat.com',
  'fourier.taobao.com',
  'retcode.alicdn.com',
  'data.bilibili.com',
  'cm.bilibili.com',
  // Product Analytics & Session Replay
  'mixpanel.com',
  'api.mixpanel.com',
  'cdn.mxpnl.com',
  'amplitude.com',
  'api.amplitude.com',
  'api2.amplitude.com',
  'segment.io',
  'api.segment.io',
  'cdn.segment.com',
  'hotjar.com',
  'static.hotjar.com',
  'vars.hotjar.com',
  'fullstory.com',
  'rs.fullstory.com',
  'mouseflow.com',
  'crazyegg.com',
  'heap.io',
  'heapanalytics.com',
  'posthog.com',
  'app.posthog.com',
  'plausible.io',
  'matomo.cloud',
  'logrocket.io',
  'cdn.lr-ingest.io',
  'bugsnag.com',
  'notify.bugsnag.com',
  'datadoghq.com',
  'browser-intake-datadoghq.com',
  'newrelic.com',
  'bam.nr-data.net',
  'js-agent.newrelic.com',
  // AdTech & DMP
  'scorecardresearch.com',
  'sb.scorecardresearch.com',
  'quantserve.com',
  'pixel.quantserve.com',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'adroll.com',
  'adsrvr.org',
  'adnxs.com',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'casalemedia.com',
  'demdex.net',
  'omtrdc.net',
  '2o7.net',
  'bluekai.com',
  'krxd.net',
  'exelator.com',
  'rlcdn.com',
  'tapad.com',
  'branch.io',
  'app.link',
  'adjust.com',
  'appsflyer.com',
  'chartbeat.com',
  'chartbeat.net',
  'parsely.com',
  'pixel.wp.com',
  'stats.wp.com',
  'mc.yandex.ru'
]);

// Common URL tracking parameters to strip on mainFrame navigation
const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'utm_reader',
  'utm_name',
  'utm_cid',
  'fbclid',
  'fb_action_ids',
  'fb_action_types',
  'fb_source',
  'gclid',
  'gclsrc',
  'gbraid',
  'wbraid',
  'dclid',
  'msclkid',
  'yclid',
  'twclid',
  'ttclid',
  'igshid',
  'igsh',
  'mc_cid',
  'mc_eid',
  'oly_enc_id',
  'oly_anon_id',
  'vero_id',
  'mkt_tok',
  '_hsenc',
  '_hsmi',
  'hsCtaTracking',
  'spm',
  'spm_id_from',
  'from_spmid',
  'vd_source',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'share_times',
  'bbid',
  'ref_src',
  'ref_url',
  'trk',
  'trkEmail',
  'sc_cid',
  'wickedid',
  '_openstat'
]);

const AUTO_DENY_PERMISSIONS = new Set([
  'notifications',
  'midi',
  'midiSysex',
  'pointerLock',
  'openExternal',
  'mediaKeySystem',
  'idle-detection',
  'sensors',
  'clipboard-read',
  'hid',
  'serial',
  'usb',
  'window-management',
  'local-fonts',
  'speaker-selection',
  'storage-access',
  'top-level-storage-access'
]);

const PROMPT_PERMISSIONS = new Set(['media', 'geolocation', 'display-capture']);

const PERMISSION_LABELS = {
  media: '摄像头 / 麦克风',
  geolocation: '地理位置信息',
  'display-capture': '屏幕录制与共享'
};

// Simple eTLD+1 extraction (handles common 2-level ccTLDs like .co.uk, .com.cn)
const MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.hk',
  'com.tw',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.au',
  'com.br',
  'co.kr',
  'com.sg'
]);

function getRegistrableDomain(hostname) {
  if (!hostname) return '';
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host === 'localhost' || host.includes(':')) {
    return host;
  }
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function isLocalOrPrivateHost(hostname) {
  if (!hostname) return true;
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
  if (h.endsWith('.local') || h.endsWith('.localhost') || h.endsWith('.internal')) return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function isTrackerHost(hostname) {
  if (!hostname) return false;
  const host = hostname.toLowerCase();
  if (TRACKER_DOMAINS.has(host)) return true;
  const parts = host.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const candidate = parts.slice(i).join('.');
    if (TRACKER_DOMAINS.has(candidate)) return true;
  }
  return false;
}

function stripTrackingParamsFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { changed: false, url: rawUrl, count: 0 };
    }
    let removed = 0;
    const keys = Array.from(parsed.searchParams.keys());
    for (const k of keys) {
      const lower = k.toLowerCase();
      if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) {
        parsed.searchParams.delete(k);
        removed++;
      }
    }
    if (removed > 0) {
      return { changed: true, url: parsed.toString(), count: removed };
    }
  } catch (_) {}
  return { changed: false, url: rawUrl, count: 0 };
}

class PrivacyShield {
  constructor(getConfig, onStatsChange, getMainWindow) {
    this.getConfig = getConfig;
    this.onStatsChange = onStatsChange || (() => {});
    this.getMainWindow = getMainWindow || (() => null);
    this.attachedSessions = new WeakSet();
    this.httpsFallbackHosts = new Set(); // Hosts that failed HTTPS upgrade this session
    this.permissionDecisions = new Map(); // `${origin}::${permission}` -> boolean
    this.globalStats = {
      trackersBlocked: 0,
      paramsStripped: 0,
      cookiesBlocked: 0,
      httpsUpgraded: 0,
      permissionsBlocked: 0
    };
    this.tabStats = new Map(); // webContentsId -> { trackersBlocked, paramsStripped, cookiesBlocked, httpsUpgraded, permissionsBlocked }
    this._notifyTimer = null;
  }

  _ensureTabStats(wcId) {
    if (!wcId) return null;
    let st = this.tabStats.get(wcId);
    if (!st) {
      st = {
        trackersBlocked: 0,
        paramsStripped: 0,
        cookiesBlocked: 0,
        httpsUpgraded: 0,
        permissionsBlocked: 0
      };
      this.tabStats.set(wcId, st);
    }
    return st;
  }

  _bump(wcId, key, delta = 1) {
    this.globalStats[key] = (this.globalStats[key] || 0) + delta;
    if (wcId) {
      const st = this._ensureTabStats(wcId);
      st[key] = (st[key] || 0) + delta;
    }
    if (!this._notifyTimer) {
      this._notifyTimer = setTimeout(() => {
        this._notifyTimer = null;
        this.onStatsChange();
      }, 180);
    }
  }

  resetTabStats(wcId) {
    if (!wcId) return;
    this.tabStats.set(wcId, {
      trackersBlocked: 0,
      paramsStripped: 0,
      cookiesBlocked: 0,
      httpsUpgraded: 0,
      permissionsBlocked: 0
    });
  }

  deleteTabStats(wcId) {
    if (wcId) this.tabStats.delete(wcId);
  }

  resetAll() {
    this.globalStats = {
      trackersBlocked: 0,
      paramsStripped: 0,
      cookiesBlocked: 0,
      httpsUpgraded: 0,
      permissionsBlocked: 0
    };
    this.tabStats.clear();
    this.httpsFallbackHosts.clear();
    this.permissionDecisions.clear();
  }

  getGlobalStats() {
    return { ...this.globalStats };
  }

  getTabStats(wcId) {
    const st = wcId ? this.tabStats.get(wcId) : null;
    if (!st) {
      return {
        trackersBlocked: 0,
        paramsStripped: 0,
        cookiesBlocked: 0,
        httpsUpgraded: 0,
        permissionsBlocked: 0
      };
    }
    return { ...st };
  }

  allowHttpFallback(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.hostname) this.httpsFallbackHosts.add(u.hostname.toLowerCase());
    } catch (_) {}
  }

  attachToSession(ses) {
    if (!ses || this.attachedSessions.has(ses)) return;
    this.attachedSessions.add(ses);

    // 1. Request interception: Tracker blocking, URL tracking param stripping, HTTPS-Only upgrade
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const cfg = this.getConfig();
      const url = details.url || '';
      const wcId = details.webContentsId || null;
      const resourceType = details.resourceType || '';

      let parsedUrl = null;
      try {
        parsedUrl = new URL(url);
      } catch (_) {
        callback({});
        return;
      }

      const targetHost = parsedUrl.hostname.toLowerCase();
      let initiatorHost = '';
      const rawInit = details.initiator || details.referrer || '';
      if (rawInit && /^https?:\/\//i.test(rawInit)) {
        try {
          initiatorHost = new URL(rawInit).hostname.toLowerCase();
        } catch (_) {}
      }

      const isThirdParty =
        resourceType !== 'mainFrame' &&
        initiatorHost &&
        getRegistrableDomain(targetHost) !== getRegistrableDomain(initiatorHost);

      // 1a. Block third-party trackers & analytics
      if (cfg.blockTrackers && isThirdParty && isTrackerHost(targetHost)) {
        this._bump(wcId, 'trackersBlocked', 1);
        callback({ cancel: true });
        return;
      }

      // 1b. Block <a ping> / beacon pings to third parties
      if (cfg.blockTrackers && resourceType === 'ping' && isThirdParty) {
        this._bump(wcId, 'trackersBlocked', 1);
        callback({ cancel: true });
        return;
      }

      // 1c. Main-frame navigation: HTTPS-Only upgrade + URL tracking parameter stripping
      if (resourceType === 'mainFrame') {
        let nextUrl = url;
        let redirected = false;

        if (
          cfg.httpsOnly &&
          parsedUrl.protocol === 'http:' &&
          !isLocalOrPrivateHost(targetHost) &&
          !this.httpsFallbackHosts.has(targetHost)
        ) {
          parsedUrl.protocol = 'https:';
          nextUrl = parsedUrl.toString();
          redirected = true;
          this._bump(wcId, 'httpsUpgraded', 1);
        }

        if (cfg.stripTrackingParams) {
          const stripped = stripTrackingParamsFromUrl(nextUrl);
          if (stripped.changed) {
            nextUrl = stripped.url;
            redirected = true;
            this._bump(wcId, 'paramsStripped', stripped.count);
          }
        }

        if (redirected && nextUrl !== url) {
          callback({ redirectURL: nextUrl });
          return;
        }
      }

      callback({});
    });

    // 2. Outgoing header hardening: Referer trimming, GPC/DNT, Client Hints alignment, 3P Cookie blocking
    ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const cfg = this.getConfig();
      const headers = { ...details.requestHeaders };
      const wcId = details.webContentsId || null;

      let targetDomain = '';
      try {
        targetDomain = getRegistrableDomain(new URL(details.url).hostname);
      } catch (_) {}

      let initiatorOrigin = '';
      let initiatorDomain = '';
      const rawInit = details.initiator || headers.Referer || headers.referer || '';
      if (rawInit && /^https?:\/\//i.test(rawInit)) {
        try {
          const initUrl = new URL(rawInit);
          initiatorOrigin = initUrl.origin;
          initiatorDomain = getRegistrableDomain(initUrl.hostname);
        } catch (_) {}
      }

      const isThirdParty =
        details.resourceType !== 'mainFrame' &&
        Boolean(initiatorDomain) &&
        Boolean(targetDomain) &&
        targetDomain !== initiatorDomain;

      // Global Privacy Control & DNT
      if (cfg.stripReferer) {
        headers['Sec-GPC'] = '1';
        headers['DNT'] = '1';
      }

      // Trim cross-site Referer to origin only
      if (cfg.stripReferer && isThirdParty) {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'referer') {
            if (initiatorOrigin) {
              headers[k] = initiatorOrigin + '/';
            } else {
              delete headers[k];
            }
          }
        }
      }

      // Block outgoing 3rd-party cookies
      if (cfg.blockThirdPartyCookies && isThirdParty) {
        let removedCookie = false;
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'cookie') {
            delete headers[k];
            removedCookie = true;
          }
        }
        if (removedCookie) {
          this._bump(wcId, 'cookiesBlocked', 1);
        }
      }

      // Align Client Hints with spoofed Chrome macOS UA (dynamically matched to engine major)
      if (cfg.hideWebdriver || cfg.antiFingerprint) {
        const major = String(cfg.chromeMajor || '134');
        for (const k of Object.keys(headers)) {
          const lower = k.toLowerCase();
          if (lower === 'sec-ch-ua') {
            headers[k] = `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not.A/Brand";v="99"`;
          } else if (lower === 'sec-ch-ua-platform') {
            headers[k] = '"macOS"';
          } else if (lower === 'sec-ch-ua-mobile') {
            headers[k] = '?0';
          }
        }
      }

      callback({ requestHeaders: headers });
    });

    // 3. Incoming header hardening: Block 3rd-party Set-Cookie
    ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const cfg = this.getConfig();
      if (!cfg.blockThirdPartyCookies || details.resourceType === 'mainFrame') {
        callback({});
        return;
      }

      let targetDomain = '';
      let initiatorDomain = '';
      try {
        targetDomain = getRegistrableDomain(new URL(details.url).hostname);
        const rawInit = details.initiator || details.referrer || '';
        if (rawInit && /^https?:\/\//i.test(rawInit)) {
          initiatorDomain = getRegistrableDomain(new URL(rawInit).hostname);
        }
      } catch (_) {}

      const isThirdParty = Boolean(initiatorDomain) && Boolean(targetDomain) && targetDomain !== initiatorDomain;
      if (!isThirdParty || !details.responseHeaders) {
        callback({});
        return;
      }

      const responseHeaders = { ...details.responseHeaders };
      let stripped = false;
      for (const k of Object.keys(responseHeaders)) {
        if (k.toLowerCase() === 'set-cookie') {
          delete responseHeaders[k];
          stripped = true;
        }
      }

      if (stripped) {
        this._bump(details.webContentsId || null, 'cookiesBlocked', 1);
        callback({ responseHeaders });
        return;
      }
      callback({});
    });

    // 4. Strict Permission Minimization
    ses.setPermissionCheckHandler((webContents, permission) => {
      const cfg = this.getConfig();
      if (!cfg.strictPermissions) return true;
      if (permission === 'fullscreen' || permission === 'clipboard-sanitized-write') return true;
      if (AUTO_DENY_PERMISSIONS.has(permission)) return false;
      return false;
    });

    ses.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
      const cfg = this.getConfig();
      const wcId = webContents && !webContents.isDestroyed() ? webContents.id : null;

      if (!cfg.strictPermissions) {
        callback(true);
        return;
      }

      if (permission === 'fullscreen' || permission === 'clipboard-sanitized-write') {
        callback(true);
        return;
      }

      if (AUTO_DENY_PERMISSIONS.has(permission)) {
        this._bump(wcId, 'permissionsBlocked', 1);
        callback(false);
        return;
      }

      if (PROMPT_PERMISSIONS.has(permission)) {
        let origin = details && details.requestingUrl ? details.requestingUrl : '';
        try {
          origin = new URL(origin).origin;
        } catch (_) {}
        const cacheKey = `${origin}::${permission}`;
        if (this.permissionDecisions.has(cacheKey)) {
          const allowed = this.permissionDecisions.get(cacheKey);
          if (!allowed) this._bump(wcId, 'permissionsBlocked', 1);
          callback(allowed);
          return;
        }

        const win = this.getMainWindow();
        const label = PERMISSION_LABELS[permission] || permission;
        try {
          const res = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
            type: 'question',
            buttons: ['拒绝', '仅本次会话允许'],
            defaultId: 0,
            cancelId: 0,
            title: '隐私权限请求',
            message: `网站 ${origin || '未知站点'} 请求访问「${label}」`,
            detail: '默认拒绝高敏感权限以保护您的隐私。'
          });
          const allowed = res.response === 1;
          this.permissionDecisions.set(cacheKey, allowed);
          if (!allowed) this._bump(wcId, 'permissionsBlocked', 1);
          callback(allowed);
        } catch (_) {
          this._bump(wcId, 'permissionsBlocked', 1);
          callback(false);
        }
        return;
      }

      this._bump(wcId, 'permissionsBlocked', 1);
      callback(false);
    });
  }
}

module.exports = {
  PrivacyShield,
  isTrackerHost,
  stripTrackingParamsFromUrl,
  getRegistrableDomain,
  isLocalOrPrivateHost
};
