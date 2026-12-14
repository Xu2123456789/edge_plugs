document.addEventListener('DOMContentLoaded', function () {
  const toggle = document.getElementById('toggle');
  const status = document.getElementById('status');

  let enabled = true;
  let until = 0;      // 冷却结束时间戳
  let tick = null;

  function fmt(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + (s < 10 ? '0' + s : s);
  }

  function cooling() {
    return Date.now() < until;
  }

  function render() {
    const isCooling = cooling();

    toggle.disabled = isCooling;
    toggle.checked = isCooling ? true : enabled; // 冷却中强制显示为开

    if (isCooling) {
      status.textContent = '锁定中 · ' + fmt(until - Date.now()) + ' 后才可关闭';
      status.className = 'status cooldown';
    } else {
      status.textContent = enabled
        ? '已启用 · 导航页将锁定'
        : '已禁用 · 立即恢复';
      status.className = 'status ' + (enabled ? 'enabled' : 'disabled');
    }

    if (tick) { clearInterval(tick); tick = null; }
    if (isCooling) tick = setInterval(render, 1000);
  }

  function load() {
    chrome.storage.local.get({ enabled: true, lockedUntil: 0 }, function (cfg) {
      enabled = cfg.enabled !== false;
      const u = Number(cfg.lockedUntil);
      until = isFinite(u) && u > 0 ? u : 0;
      render();
    });
  }

  // 切换开关：冷却期内直接拒绝，不写 storage
  toggle.addEventListener('change', function () {
    if (cooling()) {
      render();
      return;
    }

    const newState = toggle.checked;

    chrome.storage.local.set({ enabled: newState }, function () {
      if (chrome.runtime.lastError) {
        toggle.checked = !newState;
        enabled = !newState;
        render();
        status.textContent = '保存失败，请重试';
        return;
      }
      enabled = newState;
      render();
    });
  });

  // 其它标签页/页面改动后同步（例如冷却开始）
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName === 'local') load();
  });

  load();
});
