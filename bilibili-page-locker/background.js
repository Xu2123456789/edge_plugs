// ============================================================================
// B站页面锁定 · service worker
// 说明：页面锁定已全部交给 content.js（document_start，首屏即生效）。
//       这里只做两件事：初始化默认开关、开关变化时通知所有 B 站标签页。
// ============================================================================

chrome.runtime.onInstalled.addListener(function () {
  chrome.storage.sync.get('enabled', function (data) {
    if (data.enabled === undefined) {
      chrome.storage.sync.set({ enabled: true });
    }
  });
});

chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName !== 'sync' || !changes.enabled) return;

  const newState = changes.enabled.newValue;

  chrome.tabs.query({ url: '*://*.bilibili.com/*' }, function (tabs) {
    tabs.forEach(function (tab) {
      try {
        chrome.tabs.sendMessage(tab.id, {
          action: 'LOCK_STATE_CHANGED',
          enabled: newState
        });
      } catch (e) {
        // 标签页可能未注入 content script（如刚打开），忽略即可
      }
    });
  });
});
