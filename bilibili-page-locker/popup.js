document.addEventListener('DOMContentLoaded', function () {
  const toggle = document.getElementById('toggle');
  const status = document.getElementById('status');

  const COOLDOWN_MS = 40 * 60 * 1000;   // 点亮开关即起算 40 分钟

  // 纯函数：把"用户拨动开关"翻译成要写入 storage 的字段
  //   开 -> 立刻起算 40 分钟（唯一写入方，页面只读）
  //   关 -> 清掉时间戳，下次再开时重新起算
  function nextStatePatch(newState, now) {
    return newState
      ? { enabled: true, lockedUntil: now + COOLDOWN_MS }
      : { enabled: false, lockedUntil: 0 };
  }

  let enabled = true;
  let until = 0;        // 冷却结束时间戳
  let tick = null;
  let failed = false;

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
    if (tick) { clearInterval(tick); tick = null; }

    if (failed) {
      toggle.disabled = true;
      toggle.checked = enabled;
      status.textContent = '读取失败，请关掉弹窗重开';
      status.className = 'status disabled';
      return;
    }

    const isCooling = cooling();

    toggle.disabled = isCooling;
    toggle.checked = isCooling ? true : enabled; // 冷却中强制显示为开

    if (isCooling) {
      status.textContent = '锁定中 · ' + fmt(until - Date.now()) + ' 后才可关闭';
      status.className = 'status cooldown';
      tick = setInterval(render, 1000);
    } else if (!enabled) {
      status.textContent = '已禁用 · 立即恢复';
      status.className = 'status disabled';
    } else if (until) {
      // 有过一次冷却且已结束：随时可关，不再重新计时
      status.textContent = '已启用 · 冷却已结束，可随时关闭';
      status.className = 'status enabled';
    } else {
      status.textContent = '已启用 · 导航页将锁定';
      status.className = 'status enabled';
    }
  }

  function load() {
    chrome.storage.local.get({ enabled: true, lockedUntil: 0 }, function (cfg) {
      if (chrome.runtime.lastError) {
        failed = true;
        render();
        return;
      }
      failed = false;
      enabled = cfg.enabled !== false;
      const u = Number(cfg.lockedUntil);
      until = isFinite(u) && u > 0 ? u : 0;
      render();
    });
  }

  // 拨动开关：冷却期内直接拒绝，不写 storage
  toggle.addEventListener('change', function () {
    if (cooling()) {
      render();
      return;
    }

    const newState = toggle.checked;
    const patch = nextStatePatch(newState, Date.now());

    chrome.storage.local.set(patch, function () {
      if (chrome.runtime.lastError) {
        // 写失败：UI 回滚到写入前的状态
        toggle.checked = !newState;
        render();
        status.textContent = '保存失败，请重试';
        return;
      }
      enabled = patch.enabled;
      until = patch.lockedUntil;
      render();
    });
  });

  // 其它页面/标签改动后同步
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName === 'local') load();
  });

  load();
});
