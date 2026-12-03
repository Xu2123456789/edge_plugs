// ============================================================================
// B站页面锁定 · service worker
// 只做一件事：旧版本把开关存在 sync（会跨设备同步，导致"本机关了又被同步回开"），
//              这里一次性把旧值迁移到 local，之后一切以 local 为准。
// ============================================================================

chrome.runtime.onInstalled.addListener(function () {
  chrome.storage.local.get('enabled', function (loc) {
    if (loc && loc.enabled !== undefined) return; // 已有 local 值，不覆盖

    chrome.storage.sync.get('enabled', function (syn) {
      const value = (syn && typeof syn.enabled === 'boolean') ? syn.enabled : true;
      chrome.storage.local.set({ enabled: value });
    });
  });
});
