// ============================================================================
// B站页面锁定 · content script
// 运行时机：document_start
// 设计原则：状态不确定时"宁可不锁"，绝不把用户锁在外面
// 冷却机制：一旦上锁，40 分钟内开关失效（落盘在 storage.local + 本地缓存）
// ============================================================================
(function () {
  'use strict';

  const LOCK_CLASS = '__bpl-lock';
  const HIDE_STYLE_ID = '__bpl_hide_style';
  const LOCK_UI_ID = '__bpl_lock_ui';
  const COUNTDOWN_ID = '__bpl_countdown';
  const CACHE_ENABLED_KEY = '__bpl_enabled_v1';
  const CACHE_UNTIL_KEY = '__bpl_locked_until_v1';
  const SETTLE_TIMEOUT = 1500;        // 读不到开关时的兜底放行时间
  const COOLDOWN_MS = 40 * 60 * 1000; // 上锁后 40 分钟内不可关闭

  let isSpecialPage = false;
  let listenersBound = false;
  let lockedUntil = 0;                // 冷却结束时间戳
  let cardTimer = null;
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

  /* ---------------------------- 开关 / 冷却状态 ---------------------------- */

  // 同步缓存：{ enabled: true/false/null, until: 时间戳 }
  function cachedState() {
    const out = { enabled: null, until: 0 };
    try {
      const e = localStorage.getItem(CACHE_ENABLED_KEY);
      if (e === '1') out.enabled = true;
      else if (e === '0') out.enabled = false;
      const u = Number(localStorage.getItem(CACHE_UNTIL_KEY) || 0);
      out.until = isFinite(u) && u > 0 ? u : 0;
    } catch (err) { /* 隐私模式等可能禁用 localStorage */ }
    return out;
  }

  function cacheState(enabled, until) {
    try {
      localStorage.setItem(CACHE_ENABLED_KEY, enabled ? '1' : '0');
      localStorage.setItem(CACHE_UNTIL_KEY, String(until || 0));
    } catch (e) { /* ignore */ }
  }

  // 异步读：成功回调 {enabled, until}；失败/上下文失效回调 null
  function readState(done) {
    let called = false;
    function finish(v) { if (called) return; called = true; done(v); }
    try {
      chrome.storage.local.get({ enabled: true, lockedUntil: 0 }, function (cfg) {
        let err = null;
        try { err = chrome.runtime.lastError; } catch (e) { err = e; }
        if (err || !cfg) return finish(null);
        const until = Number(cfg.lockedUntil);
        finish({
          enabled: cfg.enabled !== false,
          until: isFinite(until) && until > 0 ? until : 0
        });
      });
    } catch (e) {
      // 扩展更新/卸载后，旧 content script 调 storage 会直接抛错
      finish(null);
    }
  }

  function inCooldown() {
    return Date.now() < lockedUntil;
  }

  // 冷却开始（只在"首次上锁"且不在冷却期时调用）
  function armCooldown() {
    const until = Date.now() + COOLDOWN_MS;
    lockedUntil = until;
    try { localStorage.setItem(CACHE_UNTIL_KEY, String(until)); } catch (e) {}
    try { chrome.storage.local.set({ lockedUntil: until }); } catch (e) {}
  }

  function fmt(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + (s < 10 ? '0' + s : s);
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

    // 11. 图文/动态详情（Opus）：/opus/1265361021143351318
    const isOpusPage = /^\/opus(\/|$)/.test(path);

    const shouldAllow = isVideoPage || isSearchPage || isSpacePage || isDynamicPage || isFavlistPage ||
      isWatchLaterPage || isMedialistPage || isListPage || isHistoryPage ||
      isBangumiPlay || isCheesePlay || isOpusPage;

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

      '<div style="display:inline-block;margin:0 0 18px;padding:9px 16px;border-radius:10px;' +
      'background:rgba(255,152,0,.10);color:#a35a00;font-size:13px;font-weight:500;">' +
      '<span id="' + COUNTDOWN_ID + '">锁定后 40 分钟内不可关闭</span></div>' +

      '<div style="margin-top:4px;padding-top:16px;border-top:1px dashed #eceef1;' +
      'font-size:12.5px;line-height:1.6;color:#8b9097;">' +
      '点浏览器工具栏的插件图标，可查看剩余时间</div>' +
      '</div>';
  }

  function stopCardTimer() {
    if (cardTimer) {
      clearInterval(cardTimer);
      cardTimer = null;
    }
  }

  function startCardTimer() {
    stopCardTimer();
    const el = document.getElementById(COUNTDOWN_ID);
    if (!el) return;

    function tick() {
      const remain = lockedUntil - Date.now();
      if (remain > 0) {
        el.textContent = '还需 ' + fmt(remain) + ' 才能关闭锁定';
      } else {
        el.textContent = '冷却已结束，可以关闭锁定';
        stopCardTimer();
      }
    }

    tick();
    cardTimer = setInterval(tick, 1000);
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

  // confirmed=true 表示这是由 storage 明确确认的锁定（而非开机预遮）
  function applyLockPage(confirmed) {
    // 只有"确认上锁"才启动冷却；预遮不启动，避免读失败时被自己锁死
    const armed = !!confirmed && !inCooldown();
    if (armed) armCooldown();

    if (isPageLocked()) {
      if (armed) startCardTimer();   // 预遮已显示 -> 补上倒计时
      return;
    }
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
    startCardTimer();
  }

  function unlockInline() {
    stopCardTimer();
    const ui = document.getElementById(LOCK_UI_ID);
    if (ui) ui.remove();
    setMask(false);
  }

  function applyState(enabled) {
    if (!shouldLockCurrentPage()) {
      unlockInline();
      return;
    }
    // 冷却期内：无视开关，强制锁定；状态来自 storage，属确认上锁
    if (enabled || inCooldown()) applyLockPage(true);
    else unlockInline();
  }

  /* ---------------------------- 状态变化监听 ---------------------------- */

  try {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'local') return;
      if (!changes || (!changes.enabled && !changes.lockedUntil)) return;

      readState(function (st) {
        if (!st) return; // 读不到就保持现状，不乱改
        lockedUntil = st.until;
        cacheState(st.enabled, st.until);
        applyState(st.enabled);
      });
    });
  } catch (e) { /* 上下文失效时忽略 */ }

  /* ---------------------------- 启动 ---------------------------- */

  (function boot() {
    ensureHideStyle();
    checkIfSpecialPage();

    if (!shouldLockCurrentPage()) return; // 放行页：什么都不做

    const cs = cachedState();
    lockedUntil = cs.until;

    if (inCooldown()) {
      applyLockPage();               // 冷却期：一律锁
    } else if (cs.enabled === true) {
      applyLockPage();               // 明确开启：立即上锁
    } else if (cs.enabled === null) {
      setMask(true);                 // 未知：先遮白，不显示"已锁定"
    }
    // cs.enabled === false 且不在冷却期：不遮不锁

    let settled = false;

    function settle(st) {
      if (settled) return;
      settled = true;

      // 读不到：冷却期内继续保持锁定（本地缓存已知），否则宁可放开
      if (!st) {
        if (inCooldown()) applyLockPage();
        else unlockInline();
        return;
      }

      lockedUntil = st.until;
      cacheState(st.enabled, st.until);
      applyState(st.enabled);
    }

    // 先上保险：即使读取同步抛错/永不回调，也能在 1.5s 后放开
    setTimeout(function () {
      if (settled) return;
      settled = true;
      if (inCooldown()) { applyLockPage(); return; }
      unlockInline();
    }, SETTLE_TIMEOUT);

    readState(function (st) { settle(st); });
  })();

  document.addEventListener('DOMContentLoaded', function () {
    checkIfSpecialPage();

    readState(function (st) {
      if (!st) return;
      lockedUntil = st.until;
      cacheState(st.enabled, st.until);
      applyState(st.enabled);
    });

    if (isSpecialPage) {
      setTimeout(function () {
        if (!shouldLockCurrentPage() || isPageLocked()) return;
        readState(function (st) {
          if (!st) return;
          lockedUntil = st.until;
          cacheState(st.enabled, st.until);
          if (st.enabled || st.until > Date.now()) applyLockPage(true);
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

    readState(function (st) {
      if (!st) return;
      lockedUntil = st.until;
      cacheState(st.enabled, st.until);
      applyState(st.enabled);
    });
  }, 400);
})();
