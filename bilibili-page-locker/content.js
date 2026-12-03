// ============================================================================
// B站页面锁定 · content script
// 运行时机：document_start
// 设计原则：状态不确定时"宁可不锁"，绝不把用户锁在外面
// ============================================================================
(function () {
  'use strict';

  const LOCK_CLASS = '__bpl-lock';
  const HIDE_STYLE_ID = '__bpl_hide_style';
  const LOCK_UI_ID = '__bpl_lock_ui';
  const CACHE_KEY = '__bpl_enabled_v1'; // localStorage 同步缓存，避免首屏误判
  const SETTLE_TIMEOUT = 1500;          // 读不到开关时的兜底放行时间

  let isSpecialPage = false;
  let listenersBound = false;
  let currentPath = location.pathname;
  let currentSearch = location.search;
  let currentHost = location.hostname;

  /* ---------------------------- 遮罩基础 ---------------------------- */

  function rootEl() {
    return document.documentElement;
  }

  function ensureHideStyle() {
    const r = rootEl();
    if (!r || document.getElementById(HIDE_STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = HIDE_STYLE_ID;
    st.textContent =
      'html.' + LOCK_CLASS + '{background:#f9fafb!important;overflow:hidden!important}' +
      'html.' + LOCK_CLASS + ' body{visibility:hidden!important}';
    (document.head || r).appendChild(st);
  }

  function setMask(on) {
    const r = rootEl();
    if (!r) return;
    if (on) {
      ensureHideStyle();
      r.classList.add(LOCK_CLASS);
    } else {
      r.classList.remove(LOCK_CLASS);
    }
  }

  function isPageLocked() {
    return !!document.getElementById(LOCK_UI_ID);
  }

  /* ---------------------------- 开关状态 ---------------------------- */

  // 同步缓存：true / false / null（未知）
  function cachedEnabled() {
    try {
      const v = localStorage.getItem(CACHE_KEY);
      if (v === '1') return true;
      if (v === '0') return false;
    } catch (e) { /* 隐私模式可能禁用 localStorage */ }
    return null;
  }

  function cacheEnabled(on) {
    try { localStorage.setItem(CACHE_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  // 异步读开关：成功回调 true/false；读取失败或扩展上下文失效回调 null
  function readEnabled(done) {
    let called = false;
    function finish(v) {
      if (called) return;
      called = true;
      done(v);
    }
    try {
      chrome.storage.local.get({ enabled: true }, function (cfg) {
        let err = null;
        try { err = chrome.runtime.lastError; } catch (e) { err = e; }
        if (err || !cfg) return finish(null);
        finish(cfg.enabled !== false);
      });
    } catch (e) {
      // 扩展被更新/卸载后，旧的 content script 调 storage 会直接抛错
      finish(null);
    }
  }

  /* ---------------------------- 页面判定 ---------------------------- */

  function checkIfSpecialPage() {
    const hostname = location.hostname;
    const path = location.pathname;

    isSpecialPage = (
      path === '/' ||
      path === '/index.html' ||
      path === '/index.php' ||
      hostname === 'live.bilibili.com'
    );

    return isSpecialPage;
  }

  // 返回 true 表示"该锁定"
  function shouldLockCurrentPage() {
    const path = location.pathname;
    const search = location.search;
    const hostname = location.hostname;

    // 直播子域：只放行直播间（/room/123 与直接 /123 两种形态都存在）
    if (hostname === 'live.bilibili.com') {
      return !/^\/(room\/)?\d+/.test(path);
    }

    // 1. 视频播放页：/video/BVxxxx 或 /video/avxxxx（大小写兼容）
    const isVideoPage = /^\/video\/(bv|av)[a-zA-Z0-9]+/i.test(path);

    // 2. 搜索页：/search?keyword=xxx
    const isSearchPage = /^\/search/.test(path) && search.includes('keyword=');

    // 3. 个人空间：/space/ 或 /space/user_id
    const isSpacePage = /^\/space(\/|$)/.test(path);

    // 4. 动态：/dynamic 或 /dynamic/feed
    const isDynamicPage = /^\/dynamic(\/|$)/.test(path);

    // 5. 收藏夹：/favlist
    const isFavlistPage = /\/favlist/.test(path);

    // 6. 稍后再看：/watchlater
    const isWatchLaterPage = /^\/watchlater(\/|$)/.test(path);

    // 7. 收藏夹 / 合集 / 播放列表：/medialist/... 或 /list/...
    const isMedialistPage = /^\/medialist(\/|$)/.test(path);
    const isListPage = /^\/list\/[^/]+/.test(path);

    // 8. 历史记录：/account/history 或 /history
    const isHistoryPage = /^\/(account\/)?history(\/|$)/.test(path);

    // 9. 番剧/国创/影视播放页：/bangumi/play/ep123 或 /ss123
    const isBangumiPlay = /^\/bangumi\/play\/(ep|ss)\d+/.test(path);

    // 10. 课堂/付费课程播放：/cheese/play/ep123 或 /ss123
    const isCheesePlay = /^\/cheese\/play\/(ep|ss)\d+/.test(path);

    const shouldAllow = isVideoPage || isSearchPage || isSpacePage || isDynamicPage || isFavlistPage ||
      isWatchLaterPage || isMedialistPage || isListPage || isHistoryPage ||
      isBangumiPlay || isCheesePlay;

    return !shouldAllow;
  }

  /* ---------------------------- 锁定 UI ---------------------------- */

  function lockCardHTML() {
    return '' +
      '<div style="width:min(540px,88vw);background:#fff;border-radius:20px;' +
      'box-shadow:0 12px 48px rgba(15,30,50,.10);border:1px solid rgba(15,30,50,.05);' +
      'padding:40px 32px 34px;text-align:center;">' +

      '<div style="width:68px;height:68px;margin:0 auto 20px;border-radius:20px;' +
      'background:linear-gradient(135deg,#00a1d6,#0079a6);display:flex;align-items:center;' +
      'justify-content:center;box-shadow:0 10px 24px rgba(0,161,214,.32);">' +
      '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="4" y="10" width="16" height="10" rx="2.5"></rect>' +
      '<path d="M8 10V7a4 4 0 0 1 8 0v3"></path>' +
      '<circle cx="12" cy="15" r="1.4" fill="#fff" stroke="none"></circle></svg></div>' +

      '<h1 style="margin:0 0 10px;font-size:22px;line-height:1.35;color:#18191c;font-weight:600;' +
      'letter-spacing:.2px;">页面已锁定</h1>' +

      '<p style="margin:0 0 8px;font-size:14px;line-height:1.65;color:#61666d;">' +
      '为专注内容，首页 / 热门 / 排行榜等页面已被遮挡</p>' +

      '<p style="margin:0 0 20px;font-size:13px;line-height:1.65;color:#9499a0;">' +
      '视频、搜索、收藏夹、稍后再看、历史等页面不受影响</p>' +

      '<div style="margin-top:22px;padding-top:18px;border-top:1px dashed #eceef1;' +
      'font-size:12.5px;line-height:1.6;color:#8b9097;">' +
      '点浏览器工具栏的插件图标，可随时关闭锁定</div>' +
      '</div>';
  }

  function bindKeyGuards() {
    if (listenersBound) return;
    listenersBound = true;

    document.addEventListener('keydown', function (e) {
      if (!isPageLocked()) return;
      if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) {
        e.preventDefault();
        alert('锁定页面无法刷新！');
      }
    }, true);

    document.addEventListener('contextmenu', function (e) {
      if (isPageLocked()) e.preventDefault();
    }, true);
  }

  function applyLockPage() {
    if (isPageLocked()) return;
    const r = rootEl();
    if (!r) return;

    setMask(true);

    const ui = document.createElement('div');
    ui.id = LOCK_UI_ID;
    ui.setAttribute('role', 'dialog');
    ui.setAttribute('aria-label', '页面已锁定');
    ui.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;' +
      'justify-content:center;padding:24px;background:#f9fafb;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",' +
      '"Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;';
    ui.innerHTML = lockCardHTML();
    r.appendChild(ui);

    bindKeyGuards();
  }

  function unlockInline() {
    const ui = document.getElementById(LOCK_UI_ID);
    if (ui) ui.remove();
    setMask(false);
  }

  function applyState(enabled) {
    if (!shouldLockCurrentPage()) {
      unlockInline();
      return;
    }
    if (enabled) applyLockPage();
    else unlockInline();
  }

  /* ---------------------------- 开关变化（不依赖 background） ---------------------------- */

  try {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'local' || !changes || !changes.enabled) return;
      const on = changes.enabled.newValue !== false;
      cacheEnabled(on);
      applyState(on);
    });
  } catch (e) { /* 上下文失效时忽略 */ }

  /* ---------------------------- 启动 ---------------------------- */

  (function boot() {
    ensureHideStyle();
    checkIfSpecialPage();

    if (!shouldLockCurrentPage()) return; // 放行页：什么都不做

    const cached = cachedEnabled();

    if (cached === true) {
      applyLockPage();          // 明确开启：立即上锁，首屏不闪
    } else if (cached === null) {
      setMask(true);            // 未知：先遮白，不显示"已锁定"
    }
    // cached === false：明确关闭 —— 不遮不锁，直接放行

    let settled = false;

    function settle(enabled) {
      if (settled) return;
      settled = true;
      cacheEnabled(enabled);
      applyState(enabled);
    }

    // 先上保险：即使下面的读取同步抛错/永远不回调，也能放开
    setTimeout(function () {
      if (!settled) {
        settled = true;
        unlockInline();
      }
    }, SETTLE_TIMEOUT);

    readEnabled(function (on) {
      // 读不到 -> 按"关闭"处理（宁可不锁）
      settle(on === null ? false : on);
    });
  })();

  document.addEventListener('DOMContentLoaded', function () {
    checkIfSpecialPage();

    readEnabled(function (on) {
      if (on === null) return; // 一次性读失败不改状态，避免误锁/误放
      cacheEnabled(on);
      applyState(on);
    });

    if (isSpecialPage) {
      setTimeout(function () {
        if (!shouldLockCurrentPage() || isPageLocked()) return;
        readEnabled(function (on) {
          if (on === true) applyLockPage();
        });
      }, 1000);
    }
  });

  /* ---------------------------- SPA 导航监听 ---------------------------- */

  setInterval(function () {
    if (location.pathname === currentPath &&
        location.search === currentSearch &&
        location.hostname === currentHost) {
      return;
    }

    currentPath = location.pathname;
    currentSearch = location.search;
    currentHost = location.hostname;

    checkIfSpecialPage();

    readEnabled(function (on) {
      if (on === null) return;
      cacheEnabled(on);
      applyState(on);
    });
  }, 400);
})();
