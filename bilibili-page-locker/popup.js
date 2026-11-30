document.addEventListener('DOMContentLoaded', function () {
  const toggle = document.getElementById('toggle');
  const status = document.getElementById('status');

  // 读取当前状态（默认启用）
  chrome.storage.sync.get('enabled', function (data) {
    const currentState = data.enabled !== undefined ? data.enabled : true;
    toggle.checked = currentState;
    updateStatus(currentState);
  });

  // 切换状态：只负责写配置 + 更新界面；通知标签页由 background.js 统一完成
  toggle.addEventListener('change', function () {
    const newState = toggle.checked;
    chrome.storage.sync.set({ enabled: newState }, function () {
      updateStatus(newState);
    });
  });

  function updateStatus(enabled) {
    status.textContent = enabled
      ? '已启用 · 导航页将锁定'
      : '已禁用 · 立即恢复';

    status.className = 'status ' + (enabled ? 'enabled' : 'disabled');
  }
});
