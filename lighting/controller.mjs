const gears = new Set(['R', 'N', 'D', 'P']);

export function createController(delayMs = 0) {
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new RangeError('关闭延迟必须为非负有限毫秒数');
  }

  let on = false;
  let exitTime = null;
  let lastTime = -Infinity;

  return function update(gear, valid, timeMs) {
    const canUseTime = Number.isFinite(timeMs) && timeMs >= 0 && timeMs >= lastTime;
    if (canUseTime) {
      lastTime = timeMs;
    }

    if (valid !== true || !gears.has(gear) || !canUseTime) {
      on = false;
      exitTime = null;
      return { on, fault: true };
    }

    if (gear === 'R') {
      on = true;
      exitTime = null;
    } else if (on) {
      if (exitTime === null) {
        exitTime = timeMs;
      }
      if (timeMs - exitTime >= delayMs) {
        on = false;
        exitTime = null;
      }
    }

    return { on, fault: false };
  };
}
