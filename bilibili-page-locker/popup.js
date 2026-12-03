document.addEventListener('DOMContentLoaded', function () {
  const toggle = document.getElementById('toggle');
  const status = document.getElementById('status');

  // 读取当前状态（默认启用）
  chrome.storage.local.get({ enabled: true }, function (cfg) {
    const currentState = cfg.enabled !== false;
    toggle.checked = currentState;
    updateStatus(currentState);
  });

  // 切换状态：写 storage，content script 通过 storage.onChanged 自动响应
  toggle.addEventListener('change', function () {
    const newState = toggle.checked;

    chrome.storage.local.set({ enabled: newState }, function () {
      if (chrome.runtime.lastError) {
        // 写入失败：回滚 UI，避免"显示已关闭但其实没生效"
        toggle.checked = !newState;
        updateStatus(!newState);
        status.textContent = '保存失败，请重试';
        return;
      }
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
