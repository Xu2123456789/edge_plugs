// ============================================================================
// B站页面锁定 · content script
// 运行时机：document_start（首屏即遮罩，避免"先看到网站再被锁"的闪烁）
// 锁定方式：叠一层全屏遮罩，不销毁页面 DOM —— 解锁时摘掉即可，无需刷新
// ============================================================================
(function () {
  'use strict';

  const LOCK_CLASS = '__bpl-lock';
  const HIDE_STYLE_ID = '__bpl_hide_style';
  const LOCK_UI_ID = '__bpl_lock_ui';

  let isSpecialPage = false;
  let listenersBound = false;
  let currentPath = location.pathname;
  let currentSearch = location.search;
  let currentHost = location.hostname;

  /* ---------------------------- 遮罩基础 ---------------------------- */

  function rootEl() {
    return document.documentElement;
  }

  // 样式表：锁定期间把 body 藏起来，只露我们的遮罩（遮罩挂在 <html> 下，不受影响）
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

  /* ---------------------------- 页面判定 ---------------------------- */

  // 检查是否是特殊页面（首页/直播域名）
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

  // 检查当前页面是否应该锁定
  // 放行：视频、搜索、个人空间、动态、收藏夹、稍后再看、合集/列表、历史
  function shouldLockCurrentPage() {
    const path = location.pathname;
    const search = location.search;
    const hostname = location.hostname;

    // 直播子域名处理：只放行直播间
    if (hostname === 'live.bilibili.com') {
      return !/\/room\/\d+/.test(path);
    }

    // 放行规则：
    // 1. 视频播放页：/video/BVxxxxxx 或 /video/avxxxxxx
    const isVideoPage = /^\/video\/(BV|av)[a-zA-Z0-9]+/.test(path);

    // 2. 搜索页：/search?q=xxx（包含 keyword= 参数）
    const isSearchPage = /^\/search/.test(path) && search.includes('keyword=');

    // 3. 个人空间：/space/ 或 /space/user_id
    const isSpacePage = /^\/space(\/|$)/.test(path);

    // 4. 动态：/dynamic/ 或 /dynamic/feed
    const isDynamicPage = /^\/dynamic(\/|$)/.test(path);

    // 5. 收藏夹：/space/user_id/favlist 或 /favlist
    const isFavlistPage = /\/favlist/.test(path) || /^\/space\/\d+\/favlist/.test(path);

    // 6. 稍后再看：/watchlater
    const isWatchLaterPage = /^\/watchlater(\/|$)/.test(path);

    // 7. 收藏夹 / 合集 / 播放列表：/medialist/... 或 /list/...
    const isMedialistPage = /^\/medialist(\/|$)/.test(path);
    const isListPage = /^\/list\/[^/]+/.test(path);

    // 8. 历史记录：/account/history 或 /history
    const isHistoryPage = /^\/(account\/)?history(\/|$)/.test(path);

    // 放行：视频、搜索、个人空间、动态、收藏夹、稍后再看、合集/列表、历史
    const shouldAllow = isVideoPage || isSearchPage || isSpacePage || isDynamicPage || isFavlistPage ||
      isWatchLaterPage || isMedialistPage || isListPage || isHistoryPage;

    // 除了放行的页面，其他都锁定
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

    // 锁定期间禁用刷新
    document.addEventListener('keydown', function (e) {
      if (!isPageLocked()) return;
      if (e.key === 'F5' || (e.ctrlKey && (e.key === 'r' || e.key === 'R'))) {
        e.preventDefault();
        alert('锁定页面无法刷新！');
      }
    }, true);

    // 锁定期间禁用右键
    document.addEventListener('contextmenu', function (e) {
      if (isPageLocked()) e.preventDefault();
    }, true);
  }

  function applyLockPage() {
    if (isPageLocked()) return;
    const r = rootEl();
    if (!r) return;

    // 先遮住，再挂 UI，避免中间出现一帧空白/内容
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

  /* ---------------------------- 状态切换 ---------------------------- */

  function handleLockStateChange(enabled) {
    if (enabled) {
      if (shouldLockCurrentPage()) applyLockPage();
      else unlockInline();
    } else {
      unlockInline();
    }
  }

  chrome.runtime.onMessage.addListener(function (message) {
    if (message && message.action === 'LOCK_STATE_CHANGED') {
      handleLockStateChange(message.enabled);
    }
  });

  /* ---------------------------- 启动 ---------------------------- */

  // 同步阶段：立刻上遮罩（不等 DOM、不等 storage）
  (function boot() {
    ensureHideStyle();
    checkIfSpecialPage();

    if (shouldLockCurrentPage()) {
      applyLockPage();
    }

    // 异步读配置：默认启用；若用户已关闭，则立即撤掉
    chrome.storage.sync.get({ enabled: true }, function (cfg) {
      if (cfg.enabled) {
        if (shouldLockCurrentPage()) applyLockPage();
        else unlockInline();
      } else {
        unlockInline();
      }
    });
  })();

  document.addEventListener('DOMContentLoaded', function () {
    checkIfSpecialPage();

    chrome.storage.sync.get({ enabled: true }, function (cfg) {
      if (cfg.enabled) {
        if (shouldLockCurrentPage()) applyLockPage();
        else if (isPageLocked()) unlockInline();
      } else if (isPageLocked()) {
        unlockInline();
      }
    });

    // 特殊页面（首页/直播）：1 秒后再确认一次，应对延迟渲染
    if (isSpecialPage) {
      setTimeout(function () {
        if (shouldLockCurrentPage() && !isPageLocked()) applyLockPage();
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

    chrome.storage.sync.get({ enabled: true }, function (cfg) {
      if (cfg.enabled) {
        if (shouldLockCurrentPage()) applyLockPage();
        else if (isPageLocked()) unlockInline();
      } else if (isPageLocked()) {
        unlockInline();
      }
    });
  }, 400);
})();
